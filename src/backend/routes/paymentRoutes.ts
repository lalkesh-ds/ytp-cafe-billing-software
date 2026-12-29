import crypto from 'node:crypto';
import { Router, type Request } from 'express';
import QRCode from 'qrcode';
import type { SqliteDatabase } from '../db/connection';
import type { PaymentGatewayProvider } from '../../shared/types';
import {
  getOrderById,
  markOrderPaymentVerified,
} from '../repositories/orderRepo';
import { getSettings } from '../repositories/settingsRepo';
import { logActivity } from '../repositories/activityLogRepo';
import {
  createAuthMiddleware,
  type AuthenticatedRequest,
} from '../middleware/authMiddleware';
import { printOrderReceipt } from '../services/printerService';
import { resolveActiveGateway } from '../payments/gatewayFactory';
import type { IPaymentGateway } from '../payments/paymentGatewayInterface';

interface RawBodyRequest extends Request {
  rawBody?: string;
}

interface PaymentRow {
  id: number;
  order_id: number;
  method: string;
  provider: string;
  amount_paise: number;
  status: string;
  idempotency_key: string;
  gateway_qr_id: string | null;
  gateway_payment_id: string | null;
  gateway_order_id: string | null;
  qr_payload: string | null;
  upi_vpa_masked: string | null;
  verification_source: string | null;
  verified_at: string | null;
  created_at: string;
  updated_at: string;
}

function mapPaymentRow(row: PaymentRow) {
  return {
    id: row.id,
    orderId: row.order_id,
    method: row.method,
    provider: row.provider,
    amountPaise: row.amount_paise,
    status: row.status,
    idempotencyKey: row.idempotency_key,
    gatewayQrId: row.gateway_qr_id,
    gatewayPaymentId: row.gateway_payment_id,
    gatewayOrderId: row.gateway_order_id,
    qrPayload: row.qr_payload,
    upiVpaMasked: row.upi_vpa_masked,
    verificationSource: row.verification_source,
    verifiedAt: row.verified_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export interface PaymentRouterOptions {
  gatewayOverride?: IPaymentGateway | null;
}

export function createPaymentRouter(
  db: SqliteDatabase,
  options: PaymentRouterOptions = {}
): Router {
  const router = Router();
  const requireAuth = createAuthMiddleware(db);

  const getGateway = (providerOverride?: PaymentGatewayProvider) => {
    if (options.gatewayOverride !== undefined) {
      return options.gatewayOverride;
    }
    return resolveActiveGateway(db, providerOverride);
  };

  // Non-secret payment gateway readiness status for UI
  router.get('/payments/config', requireAuth, (_req, res) => {
    const settings = getSettings(db);
    const gateway = getGateway();
    res.json({
      provider: gateway?.provider ?? settings.paymentGatewayProvider,
      configured: gateway?.isConfigured() ?? false,
      cloudRelayEnabled: settings.cloudRelayEnabled,
      cloudRelayConfigured: Boolean(
        settings.cloudRelayUrl || process.env.CLOUD_RELAY_URL
      ),
    });
  });

  // Payment history for a specific order
  router.get('/payments/order/:orderId', requireAuth, (req, res) => {
    const orderId = Number.parseInt(String(req.params.orderId), 10);
    if (Number.isNaN(orderId)) {
      res.status(400).json({ error: 'Invalid order id' });
      return;
    }
    const rows = db
      .prepare('SELECT * FROM payments WHERE order_id = ? ORDER BY id DESC')
      .all(orderId) as PaymentRow[];
    res.json(rows.map(mapPaymentRow));
  });

  // Generate dynamic UPI QR via authenticated payment gateway API
  router.post(
    '/payments/upi/create-qr',
    requireAuth,
    async (req: AuthenticatedRequest, res) => {
      const orderId = Number.parseInt(String(req.body?.orderId), 10);
      if (Number.isNaN(orderId)) {
        res.status(400).json({ error: 'Invalid orderId' });
        return;
      }

      const order = getOrderById(db, orderId);
      if (!order) {
        res.status(404).json({ error: 'Order not found' });
        return;
      }
      if (order.paymentMethod !== 'upi') {
        res.status(400).json({ error: 'Order payment method is not UPI' });
        return;
      }
      if (order.paymentStatus === 'paid') {
        res.status(409).json({ error: 'Order is already paid' });
        return;
      }
      if (order.status === 'cancelled' || order.status === 'refunded') {
        res.status(400).json({ error: `Cannot create QR for ${order.status} order` });
        return;
      }

      const gateway = getGateway();
      if (!gateway || !gateway.isConfigured()) {
        res.status(503).json({
          error:
            'UPI payment gateway is not configured yet. Set PAYMENT_GATEWAY_PROVIDER, PAYMENT_GATEWAY_KEY_ID, and PAYMENT_GATEWAY_KEY_SECRET in .env after merchant KYC approval.',
        });
        return;
      }

      // Reuse an existing pending QR record for this order to prevent duplicates
      const existingPending = db
        .prepare(
          "SELECT * FROM payments WHERE order_id = ? AND method = 'upi' AND status = 'pending' AND qr_payload IS NOT NULL ORDER BY id DESC LIMIT 1"
        )
        .get(orderId) as PaymentRow | undefined;

      if (existingPending && existingPending.qr_payload) {
        const qrDataUrl = await QRCode.toDataURL(existingPending.qr_payload, {
          width: 280,
          margin: 2,
        });
        res.json({
          payment: mapPaymentRow(existingPending),
          qrDataUrl,
          reused: true,
        });
        return;
      }

      try {
        const settings = getSettings(db);
        const qr = await gateway.createDynamicQr({
          orderId: order.id,
          orderNumber: order.orderNumber,
          amountPaise: order.grandTotalPaise,
          customerName: order.customerNameSnapshot,
          customerMobile: order.customerMobileSnapshot,
          description: `${settings.cafeName} ${order.orderNumber}`,
          expiresInSeconds: 600,
        });

        const idempotencyKey = `upi-${gateway.provider}-${order.orderNumber}-${crypto.randomUUID()}`;
        const insert = db
          .prepare(
            `INSERT INTO payments (
              order_id, method, provider, amount_paise, status,
              idempotency_key, gateway_qr_id, gateway_order_id, qr_payload
            ) VALUES (?, 'upi', ?, ?, 'pending', ?, ?, ?, ?)`
          )
          .run(
            order.id,
            gateway.provider,
            order.grandTotalPaise,
            idempotencyKey,
            qr.gatewayQrId,
            qr.gatewayOrderId ?? null,
            qr.qrPayload
          );

        const row = db
          .prepare('SELECT * FROM payments WHERE id = ?')
          .get(Number(insert.lastInsertRowid)) as PaymentRow;

        const qrDataUrl = await QRCode.toDataURL(qr.qrPayload, {
          width: 280,
          margin: 2,
        });

        logActivity(db, {
          userId: req.authUser!.id,
          action: 'payment.upi_qr_created',
          entityType: 'order',
          entityId: String(order.id),
          details: {
            provider: gateway.provider,
            gatewayQrId: qr.gatewayQrId,
            amountPaise: order.grandTotalPaise,
          },
        });

        res.status(201).json({
          payment: mapPaymentRow(row),
          qrDataUrl,
          expiresAt: qr.expiresAt,
          reused: false,
        });
      } catch (err) {
        res.status(502).json({
          error:
            err instanceof Error
              ? err.message
              : 'Failed to create dynamic UPI QR code',
        });
      }
    }
  );

  // Poll verified payment status (checks local DB first for webhook confirmation, then gateway API)
  router.get(
    '/payments/:paymentId/status',
    requireAuth,
    async (req: AuthenticatedRequest, res) => {
      const paymentId = Number.parseInt(String(req.params.paymentId), 10);
      if (Number.isNaN(paymentId)) {
        res.status(400).json({ error: 'Invalid paymentId' });
        return;
      }

      const payment = db
        .prepare('SELECT * FROM payments WHERE id = ?')
        .get(paymentId) as PaymentRow | undefined;

      if (!payment) {
        res.status(404).json({ error: 'Payment record not found' });
        return;
      }

      if (payment.status === 'verified') {
        const order = getOrderById(db, payment.order_id);
        res.json({
          payment: mapPaymentRow(payment),
          order,
          status: 'paid',
          source: payment.verification_source,
        });
        return;
      }

      const gateway = getGateway(payment.provider as PaymentGatewayProvider);
      if (!gateway || !gateway.isConfigured()) {
        res.json({
          payment: mapPaymentRow(payment),
          status: payment.status === 'failed' ? 'failed' : 'pending',
          warning: 'Payment gateway credentials not configured',
        });
        return;
      }

      try {
        const result = await gateway.fetchPaymentStatus({
          gatewayQrId: payment.gateway_qr_id,
          gatewayOrderId: payment.gateway_order_id,
        });

        if (result.status === 'paid' && result.gatewayPaymentId) {
          const updatedOrder = markOrderPaymentVerified(db, {
            orderId: payment.order_id,
            userId: req.authUser!.id,
            provider: gateway.provider,
            verificationSource: 'api_poll',
            idempotencyKey: payment.idempotency_key,
            gatewayQrId: payment.gateway_qr_id,
            gatewayOrderId: payment.gateway_order_id,
            gatewayPaymentId: result.gatewayPaymentId,
            rawVerifiedPayload: result.raw ? JSON.stringify(result.raw) : null,
          });

          if (result.upiVpaMasked) {
            db.prepare(
              'UPDATE payments SET upi_vpa_masked = ? WHERE id = ?'
            ).run(result.upiVpaMasked, payment.id);
          }

          const settings = getSettings(db);
          let receiptPrinted = false;
          if (settings.printerPrintReceiptAuto && updatedOrder.receiptPrintedCount === 0) {
            const printRes = await printOrderReceipt(db, updatedOrder.id);
            receiptPrinted = printRes.success;
          }

          const refreshedPayment = db
            .prepare('SELECT * FROM payments WHERE id = ?')
            .get(payment.id) as PaymentRow;

          logActivity(db, {
            userId: req.authUser!.id,
            action: 'payment.upi_verified_poll',
            entityType: 'order',
            entityId: String(updatedOrder.id),
            details: {
              provider: gateway.provider,
              gatewayPaymentId: result.gatewayPaymentId,
              receiptPrinted,
            },
          });

          res.json({
            payment: mapPaymentRow(refreshedPayment),
            order: getOrderById(db, updatedOrder.id),
            status: 'paid',
            source: 'api_poll',
            receiptPrinted,
          });
          return;
        }

        if (result.status === 'failed') {
          db.prepare(
            "UPDATE payments SET status = 'failed', updated_at = datetime('now') WHERE id = ?"
          ).run(payment.id);
        }

        const latestPayment = db
          .prepare('SELECT * FROM payments WHERE id = ?')
          .get(payment.id) as PaymentRow;

        res.json({
          payment: mapPaymentRow(latestPayment),
          status: result.status,
        });
      } catch (err) {
        res.status(502).json({
          status: 'pending',
          error:
            err instanceof Error
              ? err.message
              : 'Unable to verify payment status right now',
        });
      }
    }
  );

  // Authenticated webhook receiver (HMAC-SHA256 verified against raw request body)
  router.post(
    '/payments/webhook/:provider',
    async (req: RawBodyRequest, res) => {
      const provider = String(req.params.provider) as PaymentGatewayProvider;
      if (provider !== 'razorpay' && provider !== 'cashfree') {
        res.status(400).json({ error: 'Unsupported payment webhook provider' });
        return;
      }

      const gateway = getGateway(provider);
      if (!gateway) {
        res.status(503).json({ error: `Provider ${provider} is not configured` });
        return;
      }

      const rawBody = req.rawBody ?? JSON.stringify(req.body ?? {});
      const headers: Record<string, string | undefined> = {};
      for (const [k, v] of Object.entries(req.headers)) {
        headers[k.toLowerCase()] = Array.isArray(v) ? v[0] : v;
      }

      const verified = gateway.verifyWebhookSignature({ rawBody, headers });
      if (!verified.valid) {
        logActivity(db, {
          action: 'payment.webhook_rejected',
          entityType: 'payment_webhook',
          details: { provider, reason: verified.error ?? 'invalid_signature' },
        });
        res.status(401).json({ error: verified.error ?? 'Invalid signature' });
        return;
      }

      if (verified.status === 'ignored') {
        res.json({ ok: true, ignored: true, eventType: verified.eventType });
        return;
      }

      // Locate matching payment/order record
      let paymentRow: PaymentRow | undefined;
      if (verified.gatewayQrId) {
        paymentRow = db
          .prepare('SELECT * FROM payments WHERE gateway_qr_id = ? LIMIT 1')
          .get(verified.gatewayQrId) as PaymentRow | undefined;
      }
      if (!paymentRow && verified.gatewayOrderId) {
        paymentRow = db
          .prepare('SELECT * FROM payments WHERE gateway_order_id = ? LIMIT 1')
          .get(verified.gatewayOrderId) as PaymentRow | undefined;
      }

      let targetOrderId = paymentRow?.order_id;
      if (!targetOrderId && verified.orderNumber) {
        const orderRow = db
          .prepare('SELECT id FROM orders WHERE order_number = ? LIMIT 1')
          .get(verified.orderNumber) as { id: number } | undefined;
        targetOrderId = orderRow?.id;
      }

      if (!targetOrderId) {
        res.status(404).json({ error: 'Matching order not found for webhook' });
        return;
      }

      const order = getOrderById(db, targetOrderId);
      if (!order) {
        res.status(404).json({ error: 'Order not found' });
        return;
      }

      // Verify exact amount when provided by the gateway
      if (
        verified.amountPaise !== null &&
        verified.amountPaise !== undefined &&
        verified.amountPaise !== order.grandTotalPaise
      ) {
        logActivity(db, {
          action: 'payment.webhook_amount_mismatch',
          entityType: 'order',
          entityId: String(order.id),
          details: {
            expectedPaise: order.grandTotalPaise,
            receivedPaise: verified.amountPaise,
          },
        });
        res.status(400).json({ error: 'Payment amount mismatch' });
        return;
      }

      if (verified.status === 'failed') {
        if (paymentRow && paymentRow.status !== 'verified') {
          db.prepare(
            "UPDATE payments SET status = 'failed', updated_at = datetime('now') WHERE id = ?"
          ).run(paymentRow.id);
        }
        res.json({ ok: true, status: 'failed', orderId: order.id });
        return;
      }

      try {
        const idempotencyKey =
          paymentRow?.idempotency_key ??
          `wh-${provider}-${verified.gatewayPaymentId ?? order.orderNumber}`;

        const updatedOrder = markOrderPaymentVerified(db, {
          orderId: order.id,
          userId: order.createdByUserId,
          provider,
          verificationSource: 'webhook',
          idempotencyKey,
          gatewayQrId: verified.gatewayQrId ?? paymentRow?.gateway_qr_id ?? null,
          gatewayOrderId:
            verified.gatewayOrderId ?? paymentRow?.gateway_order_id ?? null,
          gatewayPaymentId: verified.gatewayPaymentId ?? null,
          rawVerifiedPayload: verified.rawPayload ?? null,
        });

        if (verified.upiVpaMasked) {
          db.prepare(
            'UPDATE payments SET upi_vpa_masked = ? WHERE order_id = ? AND status = \'verified\''
          ).run(verified.upiVpaMasked, order.id);
        }

        const settings = getSettings(db);
        if (settings.printerPrintReceiptAuto && updatedOrder.receiptPrintedCount === 0) {
          await printOrderReceipt(db, updatedOrder.id);
        }

        logActivity(db, {
          action: 'payment.upi_verified_webhook',
          entityType: 'order',
          entityId: String(order.id),
          details: {
            provider,
            gatewayPaymentId: verified.gatewayPaymentId ?? null,
            orderNumber: order.orderNumber,
          },
        });

        res.json({ ok: true, status: 'paid', orderId: order.id });
      } catch (err) {
        res.status(409).json({
          error:
            err instanceof Error ? err.message : 'Failed to process verified webhook',
        });
      }
    }
  );

  return router;
}
