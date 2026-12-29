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
import { createIngredient } from '../../src/backend/repositories/ingredientRepo';
import { createOrder } from '../../src/backend/repositories/orderRepo';
import type { DashboardSummary } from '../../src/backend/repositories/dashboardRepo';

describe('Phase 3 Auth, RBAC & Live Dashboard API', () => {
  let tempDir: string;
  let db: SqliteDatabase;
  let server: http.Server;
  let baseUrl: string;

  beforeEach(async () => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ytp-cafe-api-'));
    db = openDatabase(path.join(tempDir, 'api.db'));
    runMigrations(db);
    seedInitialData(db, { defaultAdminPassword: 'AdminPassword!99' });
    const started = await startApiServer(db, 0);
    server = started.server;
    baseUrl = `http://127.0.0.1:${started.port}`;
  });

  afterEach(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    db.close();
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  it('enforces authentication and role-based access control (Admin vs Staff)', async () => {
    // 1. Unauthenticated access rejected
    const unauth = await fetch(`${baseUrl}/api/dashboard/summary`);
    expect(unauth.status).toBe(401);

    // 2. Admin login
    const adminLoginRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        username: 'admin',
        password: 'AdminPassword!99',
      }),
    });
    expect(adminLoginRes.status).toBe(200);
    const adminSession = (await adminLoginRes.json()) as {
      token: string;
      user: { role: string };
    };
    expect(adminSession.user.role).toBe('admin');

    // 3. Admin creates a Staff account
    const createStaffRes = await fetch(`${baseUrl}/api/users`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminSession.token}`,
      },
      body: JSON.stringify({
        username: 'cashier1',
        fullName: 'Counter Cashier',
        role: 'staff',
        password: 'StaffPassword!1',
      }),
    });
    expect(createStaffRes.status).toBe(201);

    // 4. Staff login
    const staffLoginRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        username: 'cashier1',
        password: 'StaffPassword!1',
      }),
    });
    expect(staffLoginRes.status).toBe(200);
    const staffSession = (await staffLoginRes.json()) as {
      token: string;
      user: { role: string };
    };
    expect(staffSession.user.role).toBe('staff');

    // 5. Staff blocked from admin-only endpoints
    const staffCreateUser = await fetch(`${baseUrl}/api/users`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${staffSession.token}`,
      },
      body: JSON.stringify({
        username: 'hacker',
        fullName: 'Nope',
        role: 'admin',
        password: 'Password123',
      }),
    });
    expect(staffCreateUser.status).toBe(403);

    const staffUpdateSettings = await fetch(`${baseUrl}/api/settings`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${staffSession.token}`,
      },
      body: JSON.stringify({ cafeName: 'Hijacked Cafe' }),
    });
    expect(staffUpdateSettings.status).toBe(403);

    // 6. Staff can read dashboard & settings
    const staffDash = await fetch(`${baseUrl}/api/dashboard/summary`, {
      headers: { Authorization: `Bearer ${staffSession.token}` },
    });
    expect(staffDash.status).toBe(200);
  });

  it('computes real dashboard metrics, charts, low-stock alerts, and recent transactions from SQLite', async () => {
    const loginRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        username: 'admin',
        password: 'AdminPassword!99',
      }),
    });
    const { token } = (await loginRes.json()) as { token: string };

    const [hotDrinks] = listCategories(db);
    const coffee = createProduct(db, {
      categoryId: hotDrinks.id,
      name: 'Filter Coffee',
      sellingPricePaise: 8000,
    });
    createProduct(db, {
      categoryId: hotDrinks.id,
      name: 'Bottled Cold Brew',
      sellingPricePaise: 12000,
      inventoryMode: 'direct',
      directStockQty: 2,
      lowStockThreshold: 5,
    });
    createIngredient(db, {
      name: 'Sugar',
      unit: 'g',
      currentStock: 50,
      lowStockThreshold: 200,
    });

    // Paid cash order
    createOrder(db, {
      orderType: 'takeaway',
      paymentMethod: 'cash',
      customerName: 'Priya',
      customerMobile: '9876501234',
      items: [{ productId: coffee.id, quantity: 3 }],
      createdByUserId: 1,
      markCashOrCardPaid: true,
    });

    // Pending UPI order
    createOrder(db, {
      orderType: 'dine_in',
      paymentMethod: 'upi',
      items: [{ productId: coffee.id, quantity: 1 }],
      createdByUserId: 1,
    });

    const dashRes = await fetch(`${baseUrl}/api/dashboard/summary`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(dashRes.status).toBe(200);
    const summary = (await dashRes.json()) as DashboardSummary;

    expect(summary.todaySalesPaise).toBe(24000); // 3 x Rs.80
    expect(summary.todayTotalOrders).toBe(2);
    expect(summary.todayPaidOrders).toBe(1);
    expect(summary.pendingPaymentsCount).toBe(1);
    expect(summary.pendingPaymentsPaise).toBe(8000);
    expect(summary.totalCustomers).toBe(1);
    expect(summary.dailyRevenue).toHaveLength(14);
    expect(summary.monthlyRevenue).toHaveLength(6);
    expect(summary.bestSellingProducts[0]).toMatchObject({
      productName: 'Filter Coffee',
      totalQuantity: 3,
      totalRevenuePaise: 24000,
    });
    expect(summary.lowStockItems.map((i) => i.name)).toEqual(
      expect.arrayContaining(['Sugar', 'Bottled Cold Brew'])
    );
    expect(summary.recentTransactions).toHaveLength(2);
  });
});
