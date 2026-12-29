import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { openDatabase, type SqliteDatabase } from '../../src/backend/db/connection';
import { runMigrations } from '../../src/backend/db/migrator';
import { seedInitialData } from '../../src/backend/db/seed';
import { listCategories } from '../../src/backend/repositories/categoryRepo';
import {
  createProduct,
  getProductById,
  setProductRecipe,
} from '../../src/backend/repositories/productRepo';
import {
  adjustStock,
  createIngredient,
  getLowStockIngredients,
  listIngredients,
} from '../../src/backend/repositories/ingredientRepo';
import {
  cancelOrRefundOrder,
  createOrder,
  markOrderPaymentVerified,
} from '../../src/backend/repositories/orderRepo';

describe('Hybrid Inventory: Recipe Ingredient Deduction & Cancellation Reversal', () => {
  let tempDir: string;
  let db: SqliteDatabase;

  beforeEach(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ytp-cafe-inv-'));
    db = openDatabase(path.join(tempDir, 'inv.db'));
    runMigrations(db);
    seedInitialData(db);
  });

  afterEach(() => {
    db.close();
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  it('deducts recipe ingredients and direct product stock ONLY after payment, and reverses on refund', () => {
    const categories = listCategories(db);
    const hotDrinks = categories[0];
    const packaged = categories[categories.length - 1];

    const milk = createIngredient(db, {
      name: 'Fresh Milk',
      unit: 'ml',
      currentStock: 1000,
      lowStockThreshold: 700,
    });
    const beans = createIngredient(db, {
      name: 'Arabica Beans',
      unit: 'g',
      currentStock: 500,
      lowStockThreshold: 100,
    });
    const cups = createIngredient(db, {
      name: 'Paper Cup 250ml',
      unit: 'pcs',
      currentStock: 50,
      lowStockThreshold: 10,
    });

    const cappuccino = createProduct(db, {
      categoryId: hotDrinks.id,
      name: 'Cappuccino',
      sellingPricePaise: 14000,
      inventoryMode: 'recipe',
    });

    setProductRecipe(db, cappuccino.id, [
      { ingredientId: milk.id, quantityRequired: 180 },
      { ingredientId: beans.id, quantityRequired: 18 },
      { ingredientId: cups.id, quantityRequired: 1 },
    ]);

    const waterBottle = createProduct(db, {
      categoryId: packaged.id,
      name: 'Mineral Water 500ml',
      sellingPricePaise: 2000,
      inventoryMode: 'direct',
      directStockQty: 20,
      lowStockThreshold: 5,
    });

    // 1. Pending UPI order must NOT deduct stock yet
    const pendingOrder = createOrder(db, {
      orderType: 'takeaway',
      paymentMethod: 'upi',
      items: [
        { productId: cappuccino.id, quantity: 2 },
        { productId: waterBottle.id, quantity: 1 },
      ],
      createdByUserId: 1,
    });

    expect(pendingOrder.inventoryDeducted).toBe(false);
    expect(getProductById(db, waterBottle.id)?.directStockQty).toBe(20);
    expect(
      listIngredients(db).find((i) => i.id === milk.id)?.currentStock
    ).toBe(1000);

    // 2. Verify payment -> deducts 360 ml milk, 36 g beans, 2 cups, 1 water bottle
    const paidOrder = markOrderPaymentVerified(db, {
      orderId: pendingOrder.id,
      userId: 1,
      provider: 'cashfree',
      verificationSource: 'api_poll',
      idempotencyKey: 'cf-poll-1',
      gatewayPaymentId: 'cf_pay_001',
    });

    expect(paidOrder.inventoryDeducted).toBe(true);
    expect(getProductById(db, waterBottle.id)?.directStockQty).toBe(19);

    const updatedIngredients = listIngredients(db);
    expect(updatedIngredients.find((i) => i.id === milk.id)?.currentStock).toBe(
      640
    );
    expect(updatedIngredients.find((i) => i.id === beans.id)?.currentStock).toBe(
      464
    );
    expect(updatedIngredients.find((i) => i.id === cups.id)?.currentStock).toBe(
      48
    );

    // Milk dropped to 640 <= 700 threshold -> appears in low stock alert
    const lowStock = getLowStockIngredients(db);
    expect(lowStock.map((i) => i.name)).toContain('Fresh Milk');

    // 3. Refund order -> automatically reverses exact stock back to initial balances
    const refundedOrder = cancelOrRefundOrder(db, {
      orderId: paidOrder.id,
      targetStatus: 'refunded',
      userId: 1,
      reason: 'Customer changed mind',
    });

    expect(refundedOrder.status).toBe('refunded');
    expect(refundedOrder.paymentStatus).toBe('refunded');
    expect(refundedOrder.inventoryDeducted).toBe(false);
    expect(getProductById(db, waterBottle.id)?.directStockQty).toBe(20);

    const restoredIngredients = listIngredients(db);
    expect(
      restoredIngredients.find((i) => i.id === milk.id)?.currentStock
    ).toBe(1000);
    expect(
      restoredIngredients.find((i) => i.id === beans.id)?.currentStock
    ).toBe(500);
    expect(
      restoredIngredients.find((i) => i.id === cups.id)?.currentStock
    ).toBe(50);

    // Manual restock by admin
    const restockMove = adjustStock(db, {
      itemType: 'ingredient',
      itemId: milk.id,
      deltaQty: 2000,
      reason: 'restock',
      notes: 'Morning dairy delivery',
      userId: 1,
    });
    expect(restockMove.balanceAfter).toBe(3000);
  });
});
