import fs from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';

export type SqliteDatabase = Database.Database;

export interface OpenDatabaseOptions {
  /**
   * When true, throws an error instead of silently creating a new empty
   * database file if the path does not already exist.
   */
  mustExist?: boolean;
}

export function openDatabase(
  dbPath: string,
  options: OpenDatabaseOptions = {}
): SqliteDatabase {
  const exists = fs.existsSync(dbPath);
  if (options.mustExist && !exists) {
    throw new Error(
      `SQLite database file not found at expected path: ${dbPath}. Refusing to create an empty database.`
    );
  }

  const dir = path.dirname(dbPath);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }

  const db = new Database(dbPath);
  db.pragma('journal_mode = WAL');
  db.pragma('synchronous = NORMAL');
  db.pragma('foreign_keys = ON');
  db.pragma('busy_timeout = 5000');

  return db;
}
