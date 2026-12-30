/**
 * The gate between steps: node scripts/step.mjs <step> <results.json...>
 * Fails unless every case planned up to that step has a passing test.
 */
import { readFileSync, writeFileSync } from 'node:fs';

const [step, ...files] = process.argv.slice(2);
const root = new URL('..', import.meta.url);
const planned = [...readFileSync(new URL('docs/PLAN.md', root), 'utf8').matchAll(/^- (P(\d+)-\d+) (.+)$/gm)]
  .map(([, id, number, text]) => ({ id, step: Number(number), text }))
  .filter((item) => item.step <= Number(step));

const tests = [];
for (const file of files) {
  const report = JSON.parse(readFileSync(file, 'utf8'));
  for (const suite of report.testResults ?? []) {
    for (const test of suite.assertionResults) tests.push({ name: test.fullName, ok: test.status === 'passed' });
    if (suite.status === 'failed' && suite.assertionResults.length === 0) tests.push({ name: suite.name, ok: false });
  }
  const walk = (suite) => {
    for (const spec of suite.specs ?? []) for (const test of spec.tests)
      tests.push({ name: `${spec.title} [${test.projectName}]`, ok: test.status === 'expected' });
    for (const inner of suite.suites ?? []) walk(inner);
  };
  for (const suite of report.suites ?? []) walk(suite);
}

const failed = tests.filter((test) => !test.ok);
const rows = planned.map((item) => {
  const own = tests.filter((test) => test.name.includes(item.id));
  return { ...item, count: own.length, ok: own.length > 0 && own.every((test) => test.ok) };
});
const open = rows.filter((row) => !row.ok);

let page = `# Test results\n\nWritten by \`scripts/step.mjs\`. Do not edit.\n\n`;
page += `${tests.length} tests, ${failed.length} failed. Checked up to step ${step}.\n`;
for (const number of new Set(rows.map((row) => row.step))) {
  page += `\n## Step ${number}\n\n| Case | What must be true | Tests | Result |\n| --- | --- | --- | --- |\n`;
  for (const row of rows.filter((item) => item.step === number)) {
    page += `| ${row.id} | ${row.text} | ${row.count} | ${row.ok ? 'Passed' : 'Not yet'} |\n`;
  }
}
writeFileSync(new URL('docs/TESTS.md', root), page);

for (const test of failed) console.error(`failed: ${test.name}`);
for (const row of open.slice(0, 15)) console.error(`open:   ${row.id} ${row.text}`);
console.log(`step ${step}: ${rows.length - open.length} of ${rows.length} cases, ${tests.length} tests, ${failed.length} failed`);
process.exit(failed.length || open.length ? 1 : 0);
