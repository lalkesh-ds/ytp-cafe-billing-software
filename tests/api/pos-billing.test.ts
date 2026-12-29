import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type http from 'node:http';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { openDatabase, type SqliteDatabase } from '../../src/backend/db/connection';
import { runMigrations } from '../../src/backend/db/migrator';
import { seedInitialData } from '../../src/backend/db/seed';
import { startApiServer } from '../../src/backend/server';
import type { Order, Product } from '../../src/shared/types';

describe('Phase 4 Product Catalog, Image Upload & Counter POS Billing API', () => {
  let tempDir: string;
  let db: SqliteDatabase;
  let server: http.Server;
  let baseUrl: string;
  let adminToken: string;
  let staffToken: string;

  beforeEach(async () => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ytp-cafe-pos-'));
    db = openDatabase(path.join(tempDir, 'pos.db'));
    runMigrations(db);
    seedInitialData(db, { defaultAdminPassword: 'AdminPassword!99' });

    const started = await startApiServer(db, 0, {
      uploadsDir: path.join(tempDir, 'uploads'),
    });
    server = started.server;
    baseUrl = `http://127.0.0.1:${started.port}`;

    const adminRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        username: 'admin',
        password: 'AdminPassword!99',
      }),
    });
    adminToken = ((await adminRes.json()) as { token: string }).token;

    await fetch(`${baseUrl}/api/users`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({
        username: 'barista',
        fullName: 'Barista Staff',
        role: 'staff',
        password: 'StaffPassword!1',
      }),
    });

    const staffRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        username: 'barista',
        password: 'StaffPassword!1',
      }),
    });
    staffToken = ((await staffRes.json()) as { token: string }).token;
  });

  afterEach(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    db.close();
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  it('supports product CRUD, local image upload, and blocks staff from deleting products', async () => {
    // 1x1 transparent PNG
    const tinyPng =
      'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=';

    const uploadRes = await fetch(`${baseUrl}/api/uploads/product-image`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({ dataUrl: tinyPng }),
    });
    expect(uploadRes.status).toBe(201);
    const { imagePath } = (await uploadRes.json()) as { imagePath: string };
    expect(imagePath).toMatch(/^\/uploads\/products\/.+\.png$/);

    const imgFetch = await fetch(`${baseUrl}${imagePath}`);
    expect(imgFetch.status).toBe(200);

    const catsRes = await fetch(`${baseUrl}/api/categories`, {
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    const cats = (await catsRes.json()) as Array<{ id: number }>;

    const createProdRes = await fetch(`${baseUrl}/api/products`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({
        categoryId: cats[0].id,
        name: 'Iced Americano',
        imagePath,
        sellingPricePaise: 13000,
        inventoryMode: 'direct',
        directStockQty: 10,
      }),
    });
    expect(createProdRes.status).toBe(201);
    const prod = (await createProdRes.json()) as Product;

    // Staff cannot delete
    const staffDel = await fetch(`${baseUrl}/api/products/${prod.id}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${staffToken}` },
    });
    expect(staffDel.status).toBe(403);

    // Non-empty category cannot be deleted (409)
    const nonEmptyDel = await fetch(`${baseUrl}/api/categories/${cats[0].id}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    expect(nonEmptyDel.status).toBe(409);

    // Empty category CAN be deleted by admin (200), blocked for staff (403)
    const emptyCatRes = await fetch(`${baseUrl}/api/categories`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({ name: 'Unused Extra Category' }),
    });
    const emptyCat = (await emptyCatRes.json()) as { id: number };

    const staffCatDel = await fetch(`${baseUrl}/api/categories/${emptyCat.id}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${staffToken}` },
    });
    expect(staffCatDel.status).toBe(403);

    const adminCatDel = await fetch(`${baseUrl}/api/categories/${emptyCat.id}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    expect(adminCatDel.status).toBe(200);
  });

  it('creates cash and UPI orders via API, looks up customer, and handles admin-only refund with stock reversal', async () => {
    const catsRes = await fetch(`${baseUrl}/api/categories`, {
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    const cats = (await catsRes.json()) as Array<{ id: number }>;

    const prodRes = await fetch(`${baseUrl}/api/products`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({
        categoryId: cats[0].id,
        name: 'Cold Brew Bottle',
        sellingPricePaise: 15000,
        inventoryMode: 'direct',
        directStockQty: 8,
      }),
    });
    const prod = (await prodRes.json()) as Product;

    // Staff places cash order with 10% discount (1000 bps)
    const cashOrderRes = await fetch(`${baseUrl}/api/orders`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${staffToken}`,
      },
      body: JSON.stringify({
        orderType: 'dine_in',
        paymentMethod: 'cash',
        customerName: 'Rohan',
        customerMobile: '9876543211',
        whatsappConsent: true,
        discountType: 'percent',
        discountValue: 1000,
        items: [{ productId: prod.id, quantity: 2 }],
      }),
    });
    expect(cashOrderRes.status).toBe(201);
    const cashOrder = (await cashOrderRes.json()) as Order;
    expect(cashOrder.status).toBe('completed');
    expect(cashOrder.paymentStatus).toBe('paid');
    expect(cashOrder.subtotalPaise).toBe(30000);
    expect(cashOrder.discountPaise).toBe(3000);
    expect(cashOrder.grandTotalPaise).toBe(27000);

    // Stock dropped from 8 -> 6
    const prodAfterCash = await (
      await fetch(`${baseUrl}/api/products/${prod.id}`, {
        headers: { Authorization: `Bearer ${staffToken}` },
      })
    ).json();
    expect((prodAfterCash as Product).directStockQty).toBe(6);

    // Customer lookup by mobile works
    const custRes = await fetch(
      `${baseUrl}/api/customers/by-mobile/9876543211`,
      { headers: { Authorization: `Bearer ${staffToken}` } }
    );
    expect(custRes.status).toBe(200);
    const cust = (await custRes.json()) as { name: string; totalOrders: number };
    expect(cust.name).toBe('Rohan');
    expect(cust.totalOrders).toBe(1);

    // Add 1 more Cold Brew Bottle to the completed cash order before refunding
    const addRes = await fetch(`${baseUrl}/api/orders/${cashOrder.id}/items`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${staffToken}`,
      },
      body: JSON.stringify({
        items: [{ productId: prod.id, quantity: 1 }],
      }),
    });
    expect(addRes.status).toBe(200);
    const expandedOrder = (await addRes.json()) as Order;
    expect(expandedOrder.subtotalPaise).toBe(45000); // 3 x 150
    expect(expandedOrder.discountPaise).toBe(4500); // 10% of 450
    expect(expandedOrder.grandTotalPaise).toBe(40500);
    expect(expandedOrder.items?.[0].quantity).toBe(3);

    // Stock dropped from 6 -> 5
    const prodAfterAdd = await (
      await fetch(`${baseUrl}/api/products/${prod.id}`, {
        headers: { Authorization: `Bearer ${staffToken}` },
      })
    ).json();
    expect((prodAfterAdd as Product).directStockQty).toBe(5);

    // Staff cannot refund; Admin can refund & restore ALL stock (original 2 + added 1) back to 8
    const staffRefund = await fetch(
      `${baseUrl}/api/orders/${cashOrder.id}/refund`,
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${staffToken}` },
      }
    );
    expect(staffRefund.status).toBe(403);

    const adminRefund = await fetch(
      `${baseUrl}/api/orders/${cashOrder.id}/refund`,
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${adminToken}` },
      }
    );
    expect(adminRefund.status).toBe(200);

    const prodAfterRefund = await (
      await fetch(`${baseUrl}/api/products/${prod.id}`, {
        headers: { Authorization: `Bearer ${adminToken}` },
      })
    ).json();
    expect((prodAfterRefund as Product).directStockQty).toBe(8);

    // Staff places UPI order -> stays pending_payment
    const upiOrderRes = await fetch(`${baseUrl}/api/orders`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${staffToken}`,
      },
      body: JSON.stringify({
        orderType: 'takeaway',
        paymentMethod: 'upi',
        items: [{ productId: prod.id, quantity: 1 }],
      }),
    });
    expect(upiOrderRes.status).toBe(201);
    const upiOrder = (await upiOrderRes.json()) as Order;
    expect(upiOrder.status).toBe('pending_payment');
    expect(upiOrder.paymentStatus).toBe('pending');

    // Staff cannot delete an order (403); Admin can delete (200)
    const staffDelOrder = await fetch(`${baseUrl}/api/orders/${upiOrder.id}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${staffToken}` },
    });
    expect(staffDelOrder.status).toBe(403);

    const adminDelOrder = await fetch(`${baseUrl}/api/orders/${upiOrder.id}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    expect(adminDelOrder.status).toBe(200);

    const checkDeleted = await fetch(`${baseUrl}/api/orders/${upiOrder.id}`, {
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    expect(checkDeleted.status).toBe(404);
  });
});
