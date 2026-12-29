import { app, BrowserWindow, dialog, ipcMain, shell } from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import type http from 'node:http';
import dotenv from 'dotenv';
import { resolveAppConfig } from '../src/backend/config/env';
import { openDatabase, type SqliteDatabase } from '../src/backend/db/connection';
import { runMigrations } from '../src/backend/db/migrator';
import { seedInitialData } from '../src/backend/db/seed';
import {
  getSupabaseAdminClient,
  isSupabaseConfigured,
} from '../src/backend/db/supabaseClient';
import { startApiServer } from '../src/backend/server';
import { startSupabaseApiServer } from '../src/backend/supabaseServer';
import {
  createDatabaseBackup,
  hasDailyBackupForToday,
} from '../src/backend/repositories/backupRepo';
import { getSettings } from '../src/backend/repositories/settingsRepo';
import {
  collectDatabaseDiagnostics,
  resolvePortableDbLocation,
} from '../src/backend/services/dbDiagnostics';

let mainWindow: BrowserWindow | null = null;
let db: SqliteDatabase | null = null;
let apiServer: http.Server | null = null;
let activeApiPort = 47821;

function createMainWindow(): void {
  mainWindow = new BrowserWindow({
    width: 1366,
    height: 840,
    minWidth: 1024,
    minHeight: 700,
    title: 'YTP Cafe POS',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  const devUrl = process.env.VITE_DEV_SERVER_URL;
  if (devUrl) {
    void mainWindow.loadURL(devUrl);
  } else {
    void mainWindow.loadFile(path.resolve(__dirname, '../../dist/index.html'));
  }

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

app.whenReady().then(async () => {
  const userDataDir = app.getPath('userData');
  const appRoot = app.getAppPath();
  const exeDir = path.dirname(app.getPath('exe'));

  // Load .env from exe directory first (portable USB/installed PC), then userDataDir, appRoot, cwd
  for (const candidate of [
    path.join(exeDir, '.env'),
    path.join(userDataDir, '.env'),
    path.join(appRoot, '.env'),
    path.join(process.cwd(), '.env'),
  ]) {
    if (fs.existsSync(candidate)) {
      dotenv.config({ path: candidate, override: false });
    }
  }

  const config = resolveAppConfig({
    backupDir: path.join(userDataDir, 'backups'),
  });

  if (isSupabaseConfigured()) {
    try {
      const supabase = getSupabaseAdminClient();
      const { error } = await supabase.from('cafe_settings').select('id').eq('id', 1).maybeSingle();
      if (error) {
        throw new Error(`Supabase connection check failed: ${error.message}`);
      }

      const started = await startSupabaseApiServer(supabase, config.apiPort, {
        uploadsDir: path.join(userDataDir, 'uploads'),
      });
      apiServer = started.server;
      activeApiPort = started.port;
      console.info(`[db] Connected to primary Supabase database on port ${activeApiPort}`);

      ipcMain.handle('app:get-api-base-url', () => `http://127.0.0.1:${activeApiPort}`);
      ipcMain.handle('app:get-db-diagnostics', () => ({
        dbPath: 'supabase://doefvpazqfudrnqkktov',
        resolutionSource: 'supabase_cloud',
        exists: true,
        connectionOk: true,
      }));
      ipcMain.handle('app:open-external', async (_event, url: string) => {
        if (url.startsWith('https://wa.me/') || url.startsWith('https://api.whatsapp.com/')) {
          await shell.openExternal(url);
          return true;
        }
        return false;
      });

      createMainWindow();
      return;
    } catch (err) {
      dialog.showErrorBox(
        'YTP Cafe POS — Supabase Connection Error',
        `${err instanceof Error ? err.message : String(err)}\n\nPlease verify internet connectivity and SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY in your .env file. The app will NOT silently fall back to an old local database.`
      );
      app.quit();
      return;
    }
  }

  const resolvedLocation = resolvePortableDbLocation({
    isPackaged: app.isPackaged,
    appRoot,
    exeDir,
    userDataDir,
    envDbPath: process.env.POS_DB_PATH,
    envBackupDir: process.env.POS_BACKUP_DIR,
  });

  const sqliteConfig = resolveAppConfig({
    dbPath: resolvedLocation.dbPath,
    backupDir: resolvedLocation.backupDir,
  });

  if (!resolvedLocation.exists) {
    console.warn(
      `[db] No existing SQLite database found at "${sqliteConfig.dbPath}" (source=${resolvedLocation.source}). Initializing a fresh database.`
    );
  }

  db = openDatabase(sqliteConfig.dbPath);
  const migrationsDir = path.join(
    appRoot,
    'src',
    'backend',
    'db',
    'migrations'
  );
  runMigrations(db, migrationsDir);
  seedInitialData(db, { defaultAdminPassword: sqliteConfig.defaultAdminPassword });

  const startupDiagnostics = collectDatabaseDiagnostics(
    db,
    sqliteConfig.dbPath,
    resolvedLocation.source
  );
  console.info('[db] Diagnostics:', JSON.stringify(startupDiagnostics));

  const started = await startApiServer(db, sqliteConfig.apiPort, {
    uploadsDir: path.join(
      resolvedLocation.source === 'portable_app_dir' ? exeDir : userDataDir,
      'uploads'
    ),
    backupDir: sqliteConfig.backupDir,
    dbPath: sqliteConfig.dbPath,
    dbResolutionSource: resolvedLocation.source,
  });

  // Automatic daily local SQLite backup on app startup
  const currentSettings = getSettings(db);
  if (currentSettings.backupAutoDaily && !hasDailyBackupForToday(db)) {
    void createDatabaseBackup(db, {
      targetDir: currentSettings.backupDirPath || sqliteConfig.backupDir,
      backupType: 'auto_daily',
      retentionDays: currentSettings.backupRetentionDays,
    }).catch((err) => {
      console.error('Auto daily backup failed:', err);
    });
  }
  apiServer = started.server;
  activeApiPort = started.port;

  ipcMain.handle('app:get-api-base-url', () => `http://127.0.0.1:${activeApiPort}`);
  ipcMain.handle('app:get-db-diagnostics', () =>
    db
      ? collectDatabaseDiagnostics(db, sqliteConfig.dbPath, resolvedLocation.source)
      : null
  );
  ipcMain.handle('app:open-external', async (_event, url: string) => {
    if (url.startsWith('https://wa.me/') || url.startsWith('https://api.whatsapp.com/')) {
      await shell.openExternal(url);
      return true;
    }
    return false;
  });

  createMainWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createMainWindow();
    }
  });
});

app.on('window-all-closed', () => {
  if (apiServer) {
    apiServer.close();
    apiServer = null;
  }
  if (db) {
    db.close();
    db = null;
  }
  if (process.platform !== 'darwin') {
    app.quit();
  }
});
