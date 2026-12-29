import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type http from 'node:http';
import { afterEach, describe, expect, it } from 'vitest';
import { openDatabase, type SqliteDatabase } from '../../src/backend/db/connection';
import { runMigrations } from '../../src/backend/db/migrator';
import { seedInitialData } from '../../src/backend/db/seed';
import { createUser, setUserActiveStatus } from '../../src/backend/repositories/userRepo';
import { authenticateUserDetailed } from '../../src/backend/services/authService';
import {
  collectDatabaseDiagnostics,
  resolvePortableDbLocation,
  type DatabaseDiagnostics,
} from '../../src/backend/services/dbDiagnostics';
import { startApiServer } from '../../src/backend/server';

describe('Cross-Laptop SQLite Portability, Auth Failure Diagnostics & Safety Guards', () => {
  const tempDirs: string[] = [];
  const openDbs: SqliteDatabase[] = [];
  const servers: http.Server[] = [];

  function makeTempDir(prefix: string): string {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
    tempDirs.push(dir);
    return dir;
  }

  afterEach(async () => {
    for (const s of servers.splice(0)) {
      await new Promise<void>((resolve) => s.close(() => resolve()));
    }
    for (const db of openDbs.splice(0)) {
      try {
        db.close();
      } catch {
        // already closed
      }
    }
    for (const dir of tempDirs.splice(0)) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('refuses to silently create an empty database when mustExist is true', () => {
    const missingDir = makeTempDir('ytp-missing-db-');
    const missingPath = path.join(missingDir, 'data', 'ytp-cafe.db');

    expect(() => openDatabase(missingPath, { mustExist: true })).toThrow(
      /SQLite database file not found/
    );
    expect(fs.existsSync(missingPath)).toBe(false);
  });

  it('prefers portable <exeDir>/data/ytp-cafe.db over AppData when transferring via USB pendrive', () => {
    const laptop2ExeDir = makeTempDir('ytp-l2-exe-');
    const laptop2UserData = makeTempDir('ytp-l2-appdata-');

    // Before portable DB exists: packaged mode uses AppData userDataDir
    const withoutPortable = resolvePortableDbLocation({
      isPackaged: true,
      appRoot: path.join(laptop2ExeDir, 'resources', 'app'),
      exeDir: laptop2ExeDir,
      userDataDir: laptop2UserData,
    });
    expect(withoutPortable.source).toBe('user_data_dir');
    expect(withoutPortable.dbPath).toBe(
      path.join(laptop2UserData, 'data', 'ytp-cafe.db')
    );

    // After copying portable data/ytp-cafe.db beside exe: MUST pick portable DB!
    const portableDbDir = path.join(laptop2ExeDir, 'data');
    fs.mkdirSync(portableDbDir, { recursive: true });
    const portableDbPath = path.join(portableDbDir, 'ytp-cafe.db');
    fs.writeFileSync(portableDbPath, '');

    const withPortable = resolvePortableDbLocation({
      isPackaged: true,
      appRoot: path.join(laptop2ExeDir, 'resources', 'app'),
      exeDir: laptop2ExeDir,
      userDataDir: laptop2UserData,
    });
    expect(withPortable.source).toBe('portable_app_dir');
    expect(withPortable.dbPath).toBe(portableDbPath);
    expect(withPortable.exists).toBe(true);
  });

  it('authenticates existing owner and staff accounts identically after copying DB to Laptop 2 and restarting', () => {
    // --- Laptop 1: create DB with owner + staff + inactive account ---
    const laptop1Dir = makeTempDir('ytp-laptop1-');
    const l1DbPath = path.join(laptop1Dir, 'data', 'ytp-cafe.db');
    const db1 = openDatabase(l1DbPath);
    openDbs.push(db1);
    runMigrations(db1);
    seedInitialData(db1, { defaultAdminPassword: 'OwnerSecret@2027' });

    createUser(db1, {
      username: 'cashier1',
      fullName: 'Counter Staff',
      role: 'staff',
      password: 'StaffSecret@2027',
    });
    const inactive = createUser(db1, {
      username: 'exstaff',
      fullName: 'Former Staff',
      role: 'staff',
      password: 'OldPassword@1',
    });
    setUserActiveStatus(db1, inactive.id, false);
    db1.close();

    // --- Simulate USB copy to Laptop 2 (different folder & userData dir) ---
    const laptop2ExeDir = makeTempDir('ytp-laptop2-');
    const laptop2UserData = makeTempDir('ytp-laptop2-appdata-');
    const l2DataDir = path.join(laptop2ExeDir, 'data');
    fs.mkdirSync(l2DataDir, { recursive: true });
    const l2DbPath = path.join(l2DataDir, 'ytp-cafe.db');
    fs.copyFileSync(l1DbPath, l2DbPath);

    // Resolve path on Laptop 2
    const resolved = resolvePortableDbLocation({
      isPackaged: true,
      appRoot: path.join(laptop2ExeDir, 'resources', 'app'),
      exeDir: laptop2ExeDir,
      userDataDir: laptop2UserData,
    });
    expect(resolved.dbPath).toBe(l2DbPath);
    expect(resolved.source).toBe('portable_app_dir');

    // Open copied DB with mustExist (ensuring no accidental empty DB creation)
    const db2 = openDatabase(resolved.dbPath, { mustExist: true });
    openDbs.push(db2);

    // Owner login works on Laptop 2
    const ownerAuth = authenticateUserDetailed(db2, 'admin', 'OwnerSecret@2027');
    expect(ownerAuth.failureReason).toBeNull();
    expect(ownerAuth.session?.user.role).toBe('admin');

    // Staff login works on Laptop 2
    const staffAuth = authenticateUserDetailed(db2, 'cashier1', 'StaffSecret@2027');
    expect(staffAuth.failureReason).toBeNull();
    expect(staffAuth.session?.user.role).toBe('staff');

    // Distinct failure reasons without leaking secrets
    expect(
      authenticateUserDetailed(db2, 'ghost_user', 'anything').failureReason
    ).toBe('user_not_found');
    expect(
      authenticateUserDetailed(db2, 'exstaff', 'OldPassword@1').failureReason
    ).toBe('user_inactive');
    expect(
      authenticateUserDetailed(db2, 'admin', 'WrongPass!').failureReason
    ).toBe('invalid_password');

    // Verify no duplicate DB was created in Laptop 2 AppData
    expect(
      fs.existsSync(path.join(laptop2UserData, 'data', 'ytp-cafe.db'))
    ).toBe(false);

    // Persistence check after simulated restart
    db2.close();
    const db2Restart = openDatabase(resolved.dbPath, { mustExist: true });
    openDbs.push(db2Restart);
    expect(
      authenticateUserDetailed(db2Restart, 'admin', 'OwnerSecret@2027')
        .failureReason
    ).toBeNull();
    expect(
      collectDatabaseDiagnostics(db2Restart, resolved.dbPath, resolved.source)
        .userCount
    ).toBe(3);
  });

  it('exposes safe diagnostic metadata via GET /api/diagnostics/db without exposing secrets', async () => {
    const dir = makeTempDir('ytp-diag-api-');
    const dbPath = path.join(dir, 'data', 'ytp-cafe.db');
    const db = openDatabase(dbPath);
    openDbs.push(db);
    runMigrations(db);
    seedInitialData(db, { defaultAdminPassword: 'SuperSecretValue!1' });

    const started = await startApiServer(db, 0, {
      dbPath,
      dbResolutionSource: 'portable_app_dir',
    });
    servers.push(started.server);
    const baseUrl = `http://127.0.0.1:${started.port}`;

    const res = await fetch(`${baseUrl}/api/diagnostics/db`);
    expect(res.status).toBe(200);
    const rawText = await res.text();
    const diag = JSON.parse(rawText) as DatabaseDiagnostics;

    expect(diag.dbPath).toBe(dbPath);
    expect(diag.resolutionSource).toBe('portable_app_dir');
    expect(diag.exists).toBe(true);
    expect(diag.fileSizeBytes).toBeGreaterThan(0);
    expect(diag.connectionOk).toBe(true);
    expect(diag.usersTableExists).toBe(true);
    expect(diag.userCount).toBe(1);
    expect(diag.activeUserCount).toBe(1);
    expect(rawText).not.toContain('SuperSecretValue');
    expect(rawText).not.toContain('password_hash');
  });
});
