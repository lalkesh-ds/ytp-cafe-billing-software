const fs = require('node:fs');
const path = require('node:path');

/**
 * Workaround for electron-builder v25 deduplication bug where certain hoisted
 * transitive dependencies (e.g. call-bind-apply-helpers) are dropped from
 * resources/app/node_modules when a nested copy exists elsewhere.
 *
 * This afterPack hook walks the production dependency graph inside the packed
 * app directory and copies any missing package folders from the workspace
 * node_modules so the packaged Windows executable never crashes with
 * MODULE_NOT_FOUND on launch.
 */
exports.default = async function afterPack(context) {
  const appOutDir = context.appOutDir;
  const appDir = path.join(appOutDir, 'resources', 'app');
  const rootDir = process.cwd();
  const rootNodeModules = path.join(rootDir, 'node_modules');
  const appNodeModules = path.join(appDir, 'node_modules');

  if (!fs.existsSync(appNodeModules)) {
    return;
  }

  const rootPkg = JSON.parse(
    fs.readFileSync(path.join(rootDir, 'package.json'), 'utf8')
  );
  const queue = Object.keys(rootPkg.dependencies || {}).filter(
    (name) => !name.startsWith('@types/')
  );
  const visited = new Set();
  let copiedCount = 0;

  while (queue.length > 0) {
    const pkgName = queue.shift();
    if (!pkgName || visited.has(pkgName)) continue;
    visited.add(pkgName);

    const srcPkgDir = path.join(rootNodeModules, pkgName);
    const dstPkgDir = path.join(appNodeModules, pkgName);

    if (!fs.existsSync(srcPkgDir)) continue;

    if (!fs.existsSync(dstPkgDir)) {
      fs.cpSync(srcPkgDir, dstPkgDir, { recursive: true });
      copiedCount += 1;
      console.log(`[afterPack] Copied missing dependency: ${pkgName}`);
    }

    const pkgJsonPath = path.join(srcPkgDir, 'package.json');
    if (fs.existsSync(pkgJsonPath)) {
      try {
        const pkgJson = JSON.parse(fs.readFileSync(pkgJsonPath, 'utf8'));
        for (const dep of Object.keys(pkgJson.dependencies || {})) {
          if (!visited.has(dep)) queue.push(dep);
        }
        for (const dep of Object.keys(pkgJson.optionalDependencies || {})) {
          if (!visited.has(dep)) queue.push(dep);
        }
      } catch {
        // Ignore malformed optional package metadata
      }
    }
  }

  console.log(
    `[afterPack] Dependency verification complete. Visited ${visited.size} packages, restored ${copiedCount} missing.`
  );
};
