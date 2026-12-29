import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type http from 'node:http';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { openDatabase, type SqliteDatabase } from '../../src/backend/db/connection';
import { runMigrations } from '../../src/backend/db/migrator';
import { seedInitialData } from '../../src/backend/db/seed';
import { startApiServer } from '../../src/backend/server';
import { listCategories } from '../../src/backend/repositories/categoryRepo';
import { createProduct } from '../../src/backend/repositories/productRepo';
import { createOrder } from '../../src/backend/repositories/orderRepo';
import type { SalesReportSummary } from '../../src/backend/repositories/reportRepo';
import type { BackupLog } from '../../src/shared/types';

function todayIso(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(
    d.getDate()
  ).padStart(2, '0')}`;
}

describe('Phase 9: Reports, Excel/PDF Exports, Expenses, Backup & Restore', () => {
  let tempDir: string;
  let backupDir: string;
  let db: SqliteDatabase;
  let server: http.Server;
  let baseUrl: string;
  let adminToken: string;

  beforeEach(async () => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ytp-cafe-p9-'));
    backupDir = path.join(tempDir, 'backups');
    db = openDatabase(path.join(tempDir, 'p9.db'));
    runMigrations(db);
    seedInitialData(db, { defaultAdminPassword: 'AdminPassword!99' });

    const started = await startApiServer(db, 0, { backupDir });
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

  it('calculates sales/profit/expenses accurately and exports valid Excel & PDF binaries', async () => {
    const today = todayIso();
    const [cat] = listCategories(db);
    const coffee = createProduct(db, {
      categoryId: cat.id,
      name: 'Cappuccino',
      sellingPricePaise: 15000, // Rs.150
      purchaseCostPaise: 5000, // Rs.50
    });

    createOrder(db, {
      orderType: 'takeaway',
      paymentMethod: 'cash',
      discountType: 'flat',
      discountValue: 1000, // Rs.10 discount
      items: [{ productId: coffee.id, quantity: 2 }], // Gross Rs.300, Net Rs.290, COGS Rs.100
      createdByUserId: 1,
      markCashOrCardPaid: true,
    });

    const expRes = await fetch(`${baseUrl}/api/expenses`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({
        title: 'Dairy Milk Crate',
        category: 'ingredients',
        amountPaise: 8000, // Rs.80
        expenseDate: today,
      }),
    });
    expect(expRes.status).toBe(201);

    const summaryRes = await fetch(
      `${baseUrl}/api/reports/summary?from=${today}&to=${today}`,
      { headers: { Authorization: `Bearer ${adminToken}` } }
    );
    expect(summaryRes.status).toBe(200);
    const summary = (await summaryRes.json()) as SalesReportSummary;

    expect(summary.totalOrders).toBe(1);
    expect(summary.grossSubtotalPaise).toBe(30000);
    expect(summary.totalDiscountPaise).toBe(1000);
    expect(summary.netSalesPaise).toBe(29000);
    expect(summary.estimatedCogsPaise).toBe(10000);
    expect(summary.totalExpensesPaise).toBe(8000);
    expect(summary.estimatedGrossProfitPaise).toBe(19000); // 290 - 100
    expect(summary.estimatedNetProfitPaise).toBe(11000); // 190 - 80

    // Excel export (.xlsx starts with PK zip signature)
    const excelRes = await fetch(
      `${baseUrl}/api/reports/export/excel?from=${today}&to=${today}`,
      { headers: { Authorization: `Bearer ${adminToken}` } }
    );
    expect(excelRes.status).toBe(200);
    const excelBuf = Buffer.from(await excelRes.arrayBuffer());
    expect(excelBuf.subarray(0, 2).toString('ascii')).toBe('PK');

    // PDF export (.pdf starts with %PDF)
    const pdfRes = await fetch(
      `${baseUrl}/api/reports/export/pdf?from=${today}&to=${today}`,
      { headers: { Authorization: `Bearer ${adminToken}` } }
    );
    expect(pdfRes.status).toBe(200);
    const pdfBuf = Buffer.from(await pdfRes.arrayBuffer());
    expect(pdfBuf.subarray(0, 4).toString('ascii')).toBe('%PDF');
  });

  it('creates a backup, verifies integrity, and safely restores data with pre_restore snapshot', async () => {
    const [cat] = listCategories(db);
    const prod = createProduct(db, {
      categoryId: cat.id,
      name: 'Original Item',
      sellingPricePaise: 10000,
    });
    expect(prod.name).toBe('Original Item');

    // 1. Create backup containing 'Original Item'
    const backupRes = await fetch(`${baseUrl}/api/backups/create`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({ backupType: 'manual_usb', targetDir: backupDir }),
    });
    expect(backupRes.status).toBe(201);
    const backupLog = (await backupRes.json()) as BackupLog;

    // 2. Verify backup
    const verifyRes = await fetch(`${baseUrl}/api/backups/verify`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({ filePath: backupLog.filePath }),
    });
    expect(await verifyRes.json()).toEqual({ valid: true });

    // 3. Mutate live DB by adding a second product
    createProduct(db, {
      categoryId: cat.id,
      name: 'Added After Backup',
      sellingPricePaise: 20000,
    });
    const beforeCount = (
      db.prepare('SELECT COUNT(*) AS c FROM products').get() as { c: number }
    ).c;
    expect(beforeCount).toBe(2);

    // 4. Restore from backup -> live DB returns to 1 product & creates pre_restore snapshot
    const restoreRes = await fetch(`${baseUrl}/api/backups/restore`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({ filePath: backupLog.filePath }),
    });
    expect(restoreRes.status).toBe(200);
    const restoreBody = (await restoreRes.json()) as {
      ok: boolean;
      safetyBackupPath: string;
    };
    expect(restoreBody.ok).toBe(true);
    expect(fs.existsSync(restoreBody.safetyBackupPath)).toBe(true);

    const afterCount = (
      db.prepare('SELECT COUNT(*) AS c FROM products').get() as { c: number }
    ).c;
    expect(afterCount).toBe(1);
  });
});
