import fs from 'node:fs';
import path from 'node:path';
import type { SqliteDatabase } from './connection';

export interface MigrationResult {
  applied: string[];
  alreadyApplied: string[];
}

export function resolveDefaultMigrationsDir(): string {
  const candidates = [
    path.resolve(__dirname, 'migrations'),
    path.resolve(process.cwd(), 'src/backend/db/migrations'),
  ];
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) {
      return candidate;
    }
  }
  return candidates[0];
}

export function runMigrations(
  db: SqliteDatabase,
  migrationsDir: string = resolveDefaultMigrationsDir()
): MigrationResult {
  db.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      applied_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
  `);

  if (!fs.existsSync(migrationsDir)) {
    throw new Error(`Migrations directory not found: ${migrationsDir}`);
  }

  const files = fs
    .readdirSync(migrationsDir)
    .filter((file) => file.endsWith('.sql'))
    .sort((a, b) => a.localeCompare(b));

  const appliedRows = db
    .prepare('SELECT version FROM schema_migrations')
    .all() as Array<{ version: string }>;
  const appliedSet = new Set(appliedRows.map((row) => row.version));

  const result: MigrationResult = {
    applied: [],
    alreadyApplied: [],
  };

  for (const file of files) {
    const version = file.split('_')[0];
    if (appliedSet.has(version)) {
      result.alreadyApplied.push(file);
      continue;
    }

    const sql = fs.readFileSync(path.join(migrationsDir, file), 'utf8');
    const applyOne = db.transaction(() => {
      db.exec(sql);
      db.prepare(
        'INSERT INTO schema_migrations (version, name) VALUES (?, ?)'
      ).run(version, file);
    });

    applyOne();
    result.applied.push(file);
  }

  return result;
}
