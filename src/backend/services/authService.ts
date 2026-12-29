import crypto from 'node:crypto';
import type { SqliteDatabase } from '../db/connection';
import type { UserRecord, UserRole } from '../../shared/types';

const SCRYPT_KEYLEN = 64;
const SESSION_TTL_HOURS = 16;

export function hashPassword(plainPassword: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(plainPassword, salt, SCRYPT_KEYLEN);
  return `${salt}:${derived.toString('hex')}`;
}

export function verifyPassword(plainPassword: string, storedHash: string): boolean {
  const parts = storedHash.split(':');
  if (parts.length !== 2) return false;
  const [salt, hexHash] = parts;
  if (!salt || !hexHash) return false;

  const expectedBuffer = Buffer.from(hexHash, 'hex');
  const actualBuffer = crypto.scryptSync(plainPassword, salt, SCRYPT_KEYLEN);
  if (expectedBuffer.length !== actualBuffer.length) return false;

  return crypto.timingSafeEqual(expectedBuffer, actualBuffer);
}

interface UserRow {
  id: number;
  username: string;
  full_name: string;
  role: UserRole;
  password_hash: string;
  is_active: number;
  last_login_at: string | null;
  created_at: string;
  updated_at: string;
}

function mapUserRow(row: UserRow): UserRecord {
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

export interface AuthSessionResult {
  token: string;
  expiresAt: string;
  user: UserRecord;
}

export type AuthFailureReason =
  | 'user_not_found'
  | 'user_inactive'
  | 'invalid_password';

export interface AuthDetailedResult {
  session: AuthSessionResult | null;
  failureReason: AuthFailureReason | null;
}

export function authenticateUserDetailed(
  db: SqliteDatabase,
  username: string,
  password: string
): AuthDetailedResult {
  const row = db
    .prepare('SELECT * FROM users WHERE username = ? LIMIT 1')
    .get(username.trim()) as UserRow | undefined;

  if (!row) {
    return { session: null, failureReason: 'user_not_found' };
  }
  if (row.is_active !== 1) {
    return { session: null, failureReason: 'user_inactive' };
  }
  if (!verifyPassword(password, row.password_hash)) {
    return { session: null, failureReason: 'invalid_password' };
  }

  const token = crypto.randomBytes(32).toString('hex');
  const expiresAt = new Date(
    Date.now() + SESSION_TTL_HOURS * 60 * 60 * 1000
  ).toISOString();

  const tx = db.transaction(() => {
    db.prepare(
      "UPDATE users SET last_login_at = datetime('now'), updated_at = datetime('now') WHERE id = ?"
    ).run(row.id);

    db.prepare(
      'INSERT INTO sessions (token, user_id, expires_at) VALUES (?, ?, ?)'
    ).run(token, row.id, expiresAt);

    db.prepare(
      `INSERT INTO activity_logs (user_id, action, entity_type, entity_id, details_json)
       VALUES (?, 'user.login', 'user', ?, ?)`
    ).run(row.id, String(row.id), JSON.stringify({ username: row.username }));
  });

  tx();

  const refreshed = db
    .prepare('SELECT * FROM users WHERE id = ?')
    .get(row.id) as UserRow;

  return {
    session: {
      token,
      expiresAt,
      user: mapUserRow(refreshed),
    },
    failureReason: null,
  };
}

export function authenticateUser(
  db: SqliteDatabase,
  username: string,
  password: string
): AuthSessionResult | null {
  return authenticateUserDetailed(db, username, password).session;
}

export function validateSessionToken(
  db: SqliteDatabase,
  token: string
): UserRecord | null {
  if (!token) return null;
  const row = db
    .prepare(
      `SELECT u.* FROM sessions s
       JOIN users u ON u.id = s.user_id
       WHERE s.token = ? AND s.expires_at > ? AND u.is_active = 1
       LIMIT 1`
    )
    .get(token, new Date().toISOString()) as UserRow | undefined;

  return row ? mapUserRow(row) : null;
}

export function revokeSessionToken(db: SqliteDatabase, token: string): void {
  db.prepare('DELETE FROM sessions WHERE token = ?').run(token);
}
