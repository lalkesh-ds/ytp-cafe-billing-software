import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';
import type { SqliteDatabase } from '../db/connection';
import type { BackupLog, BackupType } from '../../shared/types';

function computeSha256(filePath: string): string {
  const hash = crypto.createHash('sha256');
  const data = fs.readFileSync(filePath);
  hash.update(data);
  return hash.digest('hex');
}

export async function createDatabaseBackup(
  db: SqliteDatabase,
  options: {
    targetDir: string;
    backupType: BackupType;
    userId?: number | null;
    retentionDays?: number;
  }
): Promise<BackupLog> {
  if (!fs.existsSync(options.targetDir)) {
    fs.mkdirSync(options.targetDir, { recursive: true });
  }

  const stamp = new Date()
    .toISOString()
    .replace(/[:.]/g, '-')
    .replace('T', '_')
    .slice(0, 19);
  const fileName = `ytp-cafe-${options.backupType}-${stamp}.db`;
  const targetPath = path.join(options.targetDir, fileName);

  await db.backup(targetPath);

  const stats = fs.statSync(targetPath);
  const checksum = computeSha256(targetPath);

  const info = db
    .prepare(
      `INSERT INTO backup_logs (
        backup_type, file_path, file_size_bytes, checksum_sha256, status, created_by_user_id
      ) VALUES (?, ?, ?, ?, 'success', ?)`
    )
    .run(
      options.backupType,
      targetPath,
      stats.size,
      checksum,
      options.userId ?? null
    );

  db.prepare(
    "UPDATE cafe_settings SET last_backup_at = datetime('now'), updated_at = datetime('now') WHERE id = 1"
  ).run();

  if (options.backupType === 'auto_daily' && options.retentionDays) {
    pruneOldAutoBackups(options.targetDir, options.retentionDays);
  }

  const row = db
    .prepare('SELECT * FROM backup_logs WHERE id = ?')
    .get(Number(info.lastInsertRowid)) as {
    id: number;
    backup_type: BackupType;
    file_path: string;
    file_size_bytes: number;
    checksum_sha256: string;
    status: 'success' | 'failed';
    error_message: string | null;
    created_by_user_id: number | null;
    created_at: string;
  };

  return {
    id: row.id,
    backupType: row.backup_type,
    filePath: row.file_path,
    fileSizeBytes: row.file_size_bytes,
    checksumSha256: row.checksum_sha256,
    status: row.status,
    errorMessage: row.error_message,
    createdByUserId: row.created_by_user_id,
    createdAt: row.created_at,
  };
}

export function verifyBackupFile(backupFilePath: string): {
  valid: boolean;
  error?: string;
} {
  if (!fs.existsSync(backupFilePath)) {
    return { valid: false, error: 'Backup file does not exist' };
  }
  try {
    const testDb = new Database(backupFilePath, { readonly: true });
    const integrity = testDb.pragma('integrity_check', { simple: true });
    const hasOrdersTable = testDb
      .prepare(
        "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'orders'"
      )
      .get();
    testDb.close();

    if (integrity !== 'ok') {
      return { valid: false, error: `SQLite integrity_check failed: ${integrity}` };
    }
    if (!hasOrdersTable) {
      return { valid: false, error: 'Not a valid YTP Cafe POS backup database' };
    }
    return { valid: true };
  } catch (err) {
    return {
      valid: false,
      error: err instanceof Error ? err.message : 'Failed to inspect backup file',
    };
  }
}

export function listBackupLogs(
  db: SqliteDatabase,
  limit = 50
): BackupLog[] {
  const rows = db
    .prepare('SELECT * FROM backup_logs ORDER BY id DESC LIMIT ?')
    .all(limit) as Array<{
    id: number;
    backup_type: BackupType;
    file_path: string;
    file_size_bytes: number;
    checksum_sha256: string;
    status: 'success' | 'failed';
    error_message: string | null;
    created_by_user_id: number | null;
    created_at: string;
  }>;

  return rows.map((row) => ({
    id: row.id,
    backupType: row.backup_type,
    filePath: row.file_path,
    fileSizeBytes: row.file_size_bytes,
    checksumSha256: row.checksum_sha256,
    status: row.status,
    errorMessage: row.error_message,
    createdByUserId: row.created_by_user_id,
    createdAt: row.created_at,
  }));
}

export function restoreDatabaseFromBackup(
  activeDb: SqliteDatabase,
  backupFilePath: string
): { restoredTables: number } {
  const check = verifyBackupFile(backupFilePath);
  if (!check.valid) {
    throw new Error(check.error ?? 'Backup verification failed');
  }

  const sourceDb = new Database(backupFilePath, { readonly: true });
  try {
    const tables = sourceDb
      .prepare(
        `SELECT name FROM sqlite_master
         WHERE type = 'table'
           AND name NOT LIKE 'sqlite_%'
           AND name != 'schema_migrations'
           AND name != 'sessions'`
      )
      .all() as Array<{ name: string }>;

    const restoreTx = activeDb.transaction(() => {
      for (const { name } of tables) {
        const destExists = activeDb
          .prepare(
            "SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?"
          )
          .get(name);
        if (!destExists) continue;

        const rows = sourceDb
          .prepare(`SELECT * FROM "${name}"`)
          .all() as Array<Record<string, unknown>>;
        activeDb.prepare(`DELETE FROM "${name}"`).run();

        if (rows.length === 0) continue;
        const cols = Object.keys(rows[0]);
        const colList = cols.map((c) => `"${c}"`).join(', ');
        const placeholders = cols.map(() => '?').join(', ');
        const insert = activeDb.prepare(
          `INSERT INTO "${name}" (${colList}) VALUES (${placeholders})`
        );
        for (const row of rows) {
          insert.run(...cols.map((c) => row[c]));
        }
      }
    });

    activeDb.pragma('foreign_keys = OFF');
    try {
      restoreTx();
    } finally {
      activeDb.pragma('foreign_keys = ON');
    }
    return { restoredTables: tables.length };
  } finally {
    sourceDb.close();
  }
}

export function hasDailyBackupForToday(db: SqliteDatabase): boolean {
  const row = db
    .prepare(
      `SELECT id FROM backup_logs
       WHERE backup_type = 'auto_daily'
         AND status = 'success'
         AND date(created_at, 'localtime') = date('now', 'localtime')
       LIMIT 1`
    )
    .get();
  return Boolean(row);
}

export function pruneOldAutoBackups(
  targetDir: string,
  retentionDays: number
): void {
  if (!fs.existsSync(targetDir)) return;
  const cutoffMs = Date.now() - retentionDays * 24 * 60 * 60 * 1000;
  for (const file of fs.readdirSync(targetDir)) {
    if (!file.startsWith('ytp-cafe-auto_daily-') || !file.endsWith('.db')) {
      continue;
    }
    const fullPath = path.join(targetDir, file);
    const stat = fs.statSync(fullPath);
    if (stat.mtimeMs < cutoffMs) {
      fs.unlinkSync(fullPath);
    }
  }
}
