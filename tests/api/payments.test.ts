import crypto from 'node:crypto';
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
import { setProductRecipe } from '../../src/backend/repositories/productRepo';
import { updateSettings } from '../../src/backend/repositories/settingsRepo';
import { RazorpayGateway } from '../../src/backend/payments/razorpayGateway';
import type {
  CreateDynamicQrRequest,
  CreateDynamicQrResponse,
  IPaymentGateway,
  PaymentStatusResult,
  VerifiedWebhookEvent,
} from '../../src/backend/payments/paymentGatewayInterface';
import type { Order } from '../../src/shared/types';

class FakeTestGateway implements IPaymentGateway {
  readonly provider = 'razorpay' as const;
  private readonly webhookHelper = new RazorpayGateway({
    keyId: 'test_key',
    keySecret: 'test_secret',
    webhookSecret: 'whsec_test_12345',
  });
  public nextPollStatus: PaymentStatusResult = { status: 'pending' };

  isConfigured(): boolean {
    return true;
  }

  async createDynamicQr(
    request: CreateDynamicQrRequest
  ): Promise<CreateDynamicQrResponse> {
    return {
      gatewayQrId: `qr_test_${request.orderNumber}`,
      gatewayOrderId: null,
      qrPayload: `upi://pay?pa=cafe@razorpay&pn=YTP%20Cafe&am=${(
        request.amountPaise / 100
      ).toFixed(2)}&tr=${request.orderNumber}`,
      expiresAt: new Date(Date.now() + 600_000).toISOString(),
    };
  }

  async fetchPaymentStatus(): Promise<PaymentStatusResult> {
    return this.nextPollStatus;
  }

  verifyWebhookSignature(params: {
    rawBody: string;
    headers: Record<string, string | undefined>;
  }): VerifiedWebhookEvent {
    return this.webhookHelper.verifyWebhookSignature(params);
  }
}

describe('Phase 6 UPI Dynamic QR, Webhook HMAC Verification & Polling Fallback', () => {
  let tempDir: string;
  let db: SqliteDatabase;
  let server: http.Server;
  let baseUrl: string;
  let adminToken: string;
  let fakeGateway: FakeTestGateway;

  beforeEach(async () => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ytp-cafe-pay-'));
    db = openDatabase(path.join(tempDir, 'pay.db'));
    runMigrations(db);
    seedInitialData(db, { defaultAdminPassword: 'AdminPassword!99' });
    updateSettings(db, { printerInterface: 'mock' });
    fakeGateway = new FakeTestGateway();

    const started = await startApiServer(db, 0, {
      paymentOptions: { gatewayOverride: fakeGateway },
    });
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

  it('rejects QR creation cleanly when no payment gateway is configured', async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    const startedNoGw = await startApiServer(db, 0, {
      paymentOptions: { gatewayOverride: null },
    });
    server = startedNoGw.server;
    baseUrl = `http://127.0.0.1:${startedNoGw.port}`;

    const [cat] = listCategories(db);
    const prod = createProduct(db, {
      categoryId: cat.id,
      name: 'Latte',
      sellingPricePaise: 15000,
    });

    const orderRes = await fetch(`${baseUrl}/api/orders`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({
        orderType: 'takeaway',
        paymentMethod: 'upi',
        items: [{ productId: prod.id, quantity: 1 }],
      }),
    });
    const order = (await orderRes.json()) as Order;

    const qrRes = await fetch(`${baseUrl}/api/payments/upi/create-qr`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({ orderId: order.id }),
    });
    expect(qrRes.status).toBe(503);
  });

  it('verifies HMAC webhook signatures, marks order paid, deducts inventory, prints receipt, and prevents replay', async () => {
    const [cat] = listCategories(db);
    const milk = createIngredient(db, {
      name: 'Milk',
      unit: 'ml',
      currentStock: 1000,
      lowStockThreshold: 200,
    });
    const mocha = createProduct(db, {
      categoryId: cat.id,
      name: 'Mocha',
      sellingPricePaise: 18000,
      inventoryMode: 'recipe',
    });
    setProductRecipe(db, mocha.id, [
      { ingredientId: milk.id, quantityRequired: 200 },
    ]);

    const orderRes = await fetch(`${baseUrl}/api/orders`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({
        orderType: 'dine_in',
        paymentMethod: 'upi',
        items: [{ productId: mocha.id, quantity: 1 }],
      }),
    });
    const order = (await orderRes.json()) as Order;
    expect(order.paymentStatus).toBe('pending');
    expect(order.receiptPrintedCount).toBe(0);

    const qrRes = await fetch(`${baseUrl}/api/payments/upi/create-qr`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({ orderId: order.id }),
    });
    expect(qrRes.status).toBe(201);
    const qrBody = (await qrRes.json()) as {
      payment: { id: number; gatewayQrId: string };
      qrDataUrl: string;
    };
    expect(qrBody.qrDataUrl.startsWith('data:image/png;base64,')).toBe(true);

    // Invalid webhook signature MUST be rejected
    const webhookPayload = JSON.stringify({
      event: 'qr_code.credited',
      payload: {
        qr_code: {
          entity: {
            id: qrBody.payment.gatewayQrId,
            notes: { order_number: order.orderNumber },
          },
        },
        payment: {
          entity: {
            id: 'pay_wh_001',
            amount: 18000,
            status: 'captured',
            vpa: 'rahul@okaxis',
          },
        },
      },
    });

    const badSigRes = await fetch(`${baseUrl}/api/payments/webhook/razorpay`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-razorpay-signature': 'deadbeef_invalid_sig',
      },
      body: webhookPayload,
    });
    expect(badSigRes.status).toBe(401);

    // Valid HMAC-SHA256 signature verifies payment
    const validSig = crypto
      .createHmac('sha256', 'whsec_test_12345')
      .update(webhookPayload, 'utf8')
      .digest('hex');

    const goodSigRes = await fetch(`${baseUrl}/api/payments/webhook/razorpay`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-razorpay-signature': validSig,
      },
      body: webhookPayload,
    });
    expect(goodSigRes.status).toBe(200);

    // Order is now paid, receipt auto-printed, and 200ml milk deducted
    const refreshedOrder = (await (
      await fetch(`${baseUrl}/api/orders/${order.id}`, {
        headers: { Authorization: `Bearer ${adminToken}` },
      })
    ).json()) as Order;
    expect(refreshedOrder.paymentStatus).toBe('paid');
    expect(refreshedOrder.status).toBe('completed');
    expect(refreshedOrder.receiptPrintedCount).toBe(1);

    const milkRow = db
      .prepare('SELECT current_stock FROM ingredients WHERE id = ?')
      .get(milk.id) as { current_stock: number };
    expect(milkRow.current_stock).toBe(800);

    // Replaying the same webhook is idempotent (no double deduction or double receipt print)
    const replayRes = await fetch(`${baseUrl}/api/payments/webhook/razorpay`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-razorpay-signature': validSig,
      },
      body: webhookPayload,
    });
    expect(replayRes.status).toBe(200);

    const milkAfterReplay = db
      .prepare('SELECT current_stock FROM ingredients WHERE id = ?')
      .get(milk.id) as { current_stock: number };
    expect(milkAfterReplay.current_stock).toBe(800);
  });

  it('verifies UPI payment via API polling fallback when webhook is delayed', async () => {
    const [cat] = listCategories(db);
    const tea = createProduct(db, {
      categoryId: cat.id,
      name: 'Iced Tea',
      sellingPricePaise: 9000,
    });

    const order = (await (
      await fetch(`${baseUrl}/api/orders`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify({
          orderType: 'takeaway',
          paymentMethod: 'upi',
          items: [{ productId: tea.id, quantity: 1 }],
        }),
      })
    ).json()) as Order;

    const qrBody = (await (
      await fetch(`${baseUrl}/api/payments/upi/create-qr`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify({ orderId: order.id }),
      })
    ).json()) as { payment: { id: number } };

    // Initially pending
    const pendingRes = (await (
      await fetch(`${baseUrl}/api/payments/${qrBody.payment.id}/status`, {
        headers: { Authorization: `Bearer ${adminToken}` },
      })
    ).json()) as { status: string };
    expect(pendingRes.status).toBe('pending');

    // Gateway confirms paid on next poll
    fakeGateway.nextPollStatus = {
      status: 'paid',
      gatewayPaymentId: 'pay_poll_999',
      upiVpaMasked: 'me***@ybl',
    };

    const paidRes = (await (
      await fetch(`${baseUrl}/api/payments/${qrBody.payment.id}/status`, {
        headers: { Authorization: `Bearer ${adminToken}` },
      })
    ).json()) as { status: string; source: string; order: Order };

    expect(paidRes.status).toBe('paid');
    expect(paidRes.source).toBe('api_poll');
    expect(paidRes.order.paymentStatus).toBe('paid');
    expect(paidRes.order.receiptPrintedCount).toBe(1);
  });
});
