import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { openDatabase } from '../../src/backend/db/connection';
import { runMigrations } from '../../src/backend/db/migrator';
import { seedInitialData } from '../../src/backend/db/seed';
import { getSettings } from '../../src/backend/repositories/settingsRepo';
import { listCategories } from '../../src/backend/repositories/categoryRepo';
import {
  authenticateUser,
  revokeSessionToken,
  validateSessionToken,
} from '../../src/backend/services/authService';
import {
  createDatabaseBackup,
  verifyBackupFile,
} from '../../src/backend/repositories/backupRepo';

function createTempDbPath(): { dir: string; dbPath: string } {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ytp-cafe-test-'));
  return { dir, dbPath: path.join(dir, 'test.db') };
}

describe('SQLite Migrations, Seeding, Auth & Backup', () => {
  it('applies migrations idempotently and enables WAL & foreign keys', () => {
    const { dir, dbPath } = createTempDbPath();
    const db = openDatabase(dbPath);
    try {
      const firstRun = runMigrations(db);
      expect(firstRun.applied).toEqual([
        '001_initial_schema.sql',
        '002_smart_search_fields.sql',
      ]);
      expect(firstRun.alreadyApplied).toEqual([]);

      const secondRun = runMigrations(db);
      expect(secondRun.applied).toEqual([]);
      expect(secondRun.alreadyApplied).toEqual([
        '001_initial_schema.sql',
        '002_smart_search_fields.sql',
      ]);

      expect(db.pragma('journal_mode', { simple: true })).toBe('wal');
      expect(db.pragma('foreign_keys', { simple: true })).toBe(1);
    } finally {
      db.close();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('seeds non-GST default settings, default categories, and authenticates Admin', () => {
    const { dir, dbPath } = createTempDbPath();
    const db = openDatabase(dbPath);
    try {
      runMigrations(db);
      seedInitialData(db, { defaultAdminPassword: 'TestAdminPassword!1' });
      seedInitialData(db, { defaultAdminPassword: 'TestAdminPassword!1' }); // idempotent

      const settings = getSettings(db);
      expect(settings.gstEnabled).toBe(false);
      expect(settings.printerInterface).toBe('windows_spooler');
      expect(settings.printerPaperWidthMm).toBe(80);

      const categories = listCategories(db);
      expect(categories.length).toBeGreaterThanOrEqual(5);

      expect(authenticateUser(db, 'admin', 'wrong-password')).toBeNull();

      const session = authenticateUser(db, 'admin', 'TestAdminPassword!1');
      expect(session).not.toBeNull();
      expect(session!.user.role).toBe('admin');

      const validated = validateSessionToken(db, session!.token);
      expect(validated?.username).toBe('admin');

      revokeSessionToken(db, session!.token);
      expect(validateSessionToken(db, session!.token)).toBeNull();
    } finally {
      db.close();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('creates an online SQLite backup and passes integrity verification', async () => {
    const { dir, dbPath } = createTempDbPath();
    const backupDir = path.join(dir, 'backups');
    const db = openDatabase(dbPath);
    try {
      runMigrations(db);
      seedInitialData(db);

      const log = await createDatabaseBackup(db, {
        targetDir: backupDir,
        backupType: 'manual_local',
      });

      expect(log.status).toBe('success');
      expect(log.fileSizeBytes).toBeGreaterThan(0);
      expect(log.checksumSha256).toHaveLength(64);
      expect(fs.existsSync(log.filePath)).toBe(true);

      const verification = verifyBackupFile(log.filePath);
      expect(verification).toEqual({ valid: true });
    } finally {
      db.close();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
