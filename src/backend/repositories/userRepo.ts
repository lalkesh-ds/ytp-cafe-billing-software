import type { SqliteDatabase } from '../db/connection';
import type { UserRecord, UserRole } from '../../shared/types';
import { hashPassword } from '../services/authService';

interface UserRow {
  id: number;
  username: string;
  full_name: string;
  role: UserRole;
  is_active: number;
  last_login_at: string | null;
  created_at: string;
  updated_at: string;
}

function mapUser(row: UserRow): UserRecord {
  return {
    id: row.id,
    username: row.username,
    fullName: row.full_name,
    role: row.role,
    isActive: row.is_active === 1,
    lastLoginAt: row.last_login_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function listUsers(db: SqliteDatabase): UserRecord[] {
  const rows = db
    .prepare(
      'SELECT id, username, full_name, role, is_active, last_login_at, created_at, updated_at FROM users ORDER BY role ASC, full_name ASC'
    )
    .all() as UserRow[];
  return rows.map(mapUser);
}

export function createUser(
  db: SqliteDatabase,
  input: {
    username: string;
    fullName: string;
    role: UserRole;
    password: string;
  }
): UserRecord {
  const passwordHash = hashPassword(input.password);
  const info = db
    .prepare(
      `INSERT INTO users (username, full_name, role, password_hash, is_active)
       VALUES (?, ?, ?, ?, 1)`
    )
    .run(input.username.trim(), input.fullName.trim(), input.role, passwordHash);

  const row = db
    .prepare(
      'SELECT id, username, full_name, role, is_active, last_login_at, created_at, updated_at FROM users WHERE id = ?'
    )
    .get(Number(info.lastInsertRowid)) as UserRow;
  return mapUser(row);
}

export function setUserActiveStatus(
  db: SqliteDatabase,
  userId: number,
  isActive: boolean
): UserRecord | null {
  const info = db
    .prepare(
      "UPDATE users SET is_active = ?, updated_at = datetime('now') WHERE id = ?"
    )
    .run(isActive ? 1 : 0, userId);

  if (info.changes === 0) return null;

  if (!isActive) {
    db.prepare('DELETE FROM sessions WHERE user_id = ?').run(userId);
  }

  const row = db
    .prepare(
      'SELECT id, username, full_name, role, is_active, last_login_at, created_at, updated_at FROM users WHERE id = ?'
    )
    .get(userId) as UserRow | undefined;
  return row ? mapUser(row) : null;
}
