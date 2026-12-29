import fs from 'node:fs';
import path from 'node:path';
import type { SqliteDatabase } from '../db/connection';

export type DbResolutionSource =
  | 'env_override'
  | 'portable_app_dir'
  | 'user_data_dir'
  | 'project_root_default';

export interface ResolvedDbLocation {
  dbPath: string;
  backupDir: string;
  source: DbResolutionSource;
  exists: boolean;
}

export interface DatabaseDiagnostics {
  dbPath: string;
  resolutionSource: DbResolutionSource;
  exists: boolean;
  fileSizeBytes: number;
  connectionOk: boolean;
  usersTableExists: boolean;
  userCount: number;
  activeUserCount: number;
  orderCount: number;
  error?: string;
}

/**
 * Resolves the SQLite database location deterministically without depending on
 * an unpredictable process.cwd().
 *
 * Priority order:
 * 1. Explicit POS_DB_PATH environment variable (resolved relative to appRoot).
 * 2. Portable DB located next to the executable/app (<portableBaseDir>/data/ytp-cafe.db)
 *    if that file already exists — ideal for USB pendrive / folder transfers.
 * 3. Installed Windows AppData DB (<userDataDir>/data/ytp-cafe.db) when packaged
 *    and that file already exists.
 * 4. Default location (<userDataDir>/data/ytp-cafe.db when packaged, else
 *    <appRoot>/data/ytp-cafe.db).
 */
export function resolvePortableDbLocation(options: {
  isPackaged: boolean;
  appRoot: string;
  exeDir: string;
  userDataDir: string;
  envDbPath?: string;
  envBackupDir?: string;
}): ResolvedDbLocation {
  const { isPackaged, appRoot, exeDir, userDataDir, envDbPath, envBackupDir } =
    options;

  if (envDbPath && envDbPath.trim().length > 0) {
    const resolved = path.isAbsolute(envDbPath)
      ? envDbPath
      : path.resolve(appRoot, envDbPath);
    return {
      dbPath: resolved,
      backupDir: envBackupDir
        ? path.isAbsolute(envBackupDir)
          ? envBackupDir
          : path.resolve(appRoot, envBackupDir)
        : path.join(path.dirname(path.dirname(resolved)), 'backups'),
      source: 'env_override',
      exists: fs.existsSync(resolved),
    };
  }

  // Check portable database co-located beside the exe or project root
  const portableBase = isPackaged ? exeDir : appRoot;
  const portableDbPath = path.join(portableBase, 'data', 'ytp-cafe.db');
  const portableExists = fs.existsSync(portableDbPath);

  if (portableExists) {
    return {
      dbPath: portableDbPath,
      backupDir: envBackupDir
        ? path.resolve(portableBase, envBackupDir)
        : path.join(portableBase, 'backups'),
      source: isPackaged ? 'portable_app_dir' : 'project_root_default',
      exists: true,
    };
  }

  if (isPackaged) {
    const userDataDbPath = path.join(userDataDir, 'data', 'ytp-cafe.db');
    return {
      dbPath: userDataDbPath,
      backupDir: envBackupDir
        ? path.resolve(userDataDir, envBackupDir)
        : path.join(userDataDir, 'backups'),
      source: 'user_data_dir',
      exists: fs.existsSync(userDataDbPath),
    };
  }

  return {
    dbPath: portableDbPath,
    backupDir: envBackupDir
      ? path.resolve(appRoot, envBackupDir)
      : path.join(appRoot, 'backups'),
    source: 'project_root_default',
    exists: false,
  };
}

/**
 * Inspects an open SQLite database and returns safe diagnostic metadata.
 * Never exposes usernames, passwords, password hashes, or API secrets.
 */
export function collectDatabaseDiagnostics(
  db: SqliteDatabase,
  dbPath: string,
  resolutionSource: DbResolutionSource = 'project_root_default'
): DatabaseDiagnostics {
  const exists = fs.existsSync(dbPath);
  const fileSizeBytes = exists ? fs.statSync(dbPath).size : 0;

  try {
    db.prepare('SELECT 1').get();

    const usersTableRow = db
      .prepare(
        "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'users'"
      )
      .get();
    const usersTableExists = Boolean(usersTableRow);

    let userCount = 0;
    let activeUserCount = 0;
    if (usersTableExists) {
      userCount = (
        db.prepare('SELECT COUNT(*) AS c FROM users').get() as { c: number }
      ).c;
      activeUserCount = (
        db
          .prepare('SELECT COUNT(*) AS c FROM users WHERE is_active = 1')
          .get() as { c: number }
      ).c;
    }

    const ordersTableRow = db
      .prepare(
        "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'orders'"
      )
      .get();
    const orderCount = ordersTableRow
      ? (db.prepare('SELECT COUNT(*) AS c FROM orders').get() as { c: number }).c
      : 0;

    return {
      dbPath,
      resolutionSource,
      exists,
      fileSizeBytes,
      connectionOk: true,
      usersTableExists,
      userCount,
      activeUserCount,
      orderCount,
    };
  } catch (err) {
    return {
      dbPath,
      resolutionSource,
      exists,
      fileSizeBytes,
      connectionOk: false,
      usersTableExists: false,
      userCount: 0,
      activeUserCount: 0,
      orderCount: 0,
      error: err instanceof Error ? err.message : 'Database diagnostic check failed',
    };
  }
}
