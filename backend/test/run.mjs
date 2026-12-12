// npm test: vitest run, retried (max 2) ONLY when a worker process crashed with 0xC0000409 (exit 3221226505) and no
// test failed. That crash is random on Node 24 / Windows (any file, any pool setting); real failures are never retried.
import { spawnSync } from 'child_process';
import path from 'path';
import { fileURLToPath } from 'url';

const vitest = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'node_modules', 'vitest', 'vitest.mjs');
const CRASH = /Worker exited unexpectedly with exit code 3221226505/;
const FAILED = /Tests\s+.*\d+ failed|FAIL\s/;

for (let attempt = 1; ; attempt++) {
  const r = spawnSync(process.execPath, [vitest, 'run', ...process.argv.slice(2)], { encoding: 'utf8', stdio: ['inherit', 'pipe', 'pipe'] });
  process.stdout.write(r.stdout ?? '');
  process.stderr.write(r.stderr ?? '');
  const out = `${r.stdout}${r.stderr}`;
  if (r.status === 0 || attempt > 2 || !CRASH.test(out) || FAILED.test(out)) process.exit(r.status ?? 1);
  console.log(`\n[test] vitest worker crashed (0xC0000409, known Node 24/Windows flake); retry ${attempt}/2\n`);
}
