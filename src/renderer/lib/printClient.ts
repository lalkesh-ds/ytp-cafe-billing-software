import type { CafeSettings, Order } from '../../shared/types';
import { apiRequest, getApiBaseUrl } from './api';

const PRINT_BRIDGE_URL = 'http://127.0.0.1:47822';

export interface PrintResultResponse {
  success: boolean;
  bytesWritten: number;
  error?: string;
}

export interface PrinterDetectResponse {
  printers: string[];
  status: { connected: boolean; statusText: string };
  viaBridge?: boolean;
}

interface OrderPrintPayloadResponse {
  settings: CafeSettings;
  kot: Record<string, unknown>;
  receipt: Record<string, unknown>;
  canPrintReceipt: boolean;
}

export async function isLocalBackendUrl(): Promise<boolean> {
  const base = await getApiBaseUrl();
  return (
    base.startsWith('http://127.0.0.1') ||
    base.startsWith('http://localhost')
  );
}

async function bridgeFetch<T>(
  path: string,
  options: { method?: 'GET' | 'POST'; body?: unknown; timeoutMs?: number } = {}
): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), options.timeoutMs ?? 4500);
  try {
    const res = await fetch(`${PRINT_BRIDGE_URL}${path}`, {
      method: options.method ?? 'GET',
      headers: options.body ? { 'Content-Type': 'application/json' } : undefined,
      body: options.body ? JSON.stringify(options.body) : undefined,
      signal: controller.signal,
    });
    const text = await res.text();
    const data = text ? JSON.parse(text) : null;
    if (!res.ok) {
      throw new Error(data?.error || `Print Bridge error (${res.status})`);
    }
    return data as T;
  } finally {
    clearTimeout(timer);
  }
}

export async function checkPrintBridgeStatus(): Promise<boolean> {
  try {
    const res = await bridgeFetch<{ ok: boolean }>('/health', { timeoutMs: 900 });
    return Boolean(res?.ok);
  } catch {
    return false;
  }
}

export async function detectPrintersSmart(
  token: string,
  settings?: CafeSettings | null
): Promise<PrinterDetectResponse> {
  const bridgeOnline = await checkPrintBridgeStatus();
  if (bridgeOnline) {
    const params = new URLSearchParams();
    if (settings?.cafeName) params.set('cafeName', settings.cafeName);
    if (settings?.printerName) params.set('printerName', settings.printerName);
    if (settings?.printerInterface) params.set('printerInterface', settings.printerInterface);
    if (settings?.printerIp) params.set('printerIp', settings.printerIp);
    if (settings?.printerPort) params.set('printerPort', String(settings.printerPort));
    if (settings?.printerPaperWidthMm) {
      params.set('paperWidthMm', String(settings.printerPaperWidthMm));
    }
    params.set('autoCut', String(settings?.printerAutoCut ?? true));
    const res = await bridgeFetch<PrinterDetectResponse>(
      `/printer/detect?${params.toString()}`
    );
    return { ...res, viaBridge: true };
  }

  if (!(await isLocalBackendUrl())) {
    return {
      printers: [],
      status: {
        connected: false,
        statusText:
          'Local Print Bridge not running on this PC (start scripts/start-print-bridge.bat for USB printing).',
      },
      viaBridge: false,
    };
  }

  return apiRequest<PrinterDetectResponse>('/api/printer/detect', { token });
}

export async function testPrintSmart(
  token: string,
  settings?: CafeSettings | null
): Promise<PrintResultResponse> {
  const bridgeOnline = await checkPrintBridgeStatus();
  if (bridgeOnline) {
    return bridgeFetch<PrintResultResponse>('/printer/test-print', {
      method: 'POST',
      body: { settings: settings ?? {} },
    });
  }

  if (!(await isLocalBackendUrl())) {
    throw new Error(
      'Local Print Bridge is not running on this PC. Start YTP Print Bridge (127.0.0.1:47822) to print via USB.'
    );
  }

  return apiRequest<PrintResultResponse>('/api/printer/test-print', {
    method: 'POST',
    token,
  });
}

export async function printOrderKotSmart(
  token: string,
  orderId: number
): Promise<PrintResultResponse> {
  if (await isLocalBackendUrl()) {
    return apiRequest<PrintResultResponse>(`/api/orders/${orderId}/print-kot`, {
      method: 'POST',
      token,
    });
  }

  const bridgeOnline = await checkPrintBridgeStatus();
  if (!bridgeOnline) {
    throw new Error(
      'Local Print Bridge is not running on this PC. Start YTP Print Bridge on the counter PC to print KOT.'
    );
  }

  const payload = await apiRequest<OrderPrintPayloadResponse>(
    `/api/orders/${orderId}/print-payload`,
    { token }
  );
  const result = await bridgeFetch<PrintResultResponse>('/print/kot', {
    method: 'POST',
    body: { settings: payload.settings, kot: payload.kot },
  });

  if (result.success) {
    await apiRequest(`/api/orders/${orderId}/mark-printed`, {
      method: 'POST',
      token,
      body: { type: 'kot' },
    }).catch(() => undefined);
  }
  return result;
}

export async function printOrderReceiptSmart(
  token: string,
  orderId: number
): Promise<PrintResultResponse> {
  if (await isLocalBackendUrl()) {
    return apiRequest<PrintResultResponse>(`/api/orders/${orderId}/print-receipt`, {
      method: 'POST',
      token,
    });
  }

  const bridgeOnline = await checkPrintBridgeStatus();
  if (!bridgeOnline) {
    throw new Error(
      'Local Print Bridge is not running on this PC. Start YTP Print Bridge on the counter PC to print Customer Bill.'
    );
  }

  const payload = await apiRequest<OrderPrintPayloadResponse>(
    `/api/orders/${orderId}/print-payload`,
    { token }
  );
  if (!payload.canPrintReceipt) {
    throw new Error('Customer receipt can only be printed for paid orders');
  }

  const result = await bridgeFetch<PrintResultResponse>('/print/receipt', {
    method: 'POST',
    body: { settings: payload.settings, receipt: payload.receipt },
  });

  if (result.success) {
    await apiRequest(`/api/orders/${orderId}/mark-printed`, {
      method: 'POST',
      token,
      body: { type: 'receipt' },
    }).catch(() => undefined);
  }
  return result;
}

/**
 * Automatically prints KOT and/or Customer Receipt via the Local Print Bridge
 * when running against a remote/cloud backend (where server-side hardware printing
 * is skipped so kotPrintedCount/receiptPrintedCount are still 0).
 */
export async function autoPrintOrderIfNeeded(
  token: string,
  order: Order,
  settings?: CafeSettings | null
): Promise<{ kotPrinted: boolean; receiptPrinted: boolean }> {
  if (await isLocalBackendUrl()) {
    return { kotPrinted: false, receiptPrinted: false };
  }

  const needKot =
    (settings?.printerPrintKotAuto ?? true) && order.kotPrintedCount === 0;
  const needReceipt =
    (settings?.printerPrintReceiptAuto ?? true) &&
    order.paymentStatus === 'paid' &&
    order.receiptPrintedCount === 0;

  if (!needKot && !needReceipt) {
    return { kotPrinted: false, receiptPrinted: false };
  }

  const bridgeOnline = await checkPrintBridgeStatus();
  if (!bridgeOnline) {
    return { kotPrinted: false, receiptPrinted: false };
  }

  let kotPrinted = false;
  let receiptPrinted = false;

  try {
    if (needKot) {
      const res = await printOrderKotSmart(token, order.id);
      kotPrinted = res.success;
    }
    if (needReceipt) {
      const res = await printOrderReceiptSmart(token, order.id);
      receiptPrinted = res.success;
    }
  } catch {
    // Non-fatal: order is already saved in Supabase; staff can reprint manually
  }

  return { kotPrinted, receiptPrinted };
}
