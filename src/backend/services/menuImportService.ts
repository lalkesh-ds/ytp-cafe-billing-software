import fs from 'node:fs';
import path from 'node:path';
import type { SqliteDatabase } from '../db/connection';
import { normalizeSearchText } from '../../shared/smartSearch';

export interface MenuImportPayload {
  categories: Array<{
    name: string;
    description?: string;
    sortOrder?: number;
  }>;
  items: Array<{
    category: string;
    name: string;
    price: number; // Rupees
    description?: string;
    aliases?: string[];
    keywords?: string;
  }>;
}

export interface MenuImportResult {
  categoriesCreated: number;
  categoriesExisting: number;
  productsCreated: number;
  productsUpdated: number;
  productsSkipped: number;
  totalMenuItems: number;
  categoryCounts: Record<string, number>;
}

export function loadDefaultYtpMenu(): MenuImportPayload {
  const candidates = [
    path.resolve(__dirname, '../db/menu/ytp-cafe-menu.json'),
    path.resolve(process.cwd(), 'src/backend/db/menu/ytp-cafe-menu.json'),
  ];
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) {
      return JSON.parse(fs.readFileSync(candidate, 'utf8')) as MenuImportPayload;
    }
  }
  throw new Error('Could not locate ytp-cafe-menu.json');
}

/**
 * Idempotent bulk menu importer.
 * Never deletes existing products or orders. Matches categories by name (case-insensitive)
 * and products by normalized_name + category_id to prevent duplicates.
 */
export function importMenuIntoDatabase(
  db: SqliteDatabase,
  payload: MenuImportPayload
): MenuImportResult {
  let categoriesCreated = 0;
  let categoriesExisting = 0;
  let productsCreated = 0;
  let productsUpdated = 0;
  let productsSkipped = 0;
  const categoryCounts: Record<string, number> = {};

  const tx = db.transaction(() => {
    const categoryIdByName = new Map<string, number>();

    const existingCats = db
      .prepare('SELECT id, name FROM categories')
      .all() as Array<{ id: number; name: string }>;
    for (const c of existingCats) {
      categoryIdByName.set(c.name.toLowerCase(), c.id);
    }

    const insertCat = db.prepare(
      'INSERT INTO categories (name, description, sort_order, is_active) VALUES (?, ?, ?, 1)'
    );

    for (const cat of payload.categories) {
      const key = cat.name.trim().toLowerCase();
      if (categoryIdByName.has(key)) {
        categoriesExisting += 1;
        // Keep sort order synced without overwriting user descriptions
        db.prepare('UPDATE categories SET sort_order = ?, is_active = 1 WHERE id = ?').run(
          cat.sortOrder ?? 0,
          categoryIdByName.get(key)!
        );
      } else {
        const info = insertCat.run(
          cat.name.trim(),
          cat.description ?? null,
          cat.sortOrder ?? 0
        );
        categoryIdByName.set(key, Number(info.lastInsertRowid));
        categoriesCreated += 1;
      }
    }

    const findExistingProduct = db.prepare(
      `SELECT id, selling_price_paise, aliases, search_keywords
       FROM products
       WHERE category_id = ? AND is_deleted = 0 AND (normalized_name = ? OR LOWER(name) = LOWER(?))
       LIMIT 1`
    );

    const insertProduct = db.prepare(
      `INSERT INTO products (
        category_id, name, normalized_name, description, aliases, search_keywords,
        display_order, selling_price_paise, purchase_cost_paise, gst_rate_bps,
        inventory_mode, direct_stock_qty, low_stock_threshold, is_available
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, 0, 'none', 0, 5, 1)`
    );

    const updateProductMeta = db.prepare(
      `UPDATE products
       SET normalized_name = ?, aliases = ?, search_keywords = ?, display_order = ?,
           description = COALESCE(description, ?), selling_price_paise = ?,
           updated_at = datetime('now')
       WHERE id = ?`
    );

    payload.items.forEach((item, index) => {
      const catId = categoryIdByName.get(item.category.trim().toLowerCase());
      if (!catId) {
        productsSkipped += 1;
        return;
      }

      const trimmedName = item.name.trim();
      const normName = normalizeSearchText(trimmedName);
      const pricePaise = Math.round(item.price * 100);
      const aliasesJson = JSON.stringify(item.aliases ?? []);
      const keywords = item.keywords ?? '';

      categoryCounts[item.category] = (categoryCounts[item.category] ?? 0) + 1;

      const existing = findExistingProduct.get(catId, normName, trimmedName) as
        | {
            id: number;
            selling_price_paise: number;
            aliases: string;
            search_keywords: string;
          }
        | undefined;

      if (existing) {
        updateProductMeta.run(
          normName,
          aliasesJson,
          keywords,
          index + 1,
          item.description ?? null,
          pricePaise,
          existing.id
        );
        productsUpdated += 1;
      } else {
        insertProduct.run(
          catId,
          trimmedName,
          normName,
          item.description ?? null,
          aliasesJson,
          keywords,
          index + 1,
          pricePaise
        );
        productsCreated += 1;
      }
    });

    // Ensure any pre-existing user products also have normalized_name filled
    const missingNorm = db
      .prepare("SELECT id, name FROM products WHERE normalized_name = '' OR normalized_name IS NULL")
      .all() as Array<{ id: number; name: string }>;
    const setNorm = db.prepare('UPDATE products SET normalized_name = ? WHERE id = ?');
    for (const p of missingNorm) {
      setNorm.run(normalizeSearchText(p.name), p.id);
    }
  });

  tx();

  return {
    categoriesCreated,
    categoriesExisting,
    productsCreated,
    productsUpdated,
    productsSkipped,
    totalMenuItems: payload.items.length,
    categoryCounts,
  };
}
