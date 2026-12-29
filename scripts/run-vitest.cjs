const { spawnSync } = require('node:child_process');
const path = require('node:path');
const electronPath = require('electron');

const vitestCli = path.resolve(__dirname, '../node_modules/vitest/vitest.mjs');
const args = [vitestCli, ...process.argv.slice(2)];

const result = spawnSync(electronPath, args, {
  stdio: 'inherit',
  env: {
    ...process.env,
    ELECTRON_RUN_AS_NODE: '1',
  },
});

process.exit(result.status ?? 1);
