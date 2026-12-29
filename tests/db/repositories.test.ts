import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { openDatabase, type SqliteDatabase } from '../../src/backend/db/connection';
import { runMigrations } from '../../src/backend/db/migrator';
import { seedInitialData } from '../../src/backend/db/seed';
import { listCategories } from '../../src/backend/repositories/categoryRepo';
import { createProduct } from '../../src/backend/repositories/productRepo';
import { updateSettings } from '../../src/backend/repositories/settingsRepo';
import {
  createOrder,
  getOrderById,
  markOrderPaymentVerified,
} from '../../src/backend/repositories/orderRepo';
import { findCustomerByMobile } from '../../src/backend/repositories/customerRepo';

describe('Order Billing, Configurable Tax & Payment Verification', () => {
  let tempDir: string;
  let db: SqliteDatabase;

  beforeEach(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ytp-cafe-orders-'));
    db = openDatabase(path.join(tempDir, 'pos.db'));
    runMigrations(db);
    seedInitialData(db);
  });

  afterEach(() => {
    db.close();
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  it('creates non-GST cash orders with KOT ticket and updates customer spend', () => {
    const [hotDrinks] = listCategories(db);
    const latte = createProduct(db, {
      categoryId: hotDrinks.id,
      name: 'Cafe Latte',
      sellingPricePaise: 15000, // Rs. 150
      purchaseCostPaise: 4000,
      gstRateBps: 500,
    });

    const order = createOrder(db, {
      orderType: 'takeaway',
      paymentMethod: 'cash',
      customerName: 'Aarav',
      customerMobile: '9876543210',
      whatsappConsent: true,
      discountType: 'flat',
      discountValue: 1000, // Rs. 10 off
      items: [{ productId: latte.id, quantity: 2 }],
      createdByUserId: 1,
      markCashOrCardPaid: true,
    });

    expect(order.status).toBe('completed');
    expect(order.paymentStatus).toBe('paid');
    expect(order.subtotalPaise).toBe(30000);
    expect(order.discountPaise).toBe(1000);
    expect(order.taxPaise).toBe(0); // non-GST by default
    expect(order.grandTotalPaise).toBe(29000);

    const kot = db
      .prepare('SELECT * FROM kot_tickets WHERE order_id = ?')
      .get(order.id) as { kot_number: string; status: string };
    expect(kot.kot_number).toBe(`KOT-${order.orderNumber}`);
    expect(kot.status).toBe('pending');

    const customer = findCustomerByMobile(db, '9876543210');
    expect(customer?.totalOrders).toBe(1);
    expect(customer?.totalSpentPaise).toBe(29000);
    expect(customer?.whatsappConsent).toBe(true);
  });

  it('applies CGST/SGST automatically when GST is enabled in settings', () => {
    updateSettings(db, { gstEnabled: true, gstin: '27ABCDE1234F1Z5' });
    const [hotDrinks] = listCategories(db);
    const mocha = createProduct(db, {
      categoryId: hotDrinks.id,
      name: 'Mocha',
      sellingPricePaise: 20000,
      gstRateBps: 500, // 5%
    });

    const order = createOrder(db, {
      orderType: 'dine_in',
      paymentMethod: 'cash',
      items: [{ productId: mocha.id, quantity: 1 }],
      createdByUserId: 1,
      markCashOrCardPaid: true,
    });

    expect(order.taxPaise).toBe(1000); // 5% of 200.00 = 10.00
    expect(order.cgstPaise).toBe(500);
    expect(order.sgstPaise).toBe(500);
    expect(order.grandTotalPaise).toBe(21000);
  });

  it('keeps UPI orders pending until verified and blocks duplicate gateway payment IDs', () => {
    const [hotDrinks] = listCategories(db);
    const espresso = createProduct(db, {
      categoryId: hotDrinks.id,
      name: 'Espresso',
      sellingPricePaise: 10000,
    });

    const upiOrder1 = createOrder(db, {
      orderType: 'takeaway',
      paymentMethod: 'upi',
      items: [{ productId: espresso.id, quantity: 1 }],
      createdByUserId: 1,
      markCashOrCardPaid: true, // ignored for UPI!
    });

    expect(upiOrder1.status).toBe('pending_payment');
    expect(upiOrder1.paymentStatus).toBe('pending');
    expect(upiOrder1.inventoryDeducted).toBe(false);

    const verified = markOrderPaymentVerified(db, {
      orderId: upiOrder1.id,
      userId: 1,
      provider: 'razorpay',
      verificationSource: 'webhook',
      idempotencyKey: 'rzp-evt-001',
      gatewayPaymentId: 'pay_Rzp12345',
      gatewayQrId: 'qr_Rzp12345',
    });

    expect(verified.status).toBe('completed');
    expect(verified.paymentStatus).toBe('paid');

    const upiOrder2 = createOrder(db, {
      orderType: 'takeaway',
      paymentMethod: 'upi',
      items: [{ productId: espresso.id, quantity: 1 }],
      createdByUserId: 1,
    });

    expect(() =>
      markOrderPaymentVerified(db, {
        orderId: upiOrder2.id,
        userId: 1,
        provider: 'razorpay',
        verificationSource: 'webhook',
        idempotencyKey: 'rzp-evt-002',
        gatewayPaymentId: 'pay_Rzp12345', // duplicate!
      })
    ).toThrow(/Duplicate gateway payment ID/);

    expect(getOrderById(db, upiOrder2.id)?.paymentStatus).toBe('pending');
  });
});
