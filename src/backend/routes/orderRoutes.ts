import { Router } from 'express';
import { z } from 'zod';
import type { SqliteDatabase } from '../db/connection';
import type { OrderStatus } from '../../shared/types';
import {
  addItemsToOrder,
  cancelOrRefundOrder,
  createOrder,
  deleteOrder,
  getOrderById,
  listOrders,
} from '../repositories/orderRepo';
import { getSettings } from '../repositories/settingsRepo';
import { logActivity } from '../repositories/activityLogRepo';
import {
  printOrderKot,
  printOrderReceipt,
} from '../services/printerService';
import {
  createAuthMiddleware,
  requireRole,
  type AuthenticatedRequest,
} from '../middleware/authMiddleware';
import { createOrderSchema } from '../../shared/validation';

export function createOrderRouter(db: SqliteDatabase): Router {
  const router = Router();
  const requireAuth = createAuthMiddleware(db);

  // Orders
  router.get('/orders', requireAuth, (req, res) => {
    const statusRaw = req.query.status ? String(req.query.status) : undefined;
    const allowedStatuses: OrderStatus[] = [
      'pending_payment',
      'completed',
      'cancelled',
      'refunded',
    ];
    const status =
      statusRaw && allowedStatuses.includes(statusRaw as OrderStatus)
        ? (statusRaw as OrderStatus)
        : undefined;
    const search = req.query.search ? String(req.query.search) : undefined;
    const limit = req.query.limit
      ? Number.parseInt(String(req.query.limit), 10)
      : 50;

    res.json(listOrders(db, { status, search, limit }));
  });

  router.get('/orders/:id', requireAuth, (req, res) => {
    const id = Number.parseInt(String(req.params.id), 10);
    if (Number.isNaN(id)) {
      res.status(400).json({ error: 'Invalid order id' });
      return;
    }
    const order = getOrderById(db, id);
    if (!order) {
      res.status(404).json({ error: 'Order not found' });
      return;
    }
    res.json(order);
  });

  router.post('/orders', requireAuth, async (req: AuthenticatedRequest, res) => {
    const parsed = createOrderSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid order payload' });
      return;
    }

    try {
      const order = createOrder(db, {
        ...parsed.data,
        createdByUserId: req.authUser!.id,
        // Cash & Card counter settlements complete immediately; UPI remains pending until verified
        markCashOrCardPaid: parsed.data.paymentMethod !== 'upi',
      });

      logActivity(db, {
        userId: req.authUser!.id,
        action: 'order.create',
        entityType: 'order',
        entityId: String(order.id),
        details: {
          orderNumber: order.orderNumber,
          paymentMethod: order.paymentMethod,
          paymentStatus: order.paymentStatus,
          grandTotalPaise: order.grandTotalPaise,
        },
      });

      const settings = getSettings(db);
      const canAutoPrint =
        settings.printerInterface === 'mock' ||
        (settings.printerInterface === 'windows_spooler' && Boolean(settings.printerName)) ||
        (settings.printerInterface === 'tcp_escpos' && Boolean(settings.printerIp));

      let kotPrint: { success: boolean; error?: string } | null = null;
      let receiptPrint: { success: boolean; error?: string } | null = null;

      if (canAutoPrint && settings.printerPrintKotAuto) {
        kotPrint = await printOrderKot(db, order.id);
      }
      if (
        canAutoPrint &&
        settings.printerPrintReceiptAuto &&
        order.paymentStatus === 'paid'
      ) {
        receiptPrint = await printOrderReceipt(db, order.id);
      }

      const refreshed = getOrderById(db, order.id) ?? order;
      res.status(201).json({
        ...refreshed,
        printResults: { kot: kotPrint, receipt: receiptPrint },
      });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Failed to create order',
      });
    }
  });

  router.post(
    '/orders/:id/cancel',
    requireAuth,
    (req: AuthenticatedRequest, res) => {
      const id = Number.parseInt(String(req.params.id), 10);
      if (Number.isNaN(id)) {
        res.status(400).json({ error: 'Invalid order id' });
        return;
      }

      try {
        const updated = cancelOrRefundOrder(db, {
          orderId: id,
          targetStatus: 'cancelled',
          userId: req.authUser!.id,
          reason:
            typeof req.body?.reason === 'string' ? req.body.reason : undefined,
        });
        res.json(updated);
      } catch (err) {
        res.status(400).json({
          error: err instanceof Error ? err.message : 'Failed to cancel order',
        });
      }
    }
  );

  router.post(
    '/orders/:id/refund',
    requireAuth,
    requireRole('admin'),
    (req: AuthenticatedRequest, res) => {
      const id = Number.parseInt(String(req.params.id), 10);
      if (Number.isNaN(id)) {
        res.status(400).json({ error: 'Invalid order id' });
        return;
      }

      try {
        const updated = cancelOrRefundOrder(db, {
          orderId: id,
          targetStatus: 'refunded',
          userId: req.authUser!.id,
          reason:
            typeof req.body?.reason === 'string' ? req.body.reason : undefined,
        });
        res.json(updated);
      } catch (err) {
        res.status(400).json({
          error: err instanceof Error ? err.message : 'Failed to refund order',
        });
      }
    }
  );

  router.post(
    '/orders/:id/items',
    requireAuth,
    (req: AuthenticatedRequest, res) => {
      const id = Number.parseInt(String(req.params.id), 10);
      if (Number.isNaN(id)) {
        res.status(400).json({ error: 'Invalid order id' });
        return;
      }

      const schema = z.object({
        items: z
          .array(
            z.object({
              productId: z.number().int().positive(),
              quantity: z.number().int().positive().max(500),
              notes: z.string().trim().max(200).nullable().optional(),
            })
          )
          .min(1),
      });
      const parsed = schema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({
          error: parsed.error.issues[0]?.message ?? 'Invalid items payload',
        });
        return;
      }

      try {
        const updated = addItemsToOrder(db, {
          orderId: id,
          items: parsed.data.items,
          userId: req.authUser!.id,
        });
        res.json(updated);
      } catch (err) {
        res.status(400).json({
          error: err instanceof Error ? err.message : 'Failed to add items to order',
        });
      }
    }
  );

  router.delete(
    '/orders/:id',
    requireAuth,
    requireRole('admin'),
    (req: AuthenticatedRequest, res) => {
      const id = Number.parseInt(String(req.params.id), 10);
      if (Number.isNaN(id)) {
        res.status(400).json({ error: 'Invalid order id' });
        return;
      }

      const result = deleteOrder(db, id, req.authUser!.id);
      if (!result.deleted) {
        res.status(404).json({ error: 'Order not found' });
        return;
      }

      res.json({ ok: true, orderNumber: result.orderNumber });
    }
  );

  router.post(
    '/orders/:id/whatsapp-shared',
    requireAuth,
    (req: AuthenticatedRequest, res) => {
      const id = Number.parseInt(String(req.params.id), 10);
      if (Number.isNaN(id)) {
        res.status(400).json({ error: 'Invalid order id' });
        return;
      }

      const order = getOrderById(db, id);
      if (!order) {
        res.status(404).json({ error: 'Order not found' });
        return;
      }

      db.prepare(
        "UPDATE orders SET whatsapp_shared_at = datetime('now'), updated_at = datetime('now') WHERE id = ?"
      ).run(id);

      logActivity(db, {
        userId: req.authUser!.id,
        action: 'order.whatsapp_click_to_chat',
        entityType: 'order',
        entityId: String(id),
        details: { orderNumber: order.orderNumber },
      });

      res.json(getOrderById(db, id));
    }
  );

  return router;
}
