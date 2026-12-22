import { describeError } from './worker-health';

// Why this exists: the API process also hosts the WhatsApp Web sessions (and, when the host has no separate worker,
// the worker loops). A WhatsApp socket or a database hiccup can reject a promise nobody awaits. Node >= 15 ends the
// process on the first unhandled rejection, so the host restarts the instance and every screen fails meanwhile; on the
// free Render plan the wake itself fails while the process is crash-looping ("hibernate-wake-error"). The dedicated
// worker already logs and survives those (see apps/api/src/worker.ts); the API does the same and counts them so the
// health view can say they happened. An uncaught exception still ends the process: after one its state is unknown and a
// restart is the honest recovery.

let unhandledRejections = 0;
let uncaughtExceptions = 0;

export const processGuardCounts = () => ({ unhandledRejections, uncaughtExceptions });

export type ProcessGuardHandlers = {
  onUnhandledRejection: (reason: unknown) => void;
  onUncaughtException: (error: unknown) => void;
};

// Handlers are exported apart from installProcessGuard so a test can call them directly instead of emitting real
// process events (the test runner watches those itself).
export function createProcessGuardHandlers(options: { log?: (line: string) => void; exit?: (code: number) => void } = {}): ProcessGuardHandlers {
  const log = options.log ?? ((line: string) => console.error(line));
  const exit = options.exit ?? ((code: number) => process.exit(code));
  return {
    onUnhandledRejection: reason => {
      unhandledRejections += 1;
      log(`[api] unhandled rejection #${unhandledRejections} (the API keeps running): ${describeError(reason)}`);
    },
    onUncaughtException: error => {
      uncaughtExceptions += 1;
      log(`[api] uncaught exception: ${describeError(error)}`);
      exit(1);
    },
  };
}

export function installProcessGuard(options: { log?: (line: string) => void; exit?: (code: number) => void } = {}) {
  const handlers = createProcessGuardHandlers(options);
  process.on('unhandledRejection', handlers.onUnhandledRejection);
  process.on('uncaughtException', handlers.onUncaughtException);
  return handlers;
}
