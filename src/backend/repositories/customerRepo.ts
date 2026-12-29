import type { SqliteDatabase } from '../db/connection';
import type { Customer } from '../../shared/types';

interface CustomerRow {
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

function mapCustomer(row: CustomerRow): Customer {
  return {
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
  };
}

export function findCustomerByMobile(
  db: SqliteDatabase,
  mobile: string
): Customer | null {
  const row = db
    .prepare('SELECT * FROM customers WHERE mobile = ? LIMIT 1')
    .get(mobile.trim()) as CustomerRow | undefined;
  return row ? mapCustomer(row) : null;
}

export function searchCustomers(
  db: SqliteDatabase,
  query: string
): Customer[] {
  const term = `%${query.trim()}%`;
  const rows = db
    .prepare(
      `SELECT * FROM customers
       WHERE name LIKE ? OR mobile LIKE ?
       ORDER BY last_visit_at DESC, name ASC
       LIMIT 50`
    )
    .all(term, term) as CustomerRow[];
  return rows.map(mapCustomer);
}

export function upsertCustomerByMobile(
  db: SqliteDatabase,
  input: {
    name: string;
    mobile?: string | null;
    email?: string | null;
    preferences?: string | null;
    whatsappConsent?: boolean;
  }
): Customer {
  const mobile = input.mobile?.trim() || null;
  if (mobile) {
    const existing = db
      .prepare('SELECT * FROM customers WHERE mobile = ?')
      .get(mobile) as CustomerRow | undefined;
    if (existing) {
      db.prepare(
        `UPDATE customers
         SET name = ?, email = COALESCE(?, email),
             preferences = COALESCE(?, preferences),
             whatsapp_consent = ?, updated_at = datetime('now')
         WHERE id = ?`
      ).run(
        input.name.trim() || existing.name,
        input.email ?? null,
        input.preferences ?? null,
        input.whatsappConsent !== undefined
          ? input.whatsappConsent
            ? 1
            : 0
          : existing.whatsapp_consent,
        existing.id
      );
      const updated = db
        .prepare('SELECT * FROM customers WHERE id = ?')
        .get(existing.id) as CustomerRow;
      return mapCustomer(updated);
    }
  }

  const info = db
    .prepare(
      `INSERT INTO customers (name, mobile, email, preferences, whatsapp_consent)
       VALUES (?, ?, ?, ?, ?)`
    )
    .run(
      input.name.trim(),
      mobile,
      input.email ?? null,
      input.preferences ?? null,
      input.whatsappConsent ? 1 : 0
    );

  const created = db
    .prepare('SELECT * FROM customers WHERE id = ?')
    .get(Number(info.lastInsertRowid)) as CustomerRow;
  return mapCustomer(created);
}
