import type { SqliteDatabase } from '../db/connection';
import type { Category } from '../../shared/types';

interface CategoryRow {
  id: number;
  name: string;
  description: string | null;
  sort_order: number;
  is_active: number;
  created_at: string;
  updated_at: string;
}

function mapCategory(row: CategoryRow): Category {
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    sortOrder: row.sort_order,
    isActive: row.is_active === 1,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function listCategories(
  db: SqliteDatabase,
  includeInactive = false
): Category[] {
  const query = includeInactive
    ? 'SELECT * FROM categories ORDER BY sort_order ASC, name ASC'
    : 'SELECT * FROM categories WHERE is_active = 1 ORDER BY sort_order ASC, name ASC';

  const rows = db.prepare(query).all() as CategoryRow[];
  return rows.map(mapCategory);
}

export function createCategory(
  db: SqliteDatabase,
  input: {
    name: string;
    description?: string | null;
    sortOrder?: number;
    isActive?: boolean;
  }
): Category {
  const info = db
    .prepare(
      `INSERT INTO categories (name, description, sort_order, is_active)
       VALUES (?, ?, ?, ?)`
    )
    .run(
      input.name.trim(),
      input.description ?? null,
      input.sortOrder ?? 0,
      input.isActive === false ? 0 : 1
    );

  const row = db
    .prepare('SELECT * FROM categories WHERE id = ?')
    .get(Number(info.lastInsertRowid)) as CategoryRow;
  return mapCategory(row);
}

export function updateCategory(
  db: SqliteDatabase,
  id: number,
  input: {
    name?: string;
    description?: string | null;
    sortOrder?: number;
    isActive?: boolean;
  }
): Category | null {
  const existing = db
    .prepare('SELECT * FROM categories WHERE id = ?')
    .get(id) as CategoryRow | undefined;
  if (!existing) return null;

  db.prepare(
    `UPDATE categories
     SET name = ?, description = ?, sort_order = ?, is_active = ?, updated_at = datetime('now')
     WHERE id = ?`
  ).run(
    input.name !== undefined ? input.name.trim() : existing.name,
    input.description !== undefined ? input.description : existing.description,
    input.sortOrder !== undefined ? input.sortOrder : existing.sort_order,
    input.isActive !== undefined ? (input.isActive ? 1 : 0) : existing.is_active,
    id
  );

  const row = db
    .prepare('SELECT * FROM categories WHERE id = ?')
    .get(id) as CategoryRow;
  return mapCategory(row);
}

export function deleteEmptyCategory(
  db: SqliteDatabase,
  id: number
): { deleted: boolean; deactivated: boolean; error?: string } {
  const existing = db
    .prepare('SELECT id FROM categories WHERE id = ?')
    .get(id) as { id: number } | undefined;
  if (!existing) {
    return { deleted: false, deactivated: false, error: 'Category not found' };
  }

  const activeCount = (
    db
      .prepare(
        'SELECT COUNT(*) AS c FROM products WHERE category_id = ? AND is_deleted = 0'
      )
      .get(id) as { c: number }
  ).c;

  if (activeCount > 0) {
    return {
      deleted: false,
      deactivated: false,
      error: `Cannot delete category: ${activeCount} active product(s) still belong to it.`,
    };
  }

  const totalCount = (
    db
      .prepare('SELECT COUNT(*) AS c FROM products WHERE category_id = ?')
      .get(id) as { c: number }
  ).c;

  if (totalCount > 0) {
    // Only soft-deleted products reference this category — hide it safely to preserve history
    db.prepare(
      "UPDATE categories SET is_active = 0, updated_at = datetime('now') WHERE id = ?"
    ).run(id);
    return { deleted: false, deactivated: true };
  }

  db.prepare('DELETE FROM categories WHERE id = ?').run(id);
  return { deleted: true, deactivated: false };
}
