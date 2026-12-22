import test from 'node:test';
import assert from 'node:assert/strict';
import { createProcessGuardHandlers, installProcessGuard, processGuardCounts } from './process-guard';

// The API process also hosts the WhatsApp sessions and the embedded worker: an unawaited rejection from a socket or a
// database hiccup must be logged and counted, never allowed to end the server (Node >= 15 ends the process by default).
test('an unhandled rejection is logged and counted; the process keeps running (exit is never called)', () => {
  const logs: string[] = []; const exits: number[] = [];
  const handlers = createProcessGuardHandlers({ log: line => logs.push(line), exit: code => exits.push(code) });
  const before = processGuardCounts().unhandledRejections;
  handlers.onUnhandledRejection(Object.assign(new Error("Can't reach database at hidden.host:6543"), { code: 'P1001' }));
  handlers.onUnhandledRejection('plain reason');
  assert.deepEqual(exits, [], 'no exit on unhandled rejection');
  assert.equal(processGuardCounts().unhandledRejections, before + 2);
  assert.match(logs[0], /unhandled rejection #\d+ \(the API keeps running\): P1001: Can't reach database/);
  assert.equal(logs[0].includes('\n'), false, 'one-line log (no stack dump)');
  assert.match(logs[1], /unhandled rejection #\d+ \(the API keeps running\): plain reason/);
});

test('an uncaught exception is logged and exits with code 1 (non-zero: the host restarts a clean process)', () => {
  const logs: string[] = []; const exits: number[] = [];
  const handlers = createProcessGuardHandlers({ log: line => logs.push(line), exit: code => exits.push(code) });
  handlers.onUncaughtException(new Error('fatal state'));
  assert.deepEqual(exits, [1]);
  assert.match(logs[0], /\[api\] uncaught exception: fatal state/);
});

test('installProcessGuard attaches the guards to the process and returns the handlers it attached', () => {
  const beforeRejection = process.listenerCount('unhandledRejection');
  const beforeException = process.listenerCount('uncaughtException');
  const handlers = installProcessGuard({ log: () => undefined, exit: () => undefined });
  try {
    assert.equal(process.listenerCount('unhandledRejection'), beforeRejection + 1);
    assert.equal(process.listenerCount('uncaughtException'), beforeException + 1);
  } finally {
    process.removeListener('unhandledRejection', handlers.onUnhandledRejection);
    process.removeListener('uncaughtException', handlers.onUncaughtException);
  }
  assert.equal(process.listenerCount('unhandledRejection'), beforeRejection);
  assert.equal(process.listenerCount('uncaughtException'), beforeException);
});
