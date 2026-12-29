import type { SqliteDatabase } from '../db/connection';
import type { InventoryMode } from '../../shared/types';

export interface DeductionSummary {
  orderId: number;
  alreadyDeducted: boolean;
  movementsCreated: number;
  shortfalls: Array<{
    itemType: 'product' | 'ingredient';
    itemId: number;
    name: string;
    requested: number;
    deducted: number;
  }>;
}

export interface ReversalSummary {
  orderId: number;
  alreadyReversedOrNotDeducted: boolean;
  movementsCreated: number;
}

/**
 * Deducts direct product stock and recipe-based ingredient stock for an order.
 * Must ONLY be called once an order is paid/completed.
 * Uses `orders.inventory_deducted` as an idempotency guard and never rejects an
 * already-paid order due to low stock (clamps at 0 and records any shortfall).
 */
export function deductInventoryForOrder(
  db: SqliteDatabase,
  orderId: number,
  userId: number
): DeductionSummary {
  const run = (): DeductionSummary => {
    const order = db
      .prepare('SELECT id, order_number, inventory_deducted FROM orders WHERE id = ?')
      .get(orderId) as
      | { id: number; order_number: string; inventory_deducted: number }
      | undefined;

    if (!order) {
      throw new Error(`Order ${orderId} not found for inventory deduction`);
    }

    if (order.inventory_deducted === 1) {
      return {
        orderId,
        alreadyDeducted: true,
        movementsCreated: 0,
        shortfalls: [],
      };
    }

    const items = db
      .prepare(
        `SELECT oi.product_id, oi.quantity, p.name AS product_name,
                p.inventory_mode, p.direct_stock_qty
         FROM order_items oi
         JOIN products p ON p.id = oi.product_id
         WHERE oi.order_id = ?`
      )
      .all(orderId) as Array<{
      product_id: number;
      quantity: number;
      product_name: string;
      inventory_mode: InventoryMode;
      direct_stock_qty: number;
    }>;

    const shortfalls: DeductionSummary['shortfalls'] = [];
    let movementsCreated = 0;

    const insertMovement = db.prepare(
      `INSERT INTO stock_movements (
        item_type, product_id, ingredient_id, change_qty, balance_after,
        reason, reference_order_id, notes, created_by_user_id
      ) VALUES (?, ?, ?, ?, ?, 'order_deduction', ?, ?, ?)`
    );

    const updateProductStock = db.prepare(
      "UPDATE products SET direct_stock_qty = ?, updated_at = datetime('now') WHERE id = ?"
    );

    const selectRecipe = db.prepare(
      `SELECT pr.ingredient_id, pr.quantity_required, i.name AS ingredient_name, i.current_stock
       FROM product_recipes pr
       JOIN ingredients i ON i.id = pr.ingredient_id
       WHERE pr.product_id = ?`
    );

    const selectIngredientStock = db.prepare(
      'SELECT id, name, current_stock FROM ingredients WHERE id = ?'
    );

    const updateIngredientStock = db.prepare(
      "UPDATE ingredients SET current_stock = ?, updated_at = datetime('now') WHERE id = ?"
    );

    for (const item of items) {
      if (item.inventory_mode === 'direct') {
        const currentProduct = db
          .prepare('SELECT direct_stock_qty FROM products WHERE id = ?')
          .get(item.product_id) as { direct_stock_qty: number };

        const available = currentProduct.direct_stock_qty;
        const requested = item.quantity;
        const actualDeduct = Math.min(available, requested);
        const newBalance = Number((available - actualDeduct).toFixed(4));

        if (actualDeduct > 0) {
          updateProductStock.run(newBalance, item.product_id);
        }

        const note =
          actualDeduct < requested
            ? `Order ${order.order_number}: shortfall of ${requested - actualDeduct}`
            : `Order ${order.order_number}`;

        if (actualDeduct < requested) {
          shortfalls.push({
            itemType: 'product',
            itemId: item.product_id,
            name: item.product_name,
            requested,
            deducted: actualDeduct,
          });
        }

        if (actualDeduct > 0) {
          insertMovement.run(
            'product',
            item.product_id,
            null,
            -actualDeduct,
            newBalance,
            orderId,
            note,
            userId
          );
          movementsCreated += 1;
        }
      } else if (item.inventory_mode === 'recipe') {
        const recipeRows = selectRecipe.all(item.product_id) as Array<{
          ingredient_id: number;
          quantity_required: number;
          ingredient_name: string;
          current_stock: number;
        }>;

        for (const ing of recipeRows) {
          const latestIng = selectIngredientStock.get(ing.ingredient_id) as {
            id: number;
            name: string;
            current_stock: number;
          };
          const requested = Number((ing.quantity_required * item.quantity).toFixed(4));
          const available = latestIng.current_stock;
          const actualDeduct = Math.min(available, requested);
          const newBalance = Number((available - actualDeduct).toFixed(4));

          if (actualDeduct > 0) {
            updateIngredientStock.run(newBalance, ing.ingredient_id);
          }

          const note =
            actualDeduct < requested
              ? `Order ${order.order_number} (${item.product_name}): shortfall of ${(requested - actualDeduct).toFixed(2)}`
              : `Order ${order.order_number} (${item.product_name})`;

          if (actualDeduct < requested) {
            shortfalls.push({
              itemType: 'ingredient',
              itemId: ing.ingredient_id,
              name: ing.ingredient_name,
              requested,
              deducted: actualDeduct,
            });
          }

          if (actualDeduct > 0) {
            insertMovement.run(
              'ingredient',
              null,
              ing.ingredient_id,
              -actualDeduct,
              newBalance,
              orderId,
              note,
              userId
            );
            movementsCreated += 1;
          }
        }
      }
    }

    db.prepare(
      "UPDATE orders SET inventory_deducted = 1, updated_at = datetime('now') WHERE id = ?"
    ).run(orderId);

    return {
      orderId,
      alreadyDeducted: false,
      movementsCreated,
      shortfalls,
    };
  };

  return db.inTransaction ? run() : db.transaction(run)();
}

export function deductInventoryForItems(
  db: SqliteDatabase,
  orderId: number,
  orderNumber: string,
  addedItems: Array<{ productId: number; quantity: number }>,
  userId: number
): number {
  let movementsCreated = 0;

  const insertMovement = db.prepare(
    `INSERT INTO stock_movements (
      item_type, product_id, ingredient_id, change_qty, balance_after,
      reason, reference_order_id, notes, created_by_user_id
    ) VALUES (?, ?, ?, ?, ?, 'order_deduction', ?, ?, ?)`
  );

  const selectProduct = db.prepare(
    'SELECT id, name, inventory_mode, direct_stock_qty FROM products WHERE id = ?'
  );
  const updateProductStock = db.prepare(
    "UPDATE products SET direct_stock_qty = ?, updated_at = datetime('now') WHERE id = ?"
  );
  const selectRecipe = db.prepare(
    `SELECT pr.ingredient_id, pr.quantity_required
     FROM product_recipes pr
     WHERE pr.product_id = ?`
  );
  const selectIngredientStock = db.prepare(
    'SELECT id, current_stock FROM ingredients WHERE id = ?'
  );
  const updateIngredientStock = db.prepare(
    "UPDATE ingredients SET current_stock = ?, updated_at = datetime('now') WHERE id = ?"
  );

  for (const added of addedItems) {
    const prod = selectProduct.get(added.productId) as
      | {
          id: number;
          name: string;
          inventory_mode: InventoryMode;
          direct_stock_qty: number;
        }
      | undefined;
    if (!prod) continue;

    if (prod.inventory_mode === 'direct') {
      const actualDeduct = Math.min(prod.direct_stock_qty, added.quantity);
      if (actualDeduct <= 0) continue;
      const newBalance = Number((prod.direct_stock_qty - actualDeduct).toFixed(4));
      updateProductStock.run(newBalance, prod.id);
      insertMovement.run(
        'product',
        prod.id,
        null,
        -actualDeduct,
        newBalance,
        orderId,
        `Order ${orderNumber} (added item)`,
        userId
      );
      movementsCreated += 1;
    } else if (prod.inventory_mode === 'recipe') {
      const recipeRows = selectRecipe.all(prod.id) as Array<{
        ingredient_id: number;
        quantity_required: number;
      }>;
      for (const ing of recipeRows) {
        const latestIng = selectIngredientStock.get(ing.ingredient_id) as
          | { id: number; current_stock: number }
          | undefined;
        if (!latestIng) continue;
        const requested = Number((ing.quantity_required * added.quantity).toFixed(4));
        const actualDeduct = Math.min(latestIng.current_stock, requested);
        if (actualDeduct <= 0) continue;
        const newBalance = Number((latestIng.current_stock - actualDeduct).toFixed(4));
        updateIngredientStock.run(newBalance, ing.ingredient_id);
        insertMovement.run(
          'ingredient',
          null,
          ing.ingredient_id,
          -actualDeduct,
          newBalance,
          orderId,
          `Order ${orderNumber} (${prod.name} - added)`,
          userId
        );
        movementsCreated += 1;
      }
    }
  }

  return movementsCreated;
}

/**
 * Reverses the exact stock movements previously deducted for an order upon
 * cancellation or refund. Prevents double-reversal using `orders.inventory_deducted`.
 */
export function reverseInventoryForOrder(
  db: SqliteDatabase,
  orderId: number,
  userId: number,
  reasonLabel: 'cancelled' | 'refunded'
): ReversalSummary {
  const run = (): ReversalSummary => {
    const order = db
      .prepare('SELECT id, order_number, inventory_deducted FROM orders WHERE id = ?')
      .get(orderId) as
      | { id: number; order_number: string; inventory_deducted: number }
      | undefined;

    if (!order) {
      throw new Error(`Order ${orderId} not found for inventory reversal`);
    }

    if (order.inventory_deducted === 0) {
      return {
        orderId,
        alreadyReversedOrNotDeducted: true,
        movementsCreated: 0,
      };
    }

    const deductions = db
      .prepare(
        `SELECT item_type, product_id, ingredient_id, change_qty
         FROM stock_movements
         WHERE reference_order_id = ? AND reason = 'order_deduction'`
      )
      .all(orderId) as Array<{
      item_type: 'product' | 'ingredient';
      product_id: number | null;
      ingredient_id: number | null;
      change_qty: number;
    }>;

    const insertMovement = db.prepare(
      `INSERT INTO stock_movements (
        item_type, product_id, ingredient_id, change_qty, balance_after,
        reason, reference_order_id, notes, created_by_user_id
      ) VALUES (?, ?, ?, ?, ?, 'order_reversal', ?, ?, ?)`
    );

    let movementsCreated = 0;

    for (const mov of deductions) {
      const restoreQty = Number(Math.abs(mov.change_qty).toFixed(4));
      if (restoreQty <= 0) continue;

      if (mov.item_type === 'product' && mov.product_id !== null) {
        const prod = db
          .prepare('SELECT direct_stock_qty FROM products WHERE id = ?')
          .get(mov.product_id) as { direct_stock_qty: number };
        const newBalance = Number((prod.direct_stock_qty + restoreQty).toFixed(4));
        db.prepare(
          "UPDATE products SET direct_stock_qty = ?, updated_at = datetime('now') WHERE id = ?"
        ).run(newBalance, mov.product_id);

        insertMovement.run(
          'product',
          mov.product_id,
          null,
          restoreQty,
          newBalance,
          orderId,
          `Order ${order.order_number} ${reasonLabel} reversal`,
          userId
        );
        movementsCreated += 1;
      } else if (mov.item_type === 'ingredient' && mov.ingredient_id !== null) {
        const ing = db
          .prepare('SELECT current_stock FROM ingredients WHERE id = ?')
          .get(mov.ingredient_id) as { current_stock: number };
        const newBalance = Number((ing.current_stock + restoreQty).toFixed(4));
        db.prepare(
          "UPDATE ingredients SET current_stock = ?, updated_at = datetime('now') WHERE id = ?"
        ).run(newBalance, mov.ingredient_id);

        insertMovement.run(
          'ingredient',
          null,
          mov.ingredient_id,
          restoreQty,
          newBalance,
          orderId,
          `Order ${order.order_number} ${reasonLabel} reversal`,
          userId
        );
        movementsCreated += 1;
      }
    }

    db.prepare(
      "UPDATE orders SET inventory_deducted = 0, updated_at = datetime('now') WHERE id = ?"
    ).run(orderId);

    return {
      orderId,
      alreadyReversedOrNotDeducted: false,
      movementsCreated,
    };
  };

  return db.inTransaction ? run() : db.transaction(run)();
}
