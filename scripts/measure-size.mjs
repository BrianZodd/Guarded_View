// NFR-17: platform-specific code <= 20% of the codebase. Prints the number and the rule it came from.
// Rule: tracked files under packages/ with a source extension, counted as newline characters (the
// same number `wc -l` prints). Test files are shown separately. `packages/web` is the platform-specific
// share, which over-counts it: the web package also holds platform-free logic (hooks, report maths).
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

const SOURCE = /\.(ts|tsx|js|mjs|css|html)$/;
const TEST = /\.test\.(ts|tsx|mjs)$/;

const files = execFileSync('git', ['ls-files', 'packages'], { encoding: 'utf8' })
  .split('\n').filter((f) => SOURCE.test(f));

const totals = {};
for (const f of files) {
  const pkg = f.split('/')[1];
  const lines = readFileSync(f, 'utf8').split('\n').length - 1;
  const t = (totals[pkg] ??= { all: 0, code: 0 });
  t.all += lines;
  if (!TEST.test(f)) t.code += lines;
}

const sum = (key) => Object.values(totals).reduce((n, t) => n + t[key], 0);
const pct = (n, d) => (d === 0 ? 'n/a' : `${((100 * n) / d).toFixed(1)}%`);

console.log('Rule: git ls-files packages, extensions ts tsx js mjs css html, lines = newline count.');
console.log(`Files counted: ${files.length}\n`);
console.log('package'.padEnd(10), 'all lines'.padStart(10), 'excl. tests'.padStart(12));
for (const [pkg, t] of Object.entries(totals).sort()) {
  console.log(pkg.padEnd(10), String(t.all).padStart(10), String(t.code).padStart(12));
}
console.log('total'.padEnd(10), String(sum('all')).padStart(10), String(sum('code')).padStart(12));
const web = totals['web'] ?? { all: 0, code: 0 };
console.log(`\nweb share, all lines:      ${web.all} / ${sum('all')} = ${pct(web.all, sum('all'))}`);
console.log(`web share, excluding tests: ${web.code} / ${sum('code')} = ${pct(web.code, sum('code'))}`);
console.log(`Target: <= 20%. Commit: ${execFileSync('git', ['rev-parse', '--short', 'HEAD'], { encoding: 'utf8' }).trim()}`);
