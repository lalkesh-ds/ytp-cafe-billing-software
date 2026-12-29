import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { Router } from 'express';
import type { SqliteDatabase } from '../db/connection';
import {
  createCategory,
  deleteEmptyCategory,
  listCategories,
  updateCategory,
} from '../repositories/categoryRepo';
import {
  createProduct,
  getProductById,
  listProducts,
  softDeleteProduct,
  updateProduct,
} from '../repositories/productRepo';
import { logActivity } from '../repositories/activityLogRepo';
import {
  createAuthMiddleware,
  requireRole,
  type AuthenticatedRequest,
} from '../middleware/authMiddleware';
import {
  importMenuIntoDatabase,
  loadDefaultYtpMenu,
} from '../services/menuImportService';
import { smartSearchProducts } from '../../shared/smartSearch';
import { categorySchema, productSchema } from '../../shared/validation';

const ALLOWED_IMAGE_MIME: Record<string, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
};

export function createCatalogRouter(
  db: SqliteDatabase,
  uploadsDir: string
): Router {
  const router = Router();
  const requireAuth = createAuthMiddleware(db);

  // Categories
  router.get('/categories', requireAuth, (req, res) => {
    const includeInactive = req.query.includeInactive === 'true';
    res.json(listCategories(db, includeInactive));
  });

  router.post(
    '/categories',
    requireAuth,
    requireRole('admin'),
    (req: AuthenticatedRequest, res) => {
      const parsed = categorySchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid category' });
        return;
      }

      try {
        const created = createCategory(db, parsed.data);
        logActivity(db, {
          userId: req.authUser!.id,
          action: 'category.create',
          entityType: 'category',
          entityId: String(created.id),
          details: { name: created.name },
        });
        res.status(201).json(created);
      } catch (err) {
        const msg =
          err instanceof Error && err.message.includes('UNIQUE')
            ? 'Category name already exists'
            : 'Failed to create category';
        res.status(409).json({ error: msg });
      }
    }
  );

  router.patch(
    '/categories/:id',
    requireAuth,
    requireRole('admin'),
    (req: AuthenticatedRequest, res) => {
      const id = Number.parseInt(String(req.params.id), 10);
      if (Number.isNaN(id)) {
        res.status(400).json({ error: 'Invalid category id' });
        return;
      }
      const parsed = categorySchema.partial().safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid category' });
        return;
      }

      try {
        const updated = updateCategory(db, id, parsed.data);
        if (!updated) {
          res.status(404).json({ error: 'Category not found' });
          return;
        }
        res.json(updated);
      } catch {
        res.status(409).json({ error: 'Category name conflict' });
      }
    }
  );

  router.delete(
    '/categories/:id',
    requireAuth,
    requireRole('admin'),
    (req: AuthenticatedRequest, res) => {
      const id = Number.parseInt(String(req.params.id), 10);
      if (Number.isNaN(id)) {
        res.status(400).json({ error: 'Invalid category id' });
        return;
      }

      const result = deleteEmptyCategory(db, id);
      if (result.error) {
        res
          .status(result.error === 'Category not found' ? 404 : 409)
          .json({ error: result.error });
        return;
      }

      logActivity(db, {
        userId: req.authUser!.id,
        action: result.deleted ? 'category.delete' : 'category.deactivate',
        entityType: 'category',
        entityId: String(id),
      });

      res.json({ ok: true, ...result });
    }
  );

  // Products
  router.get('/products', requireAuth, (req, res) => {
    const categoryIdRaw = req.query.categoryId
      ? Number.parseInt(String(req.query.categoryId), 10)
      : undefined;
    const includeUnavailable = req.query.includeUnavailable === 'true';

    res.json(
      listProducts(db, {
        categoryId:
          categoryIdRaw && !Number.isNaN(categoryIdRaw)
            ? categoryIdRaw
            : undefined,
        includeUnavailable,
      })
    );
  });

  // Smart fuzzy/word-order-independent product search
  router.get('/products/search', requireAuth, (req, res) => {
    const q = String(req.query.q ?? '');
    const categoryIdRaw = req.query.categoryId
      ? Number.parseInt(String(req.query.categoryId), 10)
      : undefined;

    const cats = listCategories(db, true);
    const categoryMap = new Map(cats.map((c) => [c.id, c.name]));
    const products = listProducts(db, {
      categoryId:
        categoryIdRaw && !Number.isNaN(categoryIdRaw)
          ? categoryIdRaw
          : undefined,
      includeUnavailable: false,
    });

    const ranked = smartSearchProducts(products, q, categoryMap);
    res.json(ranked);
  });

  // Admin-only idempotent bulk menu import
  router.post(
    '/menu/import',
    requireAuth,
    requireRole('admin'),
    (req: AuthenticatedRequest, res) => {
      try {
        const payload = req.body?.items ? req.body : loadDefaultYtpMenu();
        const result = importMenuIntoDatabase(db, payload);
        logActivity(db, {
          userId: req.authUser!.id,
          action: 'menu.bulk_import',
          entityType: 'menu',
          details: {
            categoriesCreated: result.categoriesCreated,
            productsCreated: result.productsCreated,
            productsUpdated: result.productsUpdated,
          },
        });
        res.json(result);
      } catch (err) {
        res.status(400).json({
          error: err instanceof Error ? err.message : 'Menu import failed',
        });
      }
    }
  );

  router.get('/products/:id', requireAuth, (req, res) => {
    const id = Number.parseInt(String(req.params.id), 10);
    if (Number.isNaN(id)) {
      res.status(400).json({ error: 'Invalid product id' });
      return;
    }
    const product = getProductById(db, id);
    if (!product) {
      res.status(404).json({ error: 'Product not found' });
      return;
    }
    res.json(product);
  });

  router.post(
    '/products',
    requireAuth,
    requireRole('admin'),
    (req: AuthenticatedRequest, res) => {
      const parsed = productSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid product' });
        return;
      }

      try {
        const created = createProduct(db, parsed.data);
        logActivity(db, {
          userId: req.authUser!.id,
          action: 'product.create',
          entityType: 'product',
          entityId: String(created.id),
          details: { name: created.name, pricePaise: created.sellingPricePaise },
        });
        res.status(201).json(created);
      } catch (err) {
        const msg =
          err instanceof Error && err.message.includes('UNIQUE')
            ? 'Product SKU already exists'
            : 'Failed to create product (verify category exists)';
        res.status(400).json({ error: msg });
      }
    }
  );

  router.patch(
    '/products/:id',
    requireAuth,
    requireRole('admin'),
    (req: AuthenticatedRequest, res) => {
      const id = Number.parseInt(String(req.params.id), 10);
      if (Number.isNaN(id)) {
        res.status(400).json({ error: 'Invalid product id' });
        return;
      }
      const parsed = productSchema.partial().safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid product' });
        return;
      }

      try {
        const updated = updateProduct(db, id, parsed.data);
        if (!updated) {
          res.status(404).json({ error: 'Product not found' });
          return;
        }
        logActivity(db, {
          userId: req.authUser!.id,
          action: 'product.update',
          entityType: 'product',
          entityId: String(updated.id),
          details: { name: updated.name },
        });
        res.json(updated);
      } catch {
        res.status(400).json({ error: 'Failed to update product' });
      }
    }
  );

  router.delete(
    '/products/:id',
    requireAuth,
    requireRole('admin'),
    (req: AuthenticatedRequest, res) => {
      const id = Number.parseInt(String(req.params.id), 10);
      if (Number.isNaN(id)) {
        res.status(400).json({ error: 'Invalid product id' });
        return;
      }

      const deleted = softDeleteProduct(db, id);
      if (!deleted) {
        res.status(404).json({ error: 'Product not found' });
        return;
      }

      logActivity(db, {
        userId: req.authUser!.id,
        action: 'product.delete',
        entityType: 'product',
        entityId: String(id),
      });
      res.json({ ok: true });
    }
  );

  // Local product image upload (base64 data URI -> local file served at /uploads/products/...)
  router.post(
    '/uploads/product-image',
    requireAuth,
    requireRole('admin'),
    (req, res) => {
      const dataUrl = String(req.body?.dataUrl ?? '');
      const match = dataUrl.match(/^data:(image\/[a-zA-Z0-9+.-]+);base64,(.+)$/);
      if (!match) {
        res.status(400).json({ error: 'Invalid image data URL' });
        return;
      }

      const mime = match[1];
      const ext = ALLOWED_IMAGE_MIME[mime];
      if (!ext) {
        res.status(400).json({ error: 'Only PNG, JPEG, and WEBP images are supported' });
        return;
      }

      const buffer = Buffer.from(match[2], 'base64');
      if (buffer.length > 2 * 1024 * 1024) {
        res.status(400).json({ error: 'Image size must be 2 MB or smaller' });
        return;
      }

      const productsDir = path.join(uploadsDir, 'products');
      if (!fs.existsSync(productsDir)) {
        fs.mkdirSync(productsDir, { recursive: true });
      }

      const filename = `${Date.now()}-${crypto.randomBytes(6).toString('hex')}.${ext}`;
      fs.writeFileSync(path.join(productsDir, filename), buffer);

      res.status(201).json({
        imagePath: `/uploads/products/${filename}`,
      });
    }
  );

  return router;
}
