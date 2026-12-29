import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type http from 'node:http';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { openDatabase, type SqliteDatabase } from '../../src/backend/db/connection';
import { runMigrations } from '../../src/backend/db/migrator';
import { seedInitialData } from '../../src/backend/db/seed';
import { startApiServer } from '../../src/backend/server';
import { updateSettings } from '../../src/backend/repositories/settingsRepo';
import { listCategories } from '../../src/backend/repositories/categoryRepo';
import { createProduct } from '../../src/backend/repositories/productRepo';
import { MockPrinterDriver } from '../../src/backend/hardware/mockPrinterDriver';
import {
  printOrderKot,
  printOrderReceipt,
} from '../../src/backend/services/printerService';
import type { Order } from '../../src/shared/types';

describe('Phase 5 Thermal Printer HAL, ESC/POS Formatter & Independent KOT/Receipt Printing', () => {
  let tempDir: string;
  let db: SqliteDatabase;
  let server: http.Server;
  let baseUrl: string;
  let adminToken: string;

  beforeEach(async () => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ytp-cafe-print-'));
    db = openDatabase(path.join(tempDir, 'print.db'));
    runMigrations(db);
    seedInitialData(db, { defaultAdminPassword: 'AdminPassword!99' });
    updateSettings(db, { printerInterface: 'mock' });

    const started = await startApiServer(db, 0);
    server = started.server;
    baseUrl = `http://127.0.0.1:${started.port}`;

    const loginRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        username: 'admin',
        password: 'AdminPassword!99',
      }),
    });
    adminToken = ((await loginRes.json()) as { token: string }).token;
  });

  afterEach(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    db.close();
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  it('auto-prints KOT & Receipt independently for cash orders, and blocks receipt for unpaid UPI orders', async () => {
    const [hotDrinks] = listCategories(db);
    const chai = createProduct(db, {
      categoryId: hotDrinks.id,
      name: 'Masala Chai',
      sellingPricePaise: 4000,
    });

    // Cash order -> both KOT and Receipt auto-print (count = 1 each)
    const cashRes = await fetch(`${baseUrl}/api/orders`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({
        orderType: 'takeaway',
        paymentMethod: 'cash',
        customerName: 'Meera',
        items: [{ productId: chai.id, quantity: 2 }],
      }),
    });
    expect(cashRes.status).toBe(201);
    const cashOrder = (await cashRes.json()) as Order;
    expect(cashOrder.kotPrintedCount).toBe(1);
    expect(cashOrder.receiptPrintedCount).toBe(1);

    // Preview endpoint returns both KOT and Receipt layouts
    const previewRes = await fetch(
      `${baseUrl}/api/orders/${cashOrder.id}/preview`,
      { headers: { Authorization: `Bearer ${adminToken}` } }
    );
    expect(previewRes.status).toBe(200);
    const preview = (await previewRes.json()) as {
      kotText: string;
      receiptText: string;
    };
    expect(preview.kotText).toContain('KITCHEN ORDER TICKET');
    expect(preview.kotText).toContain('Masala Chai');
    expect(preview.receiptText).toContain('GRAND TOTAL');
    expect(preview.receiptText).toContain('Rs.80.00');

    // UPI order -> KOT auto-prints (1), Receipt does NOT print (0) until paid
    const upiRes = await fetch(`${baseUrl}/api/orders`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({
        orderType: 'dine_in',
        paymentMethod: 'upi',
        items: [{ productId: chai.id, quantity: 1 }],
      }),
    });
    const upiOrder = (await upiRes.json()) as Order;
    expect(upiOrder.kotPrintedCount).toBe(1);
    expect(upiOrder.receiptPrintedCount).toBe(0);

    // Manual receipt print for unpaid UPI order is rejected
    const unpaidReceiptRes = await fetch(
      `${baseUrl}/api/orders/${upiOrder.id}/print-receipt`,
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${adminToken}` },
      }
    );
    expect(unpaidReceiptRes.status).toBe(400);
  });

  it('generates valid ESC/POS buffers with partial auto-cut command through MockPrinterDriver', async () => {
    const [hotDrinks] = listCategories(db);
    const latte = createProduct(db, {
      categoryId: hotDrinks.id,
      name: 'Latte',
      sellingPricePaise: 15000,
    });

    const res = await fetch(`${baseUrl}/api/orders`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({
        orderType: 'dine_in',
        paymentMethod: 'cash',
        items: [{ productId: latte.id, quantity: 1 }],
      }),
    });
    const order = (await res.json()) as Order;

    const mockDriver = new MockPrinterDriver({
      cafeName: 'YTP Cafe',
      paperWidthMm: 80,
      autoCut: true,
    });

    const kotRes = await printOrderKot(db, order.id, mockDriver);
    const receiptRes = await printOrderReceipt(db, order.id, mockDriver);
    expect(kotRes.success).toBe(true);
    expect(receiptRes.success).toBe(true);
    expect(mockDriver.jobs).toHaveLength(2);

    // Both jobs end with ESC/POS partial cut (GS V 1 -> 1d 56 01)
    const cutSeq = Buffer.from([0x1d, 0x56, 0x01]);
    expect(mockDriver.jobs[0].bytes.subarray(-3).equals(cutSeq)).toBe(true);
    expect(mockDriver.jobs[1].bytes.subarray(-3).equals(cutSeq)).toBe(true);
  });
});
