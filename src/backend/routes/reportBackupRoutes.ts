import path from 'node:path';
import { Router } from 'express';
import { z } from 'zod';
import type { SqliteDatabase } from '../db/connection';
import {
  createExpense,
  deleteExpense,
  getSalesReportSummary,
} from '../repositories/reportRepo';
import { getSettings } from '../repositories/settingsRepo';
import {
  createDatabaseBackup,
  listBackupLogs,
  restoreDatabaseFromBackup,
  verifyBackupFile,
} from '../repositories/backupRepo';
import { logActivity } from '../repositories/activityLogRepo';
import {
  buildReportExcelBuffer,
  buildReportPdfBuffer,
} from '../services/exportService';
import {
  createAuthMiddleware,
  requireRole,
  type AuthenticatedRequest,
} from '../middleware/authMiddleware';
import { expenseSchema } from '../../shared/validation';

function todayIsoDate(): string {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function resolveDateRange(query: Record<string, unknown>): {
  fromDate: string;
  toDate: string;
} {
  const dateRegex = /^\d{4}-\d{2}-\d{2}$/;
  const from = typeof query.from === 'string' ? query.from : '';
  const to = typeof query.to === 'string' ? query.to : '';
  if (dateRegex.test(from) && dateRegex.test(to)) {
    return { fromDate: from, toDate: to };
  }
  const today = todayIsoDate();
  return { fromDate: today, toDate: today };
}

export function createReportBackupRouter(
  db: SqliteDatabase,
  defaultBackupDir: string
): Router {
  const router = Router();
  const requireAuth = createAuthMiddleware(db);

  // Sales / Profit / GST / Payment Reports
  router.get('/reports/summary', requireAuth, (req, res) => {
    const { fromDate, toDate } = resolveDateRange(
      req.query as Record<string, unknown>
    );
    res.json(getSalesReportSummary(db, fromDate, toDate));
  });

  router.get('/reports/export/excel', requireAuth, async (req, res) => {
    const { fromDate, toDate } = resolveDateRange(
      req.query as Record<string, unknown>
    );
    const report = getSalesReportSummary(db, fromDate, toDate);
    const settings = getSettings(db);
    const buffer = await buildReportExcelBuffer(report, settings);

    res.setHeader(
      'Content-Type',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    );
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="ytp-cafe-report-${fromDate}-to-${toDate}.xlsx"`
    );
    res.send(buffer);
  });

  router.get('/reports/export/pdf', requireAuth, async (req, res) => {
    const { fromDate, toDate } = resolveDateRange(
      req.query as Record<string, unknown>
    );
    const report = getSalesReportSummary(db, fromDate, toDate);
    const settings = getSettings(db);
    const buffer = await buildReportPdfBuffer(report, settings);

    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="ytp-cafe-report-${fromDate}-to-${toDate}.pdf"`
    );
    res.send(buffer);
  });

  // Expenses
  router.post('/expenses', requireAuth, (req: AuthenticatedRequest, res) => {
    const parsed = expenseSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid expense' });
      return;
    }

    const created = createExpense(db, {
      ...parsed.data,
      createdByUserId: req.authUser!.id,
    });
    logActivity(db, {
      userId: req.authUser!.id,
      action: 'expense.create',
      entityType: 'expense',
      entityId: String(created.id),
      details: { title: created.title, amountPaise: created.amountPaise },
    });
    res.status(201).json(created);
  });

  router.delete(
    '/expenses/:id',
    requireAuth,
    requireRole('admin'),
    (req: AuthenticatedRequest, res) => {
      const id = Number.parseInt(String(req.params.id), 10);
      if (Number.isNaN(id)) {
        res.status(400).json({ error: 'Invalid expense id' });
        return;
      }
      if (!deleteExpense(db, id)) {
        res.status(404).json({ error: 'Expense not found' });
        return;
      }
      logActivity(db, {
        userId: req.authUser!.id,
        action: 'expense.delete',
        entityType: 'expense',
        entityId: String(id),
      });
      res.json({ ok: true });
    }
  );

  // Backups & Restore (Admin only)
  router.get('/backups', requireAuth, requireRole('admin'), (_req, res) => {
    res.json({
      defaultBackupDir,
      logs: listBackupLogs(db, 50),
    });
  });

  router.post(
    '/backups/create',
    requireAuth,
    requireRole('admin'),
    async (req: AuthenticatedRequest, res) => {
      const schema = z.object({
        backupType: z.enum(['manual_local', 'manual_usb']).default('manual_local'),
        targetDir: z.string().trim().min(1).max(500).optional(),
      });
      const parsed = schema.safeParse(req.body ?? {});
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid backup request' });
        return;
      }

      const settings = getSettings(db);
      const targetDir = parsed.data.targetDir
        ? path.resolve(parsed.data.targetDir)
        : settings.backupDirPath || defaultBackupDir;

      try {
        const log = await createDatabaseBackup(db, {
          targetDir,
          backupType: parsed.data.backupType,
          userId: req.authUser!.id,
          retentionDays: settings.backupRetentionDays,
        });
        logActivity(db, {
          userId: req.authUser!.id,
          action: 'backup.create',
          entityType: 'backup',
          entityId: String(log.id),
          details: { backupType: log.backupType, filePath: log.filePath },
        });
        res.status(201).json(log);
      } catch (err) {
        res.status(500).json({
          error:
            err instanceof Error
              ? err.message
              : 'Failed to create database backup (check target folder permissions)',
        });
      }
    }
  );

  router.post(
    '/backups/verify',
    requireAuth,
    requireRole('admin'),
    (req, res) => {
      const filePath = String(req.body?.filePath ?? '').trim();
      if (!filePath) {
        res.status(400).json({ error: 'filePath is required' });
        return;
      }
      res.json(verifyBackupFile(filePath));
    }
  );

  router.post(
    '/backups/restore',
    requireAuth,
    requireRole('admin'),
    async (req: AuthenticatedRequest, res) => {
      const filePath = String(req.body?.filePath ?? '').trim();
      if (!filePath) {
        res.status(400).json({ error: 'filePath is required' });
        return;
      }

      const verification = verifyBackupFile(filePath);
      if (!verification.valid) {
        res.status(400).json({ error: verification.error ?? 'Invalid backup file' });
        return;
      }

      try {
        // Always take a safety pre-restore snapshot before modifying live data
        const safetyBackup = await createDatabaseBackup(db, {
          targetDir: defaultBackupDir,
          backupType: 'pre_restore',
          userId: req.authUser!.id,
        });

        const result = restoreDatabaseFromBackup(db, filePath);
        logActivity(db, {
          userId: req.authUser!.id,
          action: 'backup.restore',
          entityType: 'backup',
          details: {
            sourceFile: filePath,
            safetyBackupPath: safetyBackup.filePath,
            restoredTables: result.restoredTables,
          },
        });

        res.json({
          ok: true,
          restoredTables: result.restoredTables,
          safetyBackupPath: safetyBackup.filePath,
        });
      } catch (err) {
        res.status(500).json({
          error: err instanceof Error ? err.message : 'Restore failed',
        });
      }
    }
  );

  return router;
}
