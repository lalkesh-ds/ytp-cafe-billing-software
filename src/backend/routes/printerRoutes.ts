import { Router } from 'express';
import type { SqliteDatabase } from '../db/connection';
import { createAuthMiddleware } from '../middleware/authMiddleware';
import { logActivity } from '../repositories/activityLogRepo';
import {
  createPrinterDriver,
  getOrderPrintPreviews,
  printOrderKot,
  printOrderReceipt,
} from '../services/printerService';
import type { AuthenticatedRequest } from '../middleware/authMiddleware';

export function createPrinterRouter(db: SqliteDatabase): Router {
  const router = Router();
  const requireAuth = createAuthMiddleware(db);

  router.get('/printer/detect', requireAuth, async (_req, res) => {
    const driver = createPrinterDriver(db);
    const printers = await driver.detectPrinters();
    const status = await driver.getStatus();
    res.json({ printers, status });
  });

  router.get('/printer/status', requireAuth, async (_req, res) => {
    const driver = createPrinterDriver(db);
    const status = await driver.getStatus();
    res.json(status);
  });

  router.post(
    '/printer/test-print',
    requireAuth,
    async (req: AuthenticatedRequest, res) => {
      const driver = createPrinterDriver(db);
      const result = await driver.printTestPage();
      logActivity(db, {
        userId: req.authUser!.id,
        action: 'printer.test_print',
        entityType: 'printer',
        details: { success: result.success, error: result.error ?? null },
      });
      if (!result.success) {
        res.status(400).json(result);
        return;
      }
      res.json(result);
    }
  );

  router.get('/orders/:id/preview', requireAuth, (req, res) => {
    const id = Number.parseInt(String(req.params.id), 10);
    if (Number.isNaN(id)) {
      res.status(400).json({ error: 'Invalid order id' });
      return;
    }
    const preview = getOrderPrintPreviews(db, id);
    if (!preview) {
      res.status(404).json({ error: 'Order not found' });
      return;
    }
    res.json(preview);
  });

  router.post(
    '/orders/:id/print-kot',
    requireAuth,
    async (req: AuthenticatedRequest, res) => {
      const id = Number.parseInt(String(req.params.id), 10);
      if (Number.isNaN(id)) {
        res.status(400).json({ error: 'Invalid order id' });
        return;
      }
      const result = await printOrderKot(db, id);
      logActivity(db, {
        userId: req.authUser!.id,
        action: 'order.print_kot',
        entityType: 'order',
        entityId: String(id),
        details: { success: result.success, error: result.error ?? null },
      });
      if (!result.success) {
        res.status(400).json(result);
        return;
      }
      res.json(result);
    }
  );

  router.post(
    '/orders/:id/print-receipt',
    requireAuth,
    async (req: AuthenticatedRequest, res) => {
      const id = Number.parseInt(String(req.params.id), 10);
      if (Number.isNaN(id)) {
        res.status(400).json({ error: 'Invalid order id' });
        return;
      }
      const result = await printOrderReceipt(db, id);
      logActivity(db, {
        userId: req.authUser!.id,
        action: 'order.print_receipt',
        entityType: 'order',
        entityId: String(id),
        details: { success: result.success, error: result.error ?? null },
      });
      if (!result.success) {
        res.status(400).json(result);
        return;
      }
      res.json(result);
    }
  );

  return router;
}
