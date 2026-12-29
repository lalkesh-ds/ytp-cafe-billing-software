import type { PaymentGatewayProvider } from '../../shared/types';

export interface CreateDynamicQrRequest {
  orderId: number;
  orderNumber: string;
  amountPaise: number;
  customerName?: string | null;
  customerMobile?: string | null;
  description: string;
  expiresInSeconds?: number;
}

export interface CreateDynamicQrResponse {
  gatewayQrId: string;
  gatewayOrderId?: string | null;
  qrPayload: string;
  expiresAt: string;
  raw?: unknown;
}

export interface PaymentStatusResult {
  status: 'pending' | 'paid' | 'failed';
  gatewayPaymentId?: string | null;
  upiVpaMasked?: string | null;
  verifiedAt?: string | null;
  raw?: unknown;
}

export interface VerifiedWebhookEvent {
  valid: boolean;
  error?: string;
  eventType?: string;
  orderNumber?: string | null;
  gatewayQrId?: string | null;
  gatewayOrderId?: string | null;
  gatewayPaymentId?: string | null;
  amountPaise?: number | null;
  status?: 'paid' | 'failed' | 'ignored';
  upiVpaMasked?: string | null;
  rawPayload?: string;
}

export interface IPaymentGateway {
  readonly provider: Exclude<PaymentGatewayProvider, 'none'>;
  isConfigured(): boolean;
  createDynamicQr(request: CreateDynamicQrRequest): Promise<CreateDynamicQrResponse>;
  fetchPaymentStatus(params: {
    gatewayQrId?: string | null;
    gatewayOrderId?: string | null;
  }): Promise<PaymentStatusResult>;
  verifyWebhookSignature(params: {
    rawBody: string;
    headers: Record<string, string | undefined>;
  }): VerifiedWebhookEvent;
}

export function maskUpiVpa(vpa?: string | null): string | null {
  if (!vpa || !vpa.includes('@')) return null;
  const [handle, bank] = vpa.split('@');
  if (!handle || !bank) return null;
  const visible = handle.length <= 2 ? handle[0] : handle.slice(0, 2);
  return `${visible}***@${bank}`;
}
