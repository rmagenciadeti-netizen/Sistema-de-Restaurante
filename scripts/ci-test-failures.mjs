#!/usr/bin/env node
// Publishes what failed in the API test step where it is visible from outside the job: an error annotation on the
// check-run (readable with the public API) and the job summary. It only reports — the test step's own result stands.
//   node scripts/ci-test-failures.mjs <path to the captured node:test output>
import { appendFileSync, existsSync, readFileSync } from 'node:fs';

const logPath = process.argv[2];
if (!logPath || !existsSync(logPath)) { console.log('ci-test-failures: no test log to summarize'); process.exit(0); }
const stripAnsi = (text) => text.replace(/\u001b\[[0-9;]*[A-Za-z]/g, '');
const lines = readFileSync(logPath, 'utf8').split(/\r?\n/).map(stripAnsi);

const totals = [];
for (const line of lines) { const match = line.match(/^\u2139 (tests|pass|fail|cancelled|skipped|todo) (\d+)/); if (match) totals.push(`${match[1]}=${match[2]}`); }
const summary = totals.join(' ') || 'no node:test summary found';

const failures = [];
let inFailures = false;
for (let i = 0; i < lines.length; i++) {
  const line = lines[i];
  if (/failing tests:\s*$/.test(line)) { inFailures = true; continue; }
  if (!inFailures) continue;
  const at = line.match(/^test at (.+)$/);
  if (!at) continue;
  const title = (lines[i + 1] ?? '').trim();
  const detail = [];
  for (let j = i + 2; j < Math.min(i + 30, lines.length); j++) {
    const current = lines[j];
    if (/^test at /.test(current) || /^\u2139 /.test(current)) break;
    const trimmed = current.trim();
    if (!trimmed) continue;
    if (/^(AssertionError|Error|TypeError|RangeError|SyntaxError|PrismaClient\w*Error)\b/.test(trimmed)) detail.push(trimmed.slice(0, 260));
    else if (/^(code|actual|expected|operator|errno|syscall):/.test(trimmed)) detail.push(trimmed.slice(0, 160));
    else if (/^\d+ !== \d+$|^['"].*['"] !== ['"].*['"]$/.test(trimmed)) detail.push(trimmed.slice(0, 200));
    else if (/^at .*\.(?:ts|mjs|js):\d+:\d+/.test(trimmed) && detail.length < 8) detail.push(trimmed.slice(0, 220));
    if (detail.length >= 8) break;
  }
  failures.push(`${at[1]} :: ${title} :: ${detail.join(' | ')}`);
}

if (failures.length === 0) {
  console.log(`::error title=API tests::Command failed without a "failing tests" section. ${summary}`);
} else {
  const body = `API tests: ${summary} | failing=${failures.length}\n${failures.slice(0, 40).join('\n')}`.slice(0, 12000);
  console.log(`::error title=API tests (${failures.length} failure(s))::${body.replace(/%/g, '%25').replace(/\r/g, '%0D').replace(/\n/g, '%0A')}`);
  console.log(`API tests: ${summary}`);
  for (const failure of failures.slice(0, 40)) console.log(`FAIL ${failure}`);
}
if (process.env.GITHUB_STEP_SUMMARY) {
  appendFileSync(process.env.GITHUB_STEP_SUMMARY, `## API test failures\n\nTotals: ${summary}\n\n\`\`\`\n${failures.slice(0, 60).join('\n') || 'no failing tests section found'}\n\`\`\`\n`);
}
