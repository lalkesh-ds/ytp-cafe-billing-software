import http from 'node:http';
import path from 'node:path';
import express, { type Express } from 'express';
import cors from 'cors';
import type { SqliteDatabase } from './db/connection';
import { getSettings, updateSettings } from './repositories/settingsRepo';
import {
  createUser,
  listUsers,
  setUserActiveStatus,
} from './repositories/userRepo';
import { getDashboardSummary } from './repositories/dashboardRepo';
import {
  listRecentActivityLogs,
  logActivity,
} from './repositories/activityLogRepo';
import {
  authenticateUserDetailed,
  revokeSessionToken,
} from './services/authService';
import {
  collectDatabaseDiagnostics,
  type DbResolutionSource,
} from './services/dbDiagnostics';
import {
  createAuthMiddleware,
  requireRole,
  type AuthenticatedRequest,
} from './middleware/authMiddleware';
import { createCatalogRouter } from './routes/catalogRoutes';
import { createOrderRouter } from './routes/orderRoutes';
import { createPrinterRouter } from './routes/printerRoutes';
import { createInventoryRouter } from './routes/inventoryRoutes';
import { createCustomerRouter } from './routes/customerRoutes';
import {
  createPaymentRouter,
  type PaymentRouterOptions,
} from './routes/paymentRoutes';
import { createReportBackupRouter } from './routes/reportBackupRoutes';
import {
  createUserSchema,
  loginSchema,
  updateSettingsSchema,
} from '../shared/validation';

export interface ApiAppOptions {
  uploadsDir?: string;
  backupDir?: string;
  dbPath?: string;
  dbResolutionSource?: DbResolutionSource;
  paymentOptions?: PaymentRouterOptions;
}

export function createApiApp(
  db: SqliteDatabase,
  options: ApiAppOptions = {}
): Express {
  const app = express();
  const uploadsDir =
    options.uploadsDir ?? path.resolve(process.cwd(), 'data', 'uploads');
  const backupDir =
    options.backupDir ?? path.resolve(process.cwd(), 'backups');

  app.use(cors({ origin: true }));
  app.use(
    express.json({
      limit: '4mb',
      verify: (req, _res, buf) => {
        (req as express.Request & { rawBody?: string }).rawBody =
          buf.toString('utf8');
      },
    })
  );
  app.use('/uploads', express.static(uploadsDir));

  const requireAuth = createAuthMiddleware(db);

  app.get('/api/health', (_req, res) => {
    const settings = getSettings(db);
    res.json({
      ok: true,
      service: 'ytp-cafe-pos-backend',
      cafeName: settings.cafeName,
      gstEnabled: settings.gstEnabled,
      timestamp: new Date().toISOString(),
    });
  });

  // Safe database diagnostic metadata (never exposes passwords, hashes, or secrets)
  app.get('/api/diagnostics/db', (_req, res) => {
    const resolvedPath = options.dbPath ?? db.name;
    const diagnostics = collectDatabaseDiagnostics(
      db,
      resolvedPath,
      options.dbResolutionSource ?? 'project_root_default'
    );
    res.json(diagnostics);
  });

  // Auth routes
  app.post('/api/auth/login', (req, res) => {
    const parsed = loginSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid input' });
      return;
    }

    const { session, failureReason } = authenticateUserDetailed(
      db,
      parsed.data.username,
      parsed.data.password
    );
    if (!session) {
      const diag = collectDatabaseDiagnostics(
        db,
        options.dbPath ?? db.name,
        options.dbResolutionSource ?? 'project_root_default'
      );
      console.warn(
        `[auth] Login failed: reason=${failureReason} dbPath="${diag.dbPath}" source=${diag.resolutionSource} userCount=${diag.userCount}`
      );
      res.status(401).json({ error: 'Invalid username or password' });
      return;
    }

    res.json(session);
  });

  app.post('/api/auth/logout', requireAuth, (req: AuthenticatedRequest, res) => {
    if (req.authToken) {
      revokeSessionToken(db, req.authToken);
    }
    res.json({ ok: true });
  });

  app.get('/api/auth/me', requireAuth, (req: AuthenticatedRequest, res) => {
    res.json({ user: req.authUser });
  });

  // Dashboard
  app.get('/api/dashboard/summary', requireAuth, (_req, res) => {
    const summary = getDashboardSummary(db);
    res.json(summary);
  });

  // Settings (read for authenticated users; update for admin only)
  app.get('/api/settings', requireAuth, (_req, res) => {
    res.json(getSettings(db));
  });

  app.patch(
    '/api/settings',
    requireAuth,
    requireRole('admin'),
    (req: AuthenticatedRequest, res) => {
      const parsed = updateSettingsSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid settings' });
        return;
      }

      const updated = updateSettings(db, parsed.data);
      logActivity(db, {
        userId: req.authUser!.id,
        action: 'settings.update',
        entityType: 'cafe_settings',
        entityId: '1',
        details: { updatedKeys: Object.keys(parsed.data) },
      });
      res.json(updated);
    }
  );

  // User Management (Admin only)
  app.get('/api/users', requireAuth, requireRole('admin'), (_req, res) => {
    res.json(listUsers(db));
  });

  app.post(
    '/api/users',
    requireAuth,
    requireRole('admin'),
    (req: AuthenticatedRequest, res) => {
      const parsed = createUserSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid user data' });
        return;
      }

      try {
        const user = createUser(db, parsed.data);
        logActivity(db, {
          userId: req.authUser!.id,
          action: 'user.create',
          entityType: 'user',
          entityId: String(user.id),
          details: { username: user.username, role: user.role },
        });
        res.status(201).json(user);
      } catch (err) {
        const message =
          err instanceof Error && err.message.includes('UNIQUE')
            ? 'Username already exists'
            : 'Failed to create user';
        res.status(409).json({ error: message });
      }
    }
  );

  app.patch(
    '/api/users/:id/status',
    requireAuth,
    requireRole('admin'),
    (req: AuthenticatedRequest, res) => {
      const targetId = Number.parseInt(String(req.params.id), 10);
      if (Number.isNaN(targetId)) {
        res.status(400).json({ error: 'Invalid user id' });
        return;
      }
      if (targetId === req.authUser!.id) {
        res.status(400).json({ error: 'You cannot deactivate your own account' });
        return;
      }
      const isActive = Boolean(req.body?.isActive);
      const updated = setUserActiveStatus(db, targetId, isActive);
      if (!updated) {
        res.status(404).json({ error: 'User not found' });
        return;
      }
      logActivity(db, {
        userId: req.authUser!.id,
        action: isActive ? 'user.activate' : 'user.deactivate',
        entityType: 'user',
        entityId: String(targetId),
      });
      res.json(updated);
    }
  );

  // Activity Logs (Admin only)
  app.get(
    '/api/activity-logs',
    requireAuth,
    requireRole('admin'),
    (_req, res) => {
      res.json(listRecentActivityLogs(db, 100));
    }
  );

  // Catalog, Order, Printer, Inventory, Customer, Payment & Report/Backup routes
  app.use('/api', createCatalogRouter(db, uploadsDir));
  app.use('/api', createOrderRouter(db));
  app.use('/api', createPrinterRouter(db));
  app.use('/api', createInventoryRouter(db));
  app.use('/api', createCustomerRouter(db));
  app.use('/api', createPaymentRouter(db, options.paymentOptions));
  app.use('/api', createReportBackupRouter(db, backupDir));

  return app;
}

export function startApiServer(
  db: SqliteDatabase,
  port: number,
  options: ApiAppOptions = {}
): Promise<{ server: http.Server; port: number }> {
  const app = createApiApp(db, options);
  return new Promise((resolve, reject) => {
    const server = app.listen(port, '127.0.0.1', () => {
      const address = server.address();
      const resolvedPort =
        typeof address === 'object' && address ? address.port : port;
      resolve({ server, port: resolvedPort });
    });
    server.on('error', reject);
  });
}
