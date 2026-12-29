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
import {
  buildWhatsAppClickToChatUrl,
  formatWhatsAppReceiptMessage,
} from '../../src/shared/whatsapp';
import type { Customer, Ingredient, Order, Product } from '../../src/shared/types';

describe('Phase 7 & 8: WhatsApp Click-to-Chat, Ingredient Recipes & Customer CRM', () => {
  let tempDir: string;
  let db: SqliteDatabase;
  let server: http.Server;
  let baseUrl: string;
  let adminToken: string;
  let staffToken: string;

  beforeEach(async () => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ytp-cafe-p78-'));
    db = openDatabase(path.join(tempDir, 'p78.db'));
    runMigrations(db);
    seedInitialData(db, { defaultAdminPassword: 'AdminPassword!99' });

    const started = await startApiServer(db, 0);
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
        username: 'cashier',
        fullName: 'Cashier',
        role: 'staff',
        password: 'StaffPassword!1',
      }),
    });

    const staffRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        username: 'cashier',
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

  it('builds free WhatsApp Click-to-Chat URLs and records share timestamp', async () => {
    const [hotDrinks] = listCategories(db);
    const prodRes = await fetch(`${baseUrl}/api/products`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({
        categoryId: hotDrinks.id,
        name: 'Espresso',
        sellingPricePaise: 9000,
      }),
    });
    const prod = (await prodRes.json()) as Product;

    const orderRes = await fetch(`${baseUrl}/api/orders`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${staffToken}`,
      },
      body: JSON.stringify({
        orderType: 'takeaway',
        paymentMethod: 'cash',
        customerName: 'Ananya',
        customerMobile: '9876543210',
        whatsappConsent: true,
        items: [{ productId: prod.id, quantity: 2 }],
      }),
    });
    const order = (await orderRes.json()) as Order;

    const msg = formatWhatsAppReceiptMessage(order, {
      cafeName: 'YTP Cafe',
      gstEnabled: false,
    });
    expect(msg).toContain('Hello Ananya!');
    expect(msg).toContain('Espresso x 2');
    expect(msg).toContain('₹180.00');

    const url = buildWhatsAppClickToChatUrl(order.customerMobileSnapshot, msg);
    expect(url.startsWith('https://wa.me/919876543210?text=')).toBe(true);

    const noPhoneUrl = buildWhatsAppClickToChatUrl(null, msg);
    expect(noPhoneUrl.startsWith('https://wa.me/?text=')).toBe(true);

    const sharedRes = await fetch(
      `${baseUrl}/api/orders/${order.id}/whatsapp-shared`,
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${staffToken}` },
      }
    );
    expect(sharedRes.status).toBe(200);
    const updatedOrder = (await sharedRes.json()) as Order;
    expect(updatedOrder.whatsappSharedAt).not.toBeNull();
  });

  it('manages ingredients, recipes, admin-only stock adjustments, and customer order history', async () => {
    const [hotDrinks] = listCategories(db);

    const milkRes = await fetch(`${baseUrl}/api/ingredients`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({
        name: 'Whole Milk',
        unit: 'ml',
        currentStock: 1000,
        lowStockThreshold: 300,
      }),
    });
    const milk = (await milkRes.json()) as Ingredient;

    const prodRes = await fetch(`${baseUrl}/api/products`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({
        categoryId: hotDrinks.id,
        name: 'Flat White',
        sellingPricePaise: 16000,
      }),
    });
    const flatWhite = (await prodRes.json()) as Product;

    // Set recipe: 200 ml milk per Flat White
    const recipeRes = await fetch(
      `${baseUrl}/api/products/${flatWhite.id}/recipe`,
      {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify({
          items: [{ ingredientId: milk.id, quantityRequired: 200 }],
        }),
      }
    );
    expect(recipeRes.status).toBe(200);

    // Staff cannot adjust stock
    const staffAdj = await fetch(`${baseUrl}/api/inventory/adjust`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${staffToken}`,
      },
      body: JSON.stringify({
        itemType: 'ingredient',
        itemId: milk.id,
        deltaQty: 500,
        reason: 'restock',
      }),
    });
    expect(staffAdj.status).toBe(403);

    // Admin restocks +500ml -> 1500ml
    const adminAdj = await fetch(`${baseUrl}/api/inventory/adjust`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({
        itemType: 'ingredient',
        itemId: milk.id,
        deltaQty: 500,
        reason: 'restock',
      }),
    });
    expect(adminAdj.status).toBe(201);

    // Create customer & order -> deducts 200ml -> 1300ml
    const custRes = await fetch(`${baseUrl}/api/customers`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${staffToken}`,
      },
      body: JSON.stringify({
        name: 'Vikram',
        mobile: '9876543299',
        preferences: 'Extra hot',
        whatsappConsent: true,
      }),
    });
    const customer = (await custRes.json()) as Customer;

    await fetch(`${baseUrl}/api/orders`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${staffToken}`,
      },
      body: JSON.stringify({
        orderType: 'dine_in',
        paymentMethod: 'cash',
        customerId: customer.id,
        items: [{ productId: flatWhite.id, quantity: 1 }],
      }),
    });

    const ingList = (await (
      await fetch(`${baseUrl}/api/ingredients`, {
        headers: { Authorization: `Bearer ${staffToken}` },
      })
    ).json()) as Ingredient[];
    expect(ingList.find((i) => i.id === milk.id)?.currentStock).toBe(1300);

    const custDetail = (await (
      await fetch(`${baseUrl}/api/customers/${customer.id}`, {
        headers: { Authorization: `Bearer ${staffToken}` },
      })
    ).json()) as { customer: Customer; orders: unknown[] };
    expect(custDetail.customer.totalOrders).toBe(1);
    expect(custDetail.orders).toHaveLength(1);
  });
});
