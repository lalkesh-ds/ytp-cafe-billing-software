import { Router } from 'express';
import type { SqliteDatabase } from '../db/connection';
import {
  findCustomerByMobile,
  searchCustomers,
  upsertCustomerByMobile,
} from '../repositories/customerRepo';
import { logActivity } from '../repositories/activityLogRepo';
import {
  createAuthMiddleware,
  type AuthenticatedRequest,
} from '../middleware/authMiddleware';
import { customerSchema } from '../../shared/validation';

export function createCustomerRouter(db: SqliteDatabase): Router {
  const router = Router();
  const requireAuth = createAuthMiddleware(db);

  router.get('/customers', requireAuth, (req, res) => {
    const q = String(req.query.q ?? '');
    res.json(searchCustomers(db, q));
  });

  router.get('/customers/by-mobile/:mobile', requireAuth, (req, res) => {
    const mobile = String(req.params.mobile ?? '').trim();
    const customer = findCustomerByMobile(db, mobile);
    if (!customer) {
      res.status(404).json({ error: 'Customer not found' });
      return;
    }
    res.json(customer);
  });

  router.get('/customers/:id', requireAuth, (req, res) => {
    const id = Number.parseInt(String(req.params.id), 10);
    if (Number.isNaN(id)) {
      res.status(400).json({ error: 'Invalid customer id' });
      return;
    }

    const row = db
      .prepare('SELECT * FROM customers WHERE id = ?')
      .get(id) as
      | {
          id: number;
          name: string;
          mobile: string | null;
          email: string | null;
          preferences: string | null;
          whatsapp_consent: number;
          total_orders: number;
          total_spent_paise: number;
          last_visit_at: string | null;
          created_at: string;
          updated_at: string;
        }
      | undefined;

    if (!row) {
      res.status(404).json({ error: 'Customer not found' });
      return;
    }

    const orders = db
      .prepare(
        `SELECT id, order_number, order_type, payment_method, payment_status,
                status, grand_total_paise, created_at
         FROM orders
         WHERE customer_id = ?
         ORDER BY id DESC
         LIMIT 50`
      )
      .all(id) as Array<{
      id: number;
      order_number: string;
      order_type: string;
      payment_method: string;
      payment_status: string;
      status: string;
      grand_total_paise: number;
      created_at: string;
    }>;

    res.json({
      customer: {
        id: row.id,
        name: row.name,
        mobile: row.mobile,
        email: row.email,
        preferences: row.preferences,
        whatsappConsent: row.whatsapp_consent === 1,
        totalOrders: row.total_orders,
        totalSpentPaise: row.total_spent_paise,
        lastVisitAt: row.last_visit_at,
        createdAt: row.created_at,
        updatedAt: row.updated_at,
      },
      orders: orders.map((o) => ({
        id: o.id,
        orderNumber: o.order_number,
        orderType: o.order_type,
        paymentMethod: o.payment_method,
        paymentStatus: o.payment_status,
        status: o.status,
        grandTotalPaise: o.grand_total_paise,
        createdAt: o.created_at,
      })),
    });
  });

  router.post('/customers', requireAuth, (req: AuthenticatedRequest, res) => {
    const parsed = customerSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid customer data' });
      return;
    }

    const customer = upsertCustomerByMobile(db, parsed.data);
    logActivity(db, {
      userId: req.authUser!.id,
      action: 'customer.upsert',
      entityType: 'customer',
      entityId: String(customer.id),
      details: { name: customer.name },
    });
    res.status(201).json(customer);
  });

  router.patch(
    '/customers/:id',
    requireAuth,
    (req: AuthenticatedRequest, res) => {
      const id = Number.parseInt(String(req.params.id), 10);
      if (Number.isNaN(id)) {
        res.status(400).json({ error: 'Invalid customer id' });
        return;
      }

      const parsed = customerSchema.partial().safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid customer update' });
        return;
      }

      const existing = db
        .prepare('SELECT * FROM customers WHERE id = ?')
        .get(id) as
        | {
            id: number;
            name: string;
            mobile: string | null;
            email: string | null;
            preferences: string | null;
            whatsapp_consent: number;
          }
        | undefined;
      if (!existing) {
        res.status(404).json({ error: 'Customer not found' });
        return;
      }

      try {
        db.prepare(
          `UPDATE customers
           SET name = ?, mobile = ?, email = ?, preferences = ?, whatsapp_consent = ?,
               updated_at = datetime('now')
           WHERE id = ?`
        ).run(
          parsed.data.name ?? existing.name,
          parsed.data.mobile !== undefined ? parsed.data.mobile : existing.mobile,
          parsed.data.email !== undefined ? parsed.data.email : existing.email,
          parsed.data.preferences !== undefined
            ? parsed.data.preferences
            : existing.preferences,
          parsed.data.whatsappConsent !== undefined
            ? parsed.data.whatsappConsent
              ? 1
              : 0
            : existing.whatsapp_consent,
          id
        );

        const updated = db
          .prepare('SELECT * FROM customers WHERE id = ?')
          .get(id) as {
          id: number;
          name: string;
          mobile: string | null;
          email: string | null;
          preferences: string | null;
          whatsapp_consent: number;
          total_orders: number;
          total_spent_paise: number;
          last_visit_at: string | null;
          created_at: string;
          updated_at: string;
        };

        res.json({
          id: updated.id,
          name: updated.name,
          mobile: updated.mobile,
          email: updated.email,
          preferences: updated.preferences,
          whatsappConsent: updated.whatsapp_consent === 1,
          totalOrders: updated.total_orders,
          totalSpentPaise: updated.total_spent_paise,
          lastVisitAt: updated.last_visit_at,
          createdAt: updated.created_at,
          updatedAt: updated.updated_at,
        });
      } catch {
        res.status(409).json({ error: 'Mobile number already belongs to another customer' });
      }
    }
  );

  return router;
}
