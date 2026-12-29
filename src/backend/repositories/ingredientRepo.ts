import type { SqliteDatabase } from '../db/connection';
import type {
  Ingredient,
  IngredientUnit,
  StockMovement,
} from '../../shared/types';

interface IngredientRow {
  id: number;
  name: string;
  unit: IngredientUnit;
  current_stock: number;
  low_stock_threshold: number;
  cost_per_unit_paise: number;
  is_active: number;
  created_at: string;
  updated_at: string;
}

function mapIngredient(row: IngredientRow): Ingredient {
  return {
    id: row.id,
    name: row.name,
    unit: row.unit,
    currentStock: row.current_stock,
    lowStockThreshold: row.low_stock_threshold,
    costPerUnitPaise: row.cost_per_unit_paise,
    isActive: row.is_active === 1,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function listIngredients(
  db: SqliteDatabase,
  includeInactive = false
): Ingredient[] {
  const query = includeInactive
    ? 'SELECT * FROM ingredients ORDER BY name ASC'
    : 'SELECT * FROM ingredients WHERE is_active = 1 ORDER BY name ASC';
  const rows = db.prepare(query).all() as IngredientRow[];
  return rows.map(mapIngredient);
}

export function getLowStockIngredients(db: SqliteDatabase): Ingredient[] {
  const rows = db
    .prepare(
      'SELECT * FROM ingredients WHERE is_active = 1 AND current_stock <= low_stock_threshold ORDER BY current_stock ASC'
    )
    .all() as IngredientRow[];
  return rows.map(mapIngredient);
}

export function createIngredient(
  db: SqliteDatabase,
  input: {
    name: string;
    unit: IngredientUnit;
    currentStock?: number;
    lowStockThreshold?: number;
    costPerUnitPaise?: number;
    isActive?: boolean;
  }
): Ingredient {
  const info = db
    .prepare(
      `INSERT INTO ingredients (
        name, unit, current_stock, low_stock_threshold, cost_per_unit_paise, is_active
      ) VALUES (?, ?, ?, ?, ?, ?)`
    )
    .run(
      input.name.trim(),
      input.unit,
      input.currentStock ?? 0,
      input.lowStockThreshold ?? 100,
      input.costPerUnitPaise ?? 0,
      input.isActive === false ? 0 : 1
    );

  const row = db
    .prepare('SELECT * FROM ingredients WHERE id = ?')
    .get(Number(info.lastInsertRowid)) as IngredientRow;
  return mapIngredient(row);
}

export function adjustStock(
  db: SqliteDatabase,
  input: {
    itemType: 'product' | 'ingredient';
    itemId: number;
    deltaQty: number;
    reason: 'restock' | 'wastage' | 'manual_adjustment';
    notes?: string | null;
    userId: number;
  }
): StockMovement {
  const tx = db.transaction(() => {
    let newBalance = 0;

    if (input.itemType === 'product') {
      const row = db
        .prepare('SELECT direct_stock_qty FROM products WHERE id = ? AND is_deleted = 0')
        .get(input.itemId) as { direct_stock_qty: number } | undefined;
      if (!row) throw new Error(`Product ${input.itemId} not found`);

      newBalance = Number((row.direct_stock_qty + input.deltaQty).toFixed(4));
      if (newBalance < 0) {
        throw new Error('Resulting product stock cannot be negative');
      }

      db.prepare(
        "UPDATE products SET direct_stock_qty = ?, updated_at = datetime('now') WHERE id = ?"
      ).run(newBalance, input.itemId);
    } else {
      const row = db
        .prepare('SELECT current_stock FROM ingredients WHERE id = ?')
        .get(input.itemId) as { current_stock: number } | undefined;
      if (!row) throw new Error(`Ingredient ${input.itemId} not found`);

      newBalance = Number((row.current_stock + input.deltaQty).toFixed(4));
      if (newBalance < 0) {
        throw new Error('Resulting ingredient stock cannot be negative');
      }

      db.prepare(
        "UPDATE ingredients SET current_stock = ?, updated_at = datetime('now') WHERE id = ?"
      ).run(newBalance, input.itemId);
    }

    const info = db
      .prepare(
        `INSERT INTO stock_movements (
          item_type, product_id, ingredient_id, change_qty, balance_after,
          reason, reference_order_id, notes, created_by_user_id
        ) VALUES (?, ?, ?, ?, ?, ?, NULL, ?, ?)`
      )
      .run(
        input.itemType,
        input.itemType === 'product' ? input.itemId : null,
        input.itemType === 'ingredient' ? input.itemId : null,
        input.deltaQty,
        newBalance,
        input.reason,
        input.notes ?? null,
        input.userId
      );

    const mov = db
      .prepare('SELECT * FROM stock_movements WHERE id = ?')
      .get(Number(info.lastInsertRowid)) as {
      id: number;
      item_type: 'product' | 'ingredient';
      product_id: number | null;
      ingredient_id: number | null;
      change_qty: number;
      balance_after: number;
      reason: StockMovement['reason'];
      reference_order_id: number | null;
      notes: string | null;
      created_by_user_id: number;
      created_at: string;
    };

    return {
      id: mov.id,
      itemType: mov.item_type,
      productId: mov.product_id,
      ingredientId: mov.ingredient_id,
      changeQty: mov.change_qty,
      balanceAfter: mov.balance_after,
      reason: mov.reason,
      referenceOrderId: mov.reference_order_id,
      notes: mov.notes,
      createdByUserId: mov.created_by_user_id,
      createdAt: mov.created_at,
    };
  });

  return tx();
}
