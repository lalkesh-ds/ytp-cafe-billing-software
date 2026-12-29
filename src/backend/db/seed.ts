import type { SqliteDatabase } from './connection';
import { hashPassword } from '../services/authService';

export interface SeedOptions {
  defaultAdminPassword?: string;
}

export function seedInitialData(
  db: SqliteDatabase,
  options: SeedOptions = {}
): void {
  const adminPassword = options.defaultAdminPassword ?? 'ChangeMe@123';

  const runSeed = db.transaction(() => {
    const settingsExists = db
      .prepare('SELECT id FROM cafe_settings WHERE id = 1')
      .get();
    if (!settingsExists) {
      db.prepare(
        `INSERT INTO cafe_settings (
          id, cafe_name, address, phone, gst_enabled, default_gst_rate_bps,
          currency_symbol, order_id_prefix, printer_interface, printer_paper_width_mm,
          printer_auto_cut, printer_print_kot_auto, printer_print_receipt_auto,
          payment_gateway_provider, cloud_relay_enabled, backup_auto_daily, backup_retention_days
        ) VALUES (1, 'YTP Cafe', '', '', 0, 0, 'Rs.', 'YTP', 'windows_spooler', 80, 1, 1, 1, 'none', 0, 1, 30)`
      ).run();
    }

    const adminExists = db
      .prepare("SELECT id FROM users WHERE role = 'admin' LIMIT 1")
      .get();
    if (!adminExists) {
      const passwordHash = hashPassword(adminPassword);
      db.prepare(
        `INSERT INTO users (username, full_name, role, password_hash, is_active)
         VALUES (?, ?, 'admin', ?, 1)`
      ).run('admin', 'Cafe Owner', passwordHash);
    }

    const categoryCountRow = db
      .prepare('SELECT COUNT(*) AS count FROM categories')
      .get() as { count: number };

    if (categoryCountRow.count === 0) {
      const insertCat = db.prepare(
        'INSERT INTO categories (name, description, sort_order, is_active) VALUES (?, ?, ?, 1)'
      );
      const defaults: Array<[string, string, number]> = [
        ['Hot Beverages', 'Espresso, cappuccino, tea and hot drinks', 1],
        ['Cold Beverages', 'Iced coffee, shakes, coolers and mocktails', 2],
        ['Snacks & Sandwiches', 'Freshly prepared cafe bites', 3],
        ['Bakery & Desserts', 'Cakes, pastries, cookies and brownies', 4],
        ['Packaged Items', 'Bottled water, soft drinks and grab-and-go', 5],
      ];
      for (const [name, desc, sortOrder] of defaults) {
        insertCat.run(name, desc, sortOrder);
      }
    }
  });

  runSeed();
}
