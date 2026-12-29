const path = require('node:path');
const fs = require('node:fs');
const { openDatabase } = require('../dist-electron/src/backend/db/connection.js');
const { runMigrations } = require('../dist-electron/src/backend/db/migrator.js');
const {
  importMenuIntoDatabase,
  loadDefaultYtpMenu,
} = require('../dist-electron/src/backend/services/menuImportService.js');

const targets = [
  path.resolve(process.cwd(), 'data', 'ytp-cafe.db'),
  path.join(process.env.APPDATA || '', 'ytp-cafe-pos', 'data', 'ytp-cafe.db'),
];

const menu = loadDefaultYtpMenu();

for (const dbPath of targets) {
  if (!fs.existsSync(dbPath)) {
    console.log(`[menu-import] Skipping (not found): ${dbPath}`);
    continue;
  }

  const db = openDatabase(dbPath);
  try {
    runMigrations(db, path.resolve(process.cwd(), 'src/backend/db/migrations'));
    const res = importMenuIntoDatabase(db, menu);
    console.log(`\n[menu-import] Updated DB: ${dbPath}`);
    console.log(JSON.stringify(res, null, 2));
    const totalActive = db
      .prepare('SELECT COUNT(*) AS c FROM products WHERE is_deleted = 0')
      .get().c;
    console.log(`[menu-import] Total active products in DB: ${totalActive}`);
  } finally {
    db.close();
  }
}
