import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { openDatabase, type SqliteDatabase } from '../../src/backend/db/connection';
import { runMigrations } from '../../src/backend/db/migrator';
import { seedInitialData } from '../../src/backend/db/seed';
import {
  importMenuIntoDatabase,
  loadDefaultYtpMenu,
} from '../../src/backend/services/menuImportService';
import { listCategories } from '../../src/backend/repositories/categoryRepo';
import { createProduct, listProducts } from '../../src/backend/repositories/productRepo';
import { smartSearchProducts } from '../../src/shared/smartSearch';

describe('Smart Search Engine & Complete YTP Cafe Menu Import', () => {
  let tempDir: string;
  let db: SqliteDatabase;

  beforeEach(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ytp-cafe-menu-'));
    db = openDatabase(path.join(tempDir, 'menu.db'));
    runMigrations(db);
    seedInitialData(db);
  });

  afterEach(() => {
    db.close();
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  it('imports all 226 menu items across 16 categories idempotently with exact prices and zero duplicates', () => {
    const menu = loadDefaultYtpMenu();
    const first = importMenuIntoDatabase(db, menu);
    expect(first.productsCreated).toBe(226);
    expect(first.categoriesCreated).toBe(16);
    expect(first.productsSkipped).toBe(0);

    // Re-running import must NOT create duplicates
    const second = importMenuIntoDatabase(db, menu);
    expect(second.productsCreated).toBe(0);
    expect(second.productsUpdated).toBe(226);

    const products = listProducts(db);
    expect(products).toHaveLength(226);

    // Spot-check exact prices from uploaded menu photos
    const byName = new Map(products.map((p) => [p.name, p.sellingPricePaise]));
    expect(byName.get('Masala Tea')).toBe(2500);
    expect(byName.get('Simple Cold Coffee')).toBe(6900);
    expect(byName.get('Peri Peri Fries')).toBe(9900);
    expect(byName.get('Margherita Pizza (Regular)')).toBe(15900);
    expect(byName.get('Margherita Pizza (Premium)')).toBe(23900);
    expect(byName.get('CCC Special 6-Senses Pizza')).toBe(32900);
    expect(byName.get('Simply Burger (Aloo Tikki)')).toBe(7900);
    expect(byName.get('Simply Burger (Veg Tikki)')).toBe(8900);
    expect(byName.get('Veg Momos (Half - 5 pcs)')).toBe(7900);
    expect(byName.get('Veg Momos (Full - 10 pcs)')).toBe(14900);
    expect(byName.get('Dessert Platter')).toBe(24900);
    expect(byName.get('Sweet Corn Soup')).toBe(7900);
    expect(byName.get('Combo: 2 Masala Tea + 1 Veg Maggi')).toBe(9900);
  });

  it('handles partial, reversed word-order, case-insensitive, alias, fuzzy typo, and category searches', () => {
    const menu = loadDefaultYtpMenu();
    importMenuIntoDatabase(db, menu);

    const cats = listCategories(db);
    const catMap = new Map(cats.map((c) => [c.id, c.name]));

    // Also add "Patties Tandoori" to explicitly test word-order reversal requirement
    createProduct(db, {
      categoryId: cats[0].id,
      name: 'Patties Tandoori',
      sellingPricePaise: 5000,
      aliases: ['Tandoori Patties', 'Tandoori Patty'],
      searchKeywords: 'tandoori patties patty',
    });

    const products = listProducts(db);

    // 1. Search "Peri Peri"
    const periResults = smartSearchProducts(products, 'Peri Peri', catMap);
    expect(periResults.length).toBeGreaterThanOrEqual(8);
    expect(periResults.map((r) => r.product.name)).toEqual(
      expect.arrayContaining(['Peri Peri Fries', 'Peri Peri Maggi', 'Peri Peri Sandwich'])
    );

    // 2. Reversed word order: "Tandoori Patties" matches "Patties Tandoori"
    const pattiesRes = smartSearchProducts(products, 'Tandoori Patties', catMap);
    expect(pattiesRes[0].product.name).toBe('Patties Tandoori');

    // 3. Reversed word order: "Coffee Cold" matches Cold Coffee items
    const coldCoffeeRes = smartSearchProducts(products, 'COFFEE cold', catMap);
    expect(coldCoffeeRes.length).toBeGreaterThanOrEqual(4);
    expect(coldCoffeeRes[0].product.name).toContain('Cold Coffee');

    // 4. Typo tolerant: "Peri Piri" finds Peri Peri products
    const piriRes = smartSearchProducts(products, 'Peri Piri', catMap);
    expect(piriRes.map((r) => r.product.name)).toContain('Peri Peri Fries');

    // 5. Typo tolerant: "Sandwitch" finds Sandwich products
    const sandwichTypoRes = smartSearchProducts(products, 'Sandwitch', catMap);
    expect(sandwichTypoRes.length).toBeGreaterThanOrEqual(10);

    // 6. Typo tolerant: "Chesse" finds Cheese products
    const cheeseTypoRes = smartSearchProducts(products, 'Chesse', catMap);
    expect(cheeseTypoRes.length).toBeGreaterThanOrEqual(5);

    // 7. Category search: "Momos" returns all 11 momos items
    const momosRes = smartSearchProducts(products, 'Momos', catMap);
    expect(momosRes.length).toBeGreaterThanOrEqual(11);

    // 8. Unrelated query returns empty
    const unrelatedRes = smartSearchProducts(products, 'zxqvwplm', catMap);
    expect(unrelatedRes).toHaveLength(0);
  });
});
