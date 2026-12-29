import type { SqliteDatabase } from '../db/connection';
import type {
  InventoryMode,
  Product,
  ProductRecipeItem,
} from '../../shared/types';
import { normalizeSearchText } from '../../shared/smartSearch';

interface ProductRow {
  id: number;
  category_id: number;
  sku: string | null;
  name: string;
  normalized_name?: string;
  description: string | null;
  aliases?: string;
  search_keywords?: string;
  display_order?: number;
  image_path: string | null;
  selling_price_paise: number;
  purchase_cost_paise: number;
  gst_rate_bps: number;
  inventory_mode: InventoryMode;
  direct_stock_qty: number;
  low_stock_threshold: number;
  is_available: number;
  is_deleted: number;
  created_at: string;
  updated_at: string;
}

function parseAliases(raw?: string | null): string[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

function mapProduct(row: ProductRow): Product {
  return {
    id: row.id,
    categoryId: row.category_id,
    sku: row.sku,
    name: row.name,
    normalizedName: row.normalized_name || normalizeSearchText(row.name),
    description: row.description,
    aliases: parseAliases(row.aliases),
    searchKeywords: row.search_keywords ?? '',
    displayOrder: row.display_order ?? 0,
    imagePath: row.image_path,
    sellingPricePaise: row.selling_price_paise,
    purchaseCostPaise: row.purchase_cost_paise,
    gstRateBps: row.gst_rate_bps,
    inventoryMode: row.inventory_mode,
    directStockQty: row.direct_stock_qty,
    lowStockThreshold: row.low_stock_threshold,
    isAvailable: row.is_available === 1,
    isDeleted: row.is_deleted === 1,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function listProducts(
  db: SqliteDatabase,
  options?: { categoryId?: number; includeUnavailable?: boolean }
): Product[] {
  const conditions = ['is_deleted = 0'];
  const params: unknown[] = [];

  if (options?.categoryId !== undefined) {
    conditions.push('category_id = ?');
    params.push(options.categoryId);
  }
  if (!options?.includeUnavailable) {
    conditions.push('is_available = 1');
  }

  const rows = db
    .prepare(
      `SELECT * FROM products WHERE ${conditions.join(' AND ')} ORDER BY display_order ASC, name ASC`
    )
    .all(...params) as ProductRow[];

  return rows.map(mapProduct);
}

export function getProductById(
  db: SqliteDatabase,
  id: number
): Product | null {
  const row = db
    .prepare('SELECT * FROM products WHERE id = ? AND is_deleted = 0')
    .get(id) as ProductRow | undefined;
  return row ? mapProduct(row) : null;
}

export function createProduct(
  db: SqliteDatabase,
  input: {
    categoryId: number;
    sku?: string | null;
    name: string;
    description?: string | null;
    aliases?: string[];
    searchKeywords?: string;
    displayOrder?: number;
    imagePath?: string | null;
    sellingPricePaise: number;
    purchaseCostPaise?: number;
    gstRateBps?: number;
    inventoryMode?: InventoryMode;
    directStockQty?: number;
    lowStockThreshold?: number;
    isAvailable?: boolean;
  }
): Product {
  const trimmedName = input.name.trim();
  const normalizedName = normalizeSearchText(trimmedName);
  const aliasesJson = JSON.stringify(input.aliases ?? []);
  const info = db
    .prepare(
      `INSERT INTO products (
        category_id, sku, name, normalized_name, description, aliases, search_keywords,
        display_order, image_path, selling_price_paise, purchase_cost_paise, gst_rate_bps,
        inventory_mode, direct_stock_qty, low_stock_threshold, is_available
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      input.categoryId,
      input.sku ?? null,
      trimmedName,
      normalizedName,
      input.description ?? null,
      aliasesJson,
      input.searchKeywords ?? '',
      input.displayOrder ?? 0,
      input.imagePath ?? null,
      input.sellingPricePaise,
      input.purchaseCostPaise ?? 0,
      input.gstRateBps ?? 0,
      input.inventoryMode ?? 'none',
      input.directStockQty ?? 0,
      input.lowStockThreshold ?? 5,
      input.isAvailable === false ? 0 : 1
    );

  const row = db
    .prepare('SELECT * FROM products WHERE id = ?')
    .get(Number(info.lastInsertRowid)) as ProductRow;
  return mapProduct(row);
}

export function updateProduct(
  db: SqliteDatabase,
  id: number,
  input: Partial<{
    categoryId: number;
    sku: string | null;
    name: string;
    description: string | null;
    aliases: string[];
    searchKeywords: string;
    displayOrder: number;
    imagePath: string | null;
    sellingPricePaise: number;
    purchaseCostPaise: number;
    gstRateBps: number;
    inventoryMode: InventoryMode;
    directStockQty: number;
    lowStockThreshold: number;
    isAvailable: boolean;
  }>
): Product | null {
  const existing = db
    .prepare('SELECT * FROM products WHERE id = ? AND is_deleted = 0')
    .get(id) as ProductRow | undefined;
  if (!existing) return null;

  const nextName =
    input.name !== undefined ? input.name.trim() : existing.name;
  const nextNormalized = normalizeSearchText(nextName);
  const nextAliases =
    input.aliases !== undefined
      ? JSON.stringify(input.aliases)
      : (existing.aliases ?? '[]');

  db.prepare(
    `UPDATE products SET
      category_id = ?, sku = ?, name = ?, normalized_name = ?, description = ?,
      aliases = ?, search_keywords = ?, display_order = ?, image_path = ?,
      selling_price_paise = ?, purchase_cost_paise = ?, gst_rate_bps = ?,
      inventory_mode = ?, direct_stock_qty = ?, low_stock_threshold = ?,
      is_available = ?, updated_at = datetime('now')
     WHERE id = ?`
  ).run(
    input.categoryId ?? existing.category_id,
    input.sku !== undefined ? input.sku : existing.sku,
    nextName,
    nextNormalized,
    input.description !== undefined ? input.description : existing.description,
    nextAliases,
    input.searchKeywords !== undefined
      ? input.searchKeywords
      : (existing.search_keywords ?? ''),
    input.displayOrder !== undefined
      ? input.displayOrder
      : (existing.display_order ?? 0),
    input.imagePath !== undefined ? input.imagePath : existing.image_path,
    input.sellingPricePaise ?? existing.selling_price_paise,
    input.purchaseCostPaise ?? existing.purchase_cost_paise,
    input.gstRateBps ?? existing.gst_rate_bps,
    input.inventoryMode ?? existing.inventory_mode,
    input.directStockQty ?? existing.direct_stock_qty,
    input.lowStockThreshold ?? existing.low_stock_threshold,
    input.isAvailable !== undefined
      ? input.isAvailable
        ? 1
        : 0
      : existing.is_available,
    id
  );

  const updated = db
    .prepare('SELECT * FROM products WHERE id = ?')
    .get(id) as ProductRow;
  return mapProduct(updated);
}

export function softDeleteProduct(db: SqliteDatabase, id: number): boolean {
  const info = db
    .prepare(
      "UPDATE products SET is_deleted = 1, is_available = 0, updated_at = datetime('now') WHERE id = ? AND is_deleted = 0"
    )
    .run(id);
  return info.changes > 0;
}

export function getProductRecipe(
  db: SqliteDatabase,
  productId: number
): ProductRecipeItem[] {
  const rows = db
    .prepare(
      `SELECT pr.id, pr.product_id, pr.ingredient_id, pr.quantity_required,
              i.name AS ingredient_name, i.unit AS ingredient_unit
       FROM product_recipes pr
       JOIN ingredients i ON i.id = pr.ingredient_id
       WHERE pr.product_id = ?
       ORDER BY i.name ASC`
    )
    .all(productId) as Array<{
    id: number;
    product_id: number;
    ingredient_id: number;
    quantity_required: number;
    ingredient_name: string;
    ingredient_unit: ProductRecipeItem['ingredientUnit'];
  }>;

  return rows.map((row) => ({
    id: row.id,
    productId: row.product_id,
    ingredientId: row.ingredient_id,
    ingredientName: row.ingredient_name,
    ingredientUnit: row.ingredient_unit,
    quantityRequired: row.quantity_required,
  }));
}

export function setProductRecipe(
  db: SqliteDatabase,
  productId: number,
  items: Array<{ ingredientId: number; quantityRequired: number }>
): ProductRecipeItem[] {
  const tx = db.transaction(() => {
    db.prepare('DELETE FROM product_recipes WHERE product_id = ?').run(productId);
    const insert = db.prepare(
      'INSERT INTO product_recipes (product_id, ingredient_id, quantity_required) VALUES (?, ?, ?)'
    );
    for (const item of items) {
      insert.run(productId, item.ingredientId, item.quantityRequired);
    }
    db.prepare(
      "UPDATE products SET inventory_mode = ?, updated_at = datetime('now') WHERE id = ?"
    ).run(items.length > 0 ? 'recipe' : 'none', productId);
  });

  tx();
  return getProductRecipe(db, productId);
}
