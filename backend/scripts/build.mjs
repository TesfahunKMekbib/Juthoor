// Builds all three services (apps/api-gateway, apps/activity-service, apps/verification-service + libs): runs tsc,
// then copies the non-TypeScript data files tsc ignores ({apps,libs}/**/data/*.json, read through import.meta.url)
// into the output folder. None exist while FR-020 is deferred (plan §7).
// Usage: node scripts/build.mjs [--production] [outDir]   (default outDir: dist)
// --production deletes every apps/*/src/dev folder from the output (ADR-0010: the dev participant and the seed must
// not exist in a production build; the code that loads them is reachable only under NODE_ENV=development).
import { spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, readdirSync, rmSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const production = args.includes('--production');
const outDir = resolve(args.find((a) => !a.startsWith('--')) ?? join(root, 'dist'));

const tsc = spawnSync(
  process.execPath,
  [join(root, 'node_modules', 'typescript', 'bin', 'tsc'), '-p', join(root, 'tsconfig.build.json'), '--outDir', outDir],
  { stdio: 'inherit', cwd: root },
);
if (tsc.status !== 0) process.exit(tsc.status ?? 1);

/** Finds every `*.json` that sits in a `data` folder under the given directory. */
function dataFiles(dir) {
  const found = [];
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) found.push(...dataFiles(path));
    else if (name.endsWith('.json') && dir.split(/[\\/]/).pop() === 'data') found.push(path);
  }
  return found;
}

// The transitional single process (src/) is gone (T8); drop its stale output so nothing old can be started.
rmSync(join(outDir, 'src'), { recursive: true, force: true });

// apps/ and libs/ (plan T1/T2: shared code in libs/, services in apps/; e.g. a future libs/integration/geo/data dataset).
for (const file of ['apps', 'libs'].flatMap((d) => dataFiles(join(root, d)))) {
  const target = join(outDir, relative(root, file));
  mkdirSync(dirname(target), { recursive: true });
  cpSync(file, target);
}

if (production) {
  for (const app of readdirSync(join(root, 'apps'))) {
    rmSync(join(outDir, 'apps', app, 'src', 'dev'), { recursive: true, force: true });
  }
  console.warn('Production build: apps/*/src/dev removed (ADR-0010).');
}
