// Builds the Kafka client's native binding FROM SOURCE (T5, plan section 12). `.npmrc` sets ignore-scripts=true, so
// `npm ci` downloads and unpacks nothing; this explicit step compiles the bundled librdkafka instead of using the
// package's prebuilt-binary download (which needs `tar`, a source of advisories) or its source-deps mode (which
// downloads OpenSSL). CKJS_LINKING=dynamic links librdkafka against the system OpenSSL/zlib/zstd (OS-patched).
// Needs: a C/C++ toolchain, make, python3, and openssl, zlib and zstd development headers (Dockerfile: see plan).
// Usage: npm run build:native   (run after every `npm ci`)
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const env = {
  ...process.env,
  CKJS_LINKING: 'dynamic',
  npm_config_build_from_source: 'true',
  // Belt and braces: if the build ever fell back to downloading a prebuilt binary, the download must fail.
  npm_config_confluent_kafka_javascript_binary_host_mirror: 'https://invalid.invalid/',
};
// Use the Node headers shipped with this Node (no download) when present; node-gyp downloads them otherwise.
const nodeDir = resolve(dirname(process.execPath), '..');
if (!env.npm_config_nodedir && existsSync(join(nodeDir, 'include', 'node', 'node.h'))) env.npm_config_nodedir = nodeDir;

const npmCli = process.env.npm_execpath;
const [cmd, prefix] = npmCli && /npm-cli\.[cm]?js$/.test(npmCli) ? [process.execPath, [npmCli]] : ['npm', []];
const run = spawnSync(
  cmd,
  [...prefix, 'rebuild', '@confluentinc/kafka-javascript', '--ignore-scripts=false', '--foreground-scripts'],
  { cwd: root, env, stdio: 'inherit' },
);
if (run.status !== 0) process.exit(run.status ?? 1);

// The binding must load and have the features the broker setup needs (TLS and SCRAM), otherwise fail the build.
const probe =
  "const k=require('@confluentinc/kafka-javascript');const f=k.features||[];" +
  "const need=['ssl','sasl_scram'].filter(x=>!f.includes(x));" +
  "if(need.length){console.error('librdkafka lacks: '+need.join(', '));process.exit(2)}";
const check = spawnSync(process.execPath, ['-e', probe], { cwd: root, stdio: 'inherit' });
if (check.status !== 0) {
  console.error('The Kafka native binding was built but cannot be loaded or lacks ssl/sasl_scram.');
  process.exit(check.status ?? 1);
}
process.stdout.write('Kafka native binding built from source; ssl and sasl_scram are available.\n');
