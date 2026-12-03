/**
 * Did this machine stop running for a while?
 *
 * A batch that was filling a form at 8:39 and finds itself at 11:33 did not hang:
 * the machine slept. It happened twice in two nights — a 174-minute freeze mid
 * "Opening the single-listing form…", then a 364-minute one between picking Design
 * and picking Colour — and both times the log's very next line is the next step,
 * running normally. Nothing hung. Timers, sockets and the browser all stop with the
 * machine, and no error is raised when they start again.
 *
 * Which is why this watches the clock. A timer set for fifteen seconds that comes
 * back three hours late is the only trace a suspend leaves, and it is enough to
 * know: the page the run was half-way through filling has been sitting in a frozen
 * browser all that time, its dropdowns since emptied by a session that expired
 * underneath it, and whatever is read off it now cannot be believed. The listing
 * has to start again rather than be written off as a failure.
 */
const TICK_MS = 15_000;

// Scheduler jitter under a heavy Playwright run is seconds, not a minute and a
// half. Anything past this is the machine having been away.
const FREEZE_MS = 90_000;

let last = Date.now();
let frozenMs = 0; // total time this process was not running
let gaps = 0; // how many times it went away
let timer = null;

/** Start watching. Idempotent, so it is safe to call from more than one place. */
export function watchForSleep() {
  if (timer) return;
  last = Date.now();
  timer = setInterval(() => {
    const now = Date.now();
    const gap = now - last;
    last = now;
    if (gap > FREEZE_MS) {
      frozenMs += gap;
      gaps += 1;
    }
  }, TICK_MS);
  // Never a reason to hold the process open.
  timer.unref?.();
}

/** A point in time to compare against later. Cheap: two numbers. */
export function sleepMark() {
  return { at: Date.now(), frozenMs, gaps };
}

/**
 * How long the machine was away since the mark, in ms — 0 if it never left.
 *
 * Also catches the freeze that is still being measured: the interval only notices a
 * gap on its next tick, so a caller asking immediately after waking would otherwise
 * be told nothing happened.
 */
export function sleptSince(mark) {
  if (!mark) return 0;
  const counted = frozenMs - mark.frozenMs;
  const pending = Date.now() - last > FREEZE_MS ? Date.now() - last : 0;
  return counted + pending;
}

/** "3 h 2 min", for a log line. */
export function describeSleep(ms) {
  const mins = Math.round(ms / 60_000);
  if (mins < 60) return `${mins} min`;
  return `${Math.floor(mins / 60)} h ${mins % 60} min`;
}
