import type { SqliteDatabase } from '../db/connection';
import type { Order } from '../../shared/types';
import { getSettings } from '../repositories/settingsRepo';
import { getOrderById } from '../repositories/orderRepo';
import {
  formatKotPreviewText,
  formatReceiptPreviewText,
} from '../hardware/escposFormatter';
import { MockPrinterDriver } from '../hardware/mockPrinterDriver';
import type {
  CustomerReceiptPayload,
  IPrinterDriver,
  KotPrintPayload,
  PrintResult,
} from '../hardware/printerInterface';
import { TcpEscPosDriver } from '../hardware/tcpEscPosDriver';
import { WindowsSpoolerDriver } from '../hardware/windowsSpoolerDriver';

export function createPrinterDriver(db: SqliteDatabase): IPrinterDriver {
  const settings = getSettings(db);

  if (settings.printerInterface === 'mock') {
    return new MockPrinterDriver({
      cafeName: settings.cafeName,
      paperWidthMm: settings.printerPaperWidthMm,
      autoCut: settings.printerAutoCut,
    });
  }

  if (settings.printerInterface === 'tcp_escpos') {
    return new TcpEscPosDriver({
      ip: settings.printerIp,
      port: settings.printerPort,
      cafeName: settings.cafeName,
      paperWidthMm: settings.printerPaperWidthMm,
      autoCut: settings.printerAutoCut,
    });
  }

  return new WindowsSpoolerDriver({
    printerName: settings.printerName,
    cafeName: settings.cafeName,
    paperWidthMm: settings.printerPaperWidthMm,
    autoCut: settings.printerAutoCut,
  });
}

export function buildOrderPrintPayloads(
  db: SqliteDatabase,
  order: Order
): {
  kot: KotPrintPayload;
  receipt: CustomerReceiptPayload;
} {
  const settings = getSettings(db);
  const kotRow = db
    .prepare('SELECT kot_number FROM kot_tickets WHERE order_id = ? LIMIT 1')
    .get(order.id) as { kot_number: string } | undefined;

  const kot: KotPrintPayload = {
    cafeName: settings.cafeName,
    kotNumber: kotRow?.kot_number ?? `KOT-${order.orderNumber}`,
    orderNumber: order.orderNumber,
    orderType: order.orderType,
    createdAt: order.createdAt,
    notes: order.notes,
    items: (order.items ?? []).map((item) => ({
      name: item.productNameSnapshot,
      quantity: item.quantity,
      notes: item.notes,
    })),
  };

  const receipt: CustomerReceiptPayload = {
    cafeName: settings.cafeName,
    address: settings.address,
    phone: settings.phone,
    gstEnabled: settings.gstEnabled,
    gstin: settings.gstin,
    logoPath: settings.logoPath,
    orderNumber: order.orderNumber,
    orderType: order.orderType,
    createdAt: order.createdAt,
    customerName: order.customerNameSnapshot,
    customerMobile: order.customerMobileSnapshot,
    currencySymbol: settings.currencySymbol,
    items: (order.items ?? []).map((item) => ({
      name: item.productNameSnapshot,
      quantity: item.quantity,
      unitPricePaise: item.unitPricePaise,
      lineTotalPaise: item.lineTotalPaise,
    })),
    subtotalPaise: order.subtotalPaise,
    discountPaise: order.discountPaise,
    taxPaise: order.taxPaise,
    cgstPaise: order.cgstPaise,
    sgstPaise: order.sgstPaise,
    grandTotalPaise: order.grandTotalPaise,
    paymentMethod: order.paymentMethod,
    paymentStatus: order.paymentStatus,
    footerMessage: settings.receiptFooterMessage,
  };

  return { kot, receipt };
}

export function getOrderPrintPreviews(
  db: SqliteDatabase,
  orderId: number
): { kotText: string; receiptText: string } | null {
  const order = getOrderById(db, orderId);
  if (!order) return null;
  const settings = getSettings(db);
  const { kot, receipt } = buildOrderPrintPayloads(db, order);
  return {
    kotText: formatKotPreviewText(kot, settings.printerPaperWidthMm),
    receiptText: formatReceiptPreviewText(receipt, settings.printerPaperWidthMm),
  };
}

export async function printOrderKot(
  db: SqliteDatabase,
  orderId: number,
  driverOverride?: IPrinterDriver
): Promise<PrintResult> {
  const order = getOrderById(db, orderId);
  if (!order) {
    return { success: false, bytesWritten: 0, error: 'Order not found' };
  }

  const settings = getSettings(db);
  const driver = driverOverride ?? createPrinterDriver(db);
  const { kot } = buildOrderPrintPayloads(db, order);
  const result = await driver.printKot(kot);

  if (result.success) {
    db.prepare(
      `UPDATE kot_tickets
       SET status = 'printed', printer_name = ?, error_message = NULL, printed_at = datetime('now')
       WHERE order_id = ?`
    ).run(settings.printerName ?? settings.printerInterface, order.id);

    db.prepare(
      "UPDATE orders SET kot_printed_count = kot_printed_count + 1, updated_at = datetime('now') WHERE id = ?"
    ).run(order.id);
  } else {
    db.prepare(
      `UPDATE kot_tickets
       SET status = 'failed', printer_name = ?, error_message = ?
       WHERE order_id = ?`
    ).run(
      settings.printerName ?? settings.printerInterface,
      result.error ?? 'Print failed',
      order.id
    );
  }

  return result;
}

export async function printOrderReceipt(
  db: SqliteDatabase,
  orderId: number,
  driverOverride?: IPrinterDriver
): Promise<PrintResult> {
  const order = getOrderById(db, orderId);
  if (!order) {
    return { success: false, bytesWritten: 0, error: 'Order not found' };
  }
  if (order.paymentStatus !== 'paid') {
    return {
      success: false,
      bytesWritten: 0,
      error: 'Customer receipt can only be printed for paid orders',
    };
  }

  const driver = driverOverride ?? createPrinterDriver(db);
  const { receipt } = buildOrderPrintPayloads(db, order);
  const result = await driver.printCustomerReceipt(receipt);

  if (result.success) {
    db.prepare(
      "UPDATE orders SET receipt_printed_count = receipt_printed_count + 1, updated_at = datetime('now') WHERE id = ?"
    ).run(order.id);
  }

  return result;
}
