import { Router } from 'express';
import { z } from 'zod';
import type { SqliteDatabase } from '../db/connection';
import {
  adjustStock,
  createIngredient,
  getLowStockIngredients,
  listIngredients,
} from '../repositories/ingredientRepo';
import {
  getProductById,
  getProductRecipe,
  setProductRecipe,
} from '../repositories/productRepo';
import { logActivity } from '../repositories/activityLogRepo';
import {
  createAuthMiddleware,
  requireRole,
  type AuthenticatedRequest,
} from '../middleware/authMiddleware';
import {
  ingredientSchema,
  recipeItemInputSchema,
  stockAdjustmentSchema,
} from '../../shared/validation';

export function createInventoryRouter(db: SqliteDatabase): Router {
  const router = Router();
  const requireAuth = createAuthMiddleware(db);

  router.get('/ingredients', requireAuth, (req, res) => {
    const includeInactive = req.query.includeInactive === 'true';
    res.json(listIngredients(db, includeInactive));
  });

  router.get('/ingredients/low-stock', requireAuth, (_req, res) => {
    res.json(getLowStockIngredients(db));
  });

  router.post(
    '/ingredients',
    requireAuth,
    requireRole('admin'),
    (req: AuthenticatedRequest, res) => {
      const parsed = ingredientSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid ingredient' });
        return;
      }

      try {
        const created = createIngredient(db, parsed.data);
        logActivity(db, {
          userId: req.authUser!.id,
          action: 'ingredient.create',
          entityType: 'ingredient',
          entityId: String(created.id),
          details: { name: created.name, unit: created.unit },
        });
        res.status(201).json(created);
      } catch (err) {
        const msg =
          err instanceof Error && err.message.includes('UNIQUE')
            ? 'Ingredient name already exists'
            : 'Failed to create ingredient';
        res.status(409).json({ error: msg });
      }
    }
  );

  router.patch(
    '/ingredients/:id',
    requireAuth,
    requireRole('admin'),
    (req: AuthenticatedRequest, res) => {
      const id = Number.parseInt(String(req.params.id), 10);
      if (Number.isNaN(id)) {
        res.status(400).json({ error: 'Invalid ingredient id' });
        return;
      }

      const parsed = ingredientSchema.partial().safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid ingredient update' });
        return;
      }

      const existing = db
        .prepare('SELECT * FROM ingredients WHERE id = ?')
        .get(id) as
        | {
            id: number;
            name: string;
            unit: string;
            low_stock_threshold: number;
            cost_per_unit_paise: number;
            is_active: number;
          }
        | undefined;
      if (!existing) {
        res.status(404).json({ error: 'Ingredient not found' });
        return;
      }

      db.prepare(
        `UPDATE ingredients
         SET name = ?, unit = ?, low_stock_threshold = ?, cost_per_unit_paise = ?,
             is_active = ?, updated_at = datetime('now')
         WHERE id = ?`
      ).run(
        parsed.data.name ?? existing.name,
        parsed.data.unit ?? existing.unit,
        parsed.data.lowStockThreshold ?? existing.low_stock_threshold,
        parsed.data.costPerUnitPaise ?? existing.cost_per_unit_paise,
        parsed.data.isActive !== undefined
          ? parsed.data.isActive
            ? 1
            : 0
          : existing.is_active,
        id
      );

      const updated = listIngredients(db, true).find((i) => i.id === id);
      res.json(updated);
    }
  );

  // Product Recipes
  router.get('/products/:id/recipe', requireAuth, (req, res) => {
    const productId = Number.parseInt(String(req.params.id), 10);
    if (Number.isNaN(productId)) {
      res.status(400).json({ error: 'Invalid product id' });
      return;
    }
    res.json(getProductRecipe(db, productId));
  });

  router.put(
    '/products/:id/recipe',
    requireAuth,
    requireRole('admin'),
    (req: AuthenticatedRequest, res) => {
      const productId = Number.parseInt(String(req.params.id), 10);
      if (Number.isNaN(productId)) {
        res.status(400).json({ error: 'Invalid product id' });
        return;
      }
      if (!getProductById(db, productId)) {
        res.status(404).json({ error: 'Product not found' });
        return;
      }

      const parsed = z.array(recipeItemInputSchema).safeParse(req.body?.items);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid recipe items' });
        return;
      }

      try {
        const recipe = setProductRecipe(db, productId, parsed.data);
        logActivity(db, {
          userId: req.authUser!.id,
          action: 'product.recipe_update',
          entityType: 'product',
          entityId: String(productId),
          details: { ingredientCount: recipe.length },
        });
        res.json(recipe);
      } catch {
        res.status(400).json({ error: 'Failed to update product recipe' });
      }
    }
  );

  // Admin-only manual stock adjustment (restock / wastage / manual_adjustment)
  router.post(
    '/inventory/adjust',
    requireAuth,
    requireRole('admin'),
    (req: AuthenticatedRequest, res) => {
      const parsed = stockAdjustmentSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid stock adjustment' });
        return;
      }

      try {
        const movement = adjustStock(db, {
          ...parsed.data,
          userId: req.authUser!.id,
        });
        logActivity(db, {
          userId: req.authUser!.id,
          action: 'inventory.adjust',
          entityType: parsed.data.itemType,
          entityId: String(parsed.data.itemId),
          details: {
            deltaQty: parsed.data.deltaQty,
            reason: parsed.data.reason,
            balanceAfter: movement.balanceAfter,
          },
        });
        res.status(201).json(movement);
      } catch (err) {
        res.status(400).json({
          error: err instanceof Error ? err.message : 'Stock adjustment failed',
        });
      }
    }
  );

  router.get('/inventory/movements', requireAuth, (_req, res) => {
    const rows = db
      .prepare(
        `SELECT sm.*,
                p.name AS product_name,
                i.name AS ingredient_name,
                i.unit AS ingredient_unit,
                u.full_name AS user_name
         FROM stock_movements sm
         LEFT JOIN products p ON p.id = sm.product_id
         LEFT JOIN ingredients i ON i.id = sm.ingredient_id
         LEFT JOIN users u ON u.id = sm.created_by_user_id
         ORDER BY sm.id DESC
         LIMIT 100`
      )
      .all() as Array<{
      id: number;
      item_type: 'product' | 'ingredient';
      product_id: number | null;
      ingredient_id: number | null;
      change_qty: number;
      balance_after: number;
      reason: string;
      reference_order_id: number | null;
      notes: string | null;
      created_at: string;
      product_name: string | null;
      ingredient_name: string | null;
      ingredient_unit: string | null;
      user_name: string | null;
    }>;

    res.json(
      rows.map((r) => ({
        id: r.id,
        itemType: r.item_type,
        itemName: r.item_type === 'product' ? r.product_name : r.ingredient_name,
        unit: r.item_type === 'product' ? 'pcs' : r.ingredient_unit,
        changeQty: r.change_qty,
        balanceAfter: r.balance_after,
        reason: r.reason,
        referenceOrderId: r.reference_order_id,
        notes: r.notes,
        userName: r.user_name,
        createdAt: r.created_at,
      }))
    );
  });

  return router;
}
