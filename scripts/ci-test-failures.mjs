#!/usr/bin/env node
// Publishes what failed in the API test step where it is visible from outside the job: an error annotation on the
// check-run (readable with the public API) and the job summary (rendered on the public run page). It only reports —
// the test step's own result stands. Parses both node:test reporters used in practice: TAP (the default when stdout
// is not a terminal, as in CI) and spec (what a local terminal shows).
//   node scripts/ci-test-failures.mjs <path to the captured node:test output>
import { appendFileSync, existsSync, readFileSync } from 'node:fs';

const logPath = process.argv[2];
if (!logPath || !existsSync(logPath)) { console.log('ci-test-failures: no test log to summarize'); process.exit(0); }
const stripAnsi = (text) => text.replace(/\u001b\[[0-9;]*[A-Za-z]/g, '');
const lines = readFileSync(logPath, 'utf8').split(/\r?\n/).map(stripAnsi);

// ---- totals (TAP: "# tests 10"; spec: "ℹ tests 10") ----
const totals = [];
for (const line of lines) {
  const tap = line.match(/^# (tests|pass|fail|cancelled|skipped|todo) (\d+)\s*$/);
  const spec = line.match(/^\u2139 (tests|pass|fail|cancelled|skipped|todo) (\d+)/);
  const match = tap ?? spec;
  if (match) totals.push(`${match[1]}=${match[2]}`);
}
const summary = totals.join(' ') || 'no node:test summary found';

// ---- failing tests ----
const failures = [];
for (let i = 0; i < lines.length; i++) {
  // TAP: "not ok 12 - title" (nested subtests are indented) followed by a YAML diagnostic block.
  const tap = lines[i].match(/^(\s*)not ok \d+ - (.+)$/);
  if (tap) {
    const indent = tap[1].length;
    const detail = [];
    for (let j = i + 1; j < Math.min(i + 60, lines.length); j++) {
      const raw = lines[j];
      if (raw.trim() === '---') continue;
      if (raw.trim() === '...') break;
      const trimmed = raw.trim();
      if (!trimmed) continue;
      if (/^(location|failureType|code|errno|syscall|expected|actual|operator):/.test(trimmed)) detail.push(trimmed.slice(0, 220));
      else if (/^(error|message):/.test(trimmed)) {
        detail.push(trimmed.slice(0, 800));
        // Multi-line error messages (an assertion message that carries the generator diagnostic, for instance): keep the
        // continuation lines until the next YAML key, so the annotation says what actually differed.
        for (let k = j + 1; k < Math.min(j + 5, lines.length); k++) {
          const next = (lines[k] ?? '').trim();
          if (!next || /^[a-zA-Z]+:/.test(next)) break;
          detail.push(next.slice(0, 800));
        }
      }
      else if (raw.length - raw.trimStart().length <= indent + 2 && /^\s*not ok \d+ -/.test(raw)) break;
      if (detail.length >= 8) break;
    }
    failures.push(`${tap[2].trim()} :: ${detail.join(' | ') || 'no diagnostic captured'}`);
    continue;
  }
  // spec: a "failing tests:" section with "test at file:line" and the failing title/error below it.
  if (/failing tests:\s*$/.test(lines[i])) {
    for (let j = i + 1; j < Math.min(i + 200, lines.length); j++) {
      const at = lines[j].match(/^test at (.+)$/);
      if (!at) continue;
      const title = (lines[j + 1] ?? '').trim();
      const detail = [];
      for (let k = j + 2; k < Math.min(j + 30, lines.length); k++) {
        const current = lines[k];
        if (/^test at /.test(current) || /^\u2139 /.test(current)) break;
        const trimmed = current.trim();
        if (!trimmed) continue;
        if (/^(AssertionError|Error|TypeError|RangeError|SyntaxError|PrismaClient\w*Error)\b/.test(trimmed)) detail.push(trimmed.slice(0, 260));
        else if (/^(code|actual|expected|operator|errno|syscall):/.test(trimmed)) detail.push(trimmed.slice(0, 160));
        else if (/^at .*\.(?:ts|mjs|js):\d+:\d+/.test(trimmed) && detail.length < 8) detail.push(trimmed.slice(0, 220));
        if (detail.length >= 8) break;
      }
      failures.push(`${at[1]} :: ${title} :: ${detail.join(' | ')}`);
    }
  }
}

if (failures.length === 0) {
  console.log(`::error title=API tests::Command failed without a recognisable failing test. ${summary}`);
} else {
  const body = `API tests: ${summary} | failing=${failures.length}\n${failures.slice(0, 40).join('\n')}`.slice(0, 12000);
  console.log(`::error title=API tests (${failures.length} failure(s))::${body.replace(/%/g, '%25').replace(/\r/g, '%0D').replace(/\n/g, '%0A')}`);
  console.log(`API tests: ${summary}`);
  for (const failure of failures.slice(0, 40)) console.log(`FAIL ${failure}`);
}
if (process.env.GITHUB_STEP_SUMMARY) {
  appendFileSync(process.env.GITHUB_STEP_SUMMARY, `## API test failures\n\nTotals: ${summary}\n\n\`\`\`\n${failures.slice(0, 60).join('\n') || 'no failing test captured'}\n\`\`\`\n`);
}

