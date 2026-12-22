import { spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
const root = fileURLToPath(new URL('../', import.meta.url));
import site from './site.json' with { type: 'json' };
const checks = [
  ...site.source
    .filter((file) => /\.m?js$/.test(file))
    .map((file) => ['syntax: ' + file, ['--check', file]]),
  [
    'regression tests',
    [
      '--test',
      ...readdirSync(path.join(root, 'tests'))
        .filter((f) => f.endsWith('.test.mjs'))
        .map((f) => 'tests/' + f),
    ],
  ],
];
const results = [];
for (const [name, args] of checks) {
  const start = performance.now();
  const run = spawnSync(process.execPath, args, { cwd: root, stdio: 'inherit' });
  results.push({
    name,
    passed: run.status === 0,
    durationMs: Math.round(performance.now() - start),
  });
}
const report = {
  checkedAt: new Date().toISOString(),
  passed: results.every((r) => r.passed),
  checks: results,
};
const folder = path.resolve(root, 'test-results');
mkdirSync(folder, { recursive: true });
writeFileSync(path.join(folder, 'quality-last-run.json'), JSON.stringify(report, null, 2));
console.log('Quality checks:', report.passed ? 'PASS' : 'FAIL');
process.exitCode = report.passed ? 0 : 1;
