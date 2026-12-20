/**
 * Noticing that a run has stopped getting anywhere.
 *
 * A crash announces itself. A hang does not: the run is still "running", the bar
 * still says 7 of 50, and the browser is sitting on a form nobody is filling in.
 * Overnight that is indistinguishable from work, and by morning the only evidence
 * is a log whose last line is hours old.
 *
 * So something has to watch the clock. Every line a lane says is progress — every
 * step of a listing logs — which makes silence the signal. Fifteen minutes of it
 * and the run is photographed and written into the trouble log, where the seller
 * will find it rather than having to go looking.
 *
 * It only watches. Nothing is cancelled and no listing is abandoned on the
 * strength of a timer: a run that is merely slow deserves to finish, and the
 * waiting the app does on purpose — ten minutes after a crashed tab, two hours for
 * a connection — is long enough that a watchdog with teeth would do more harm
 * than the hangs it caught.
 */

/** Silence that stops reading as "slow" and starts reading as "stuck". */
export const STALL_AFTER_MS = Number(
  (typeof process === 'undefined' ? undefined : process.env?.STALL_AFTER_MS) ?? 15 * 60_000,
);

/**
 * Watch for silence.
 *
 * `beat()` on every sign of life, `stop()` when the lane is done. `onStall` is
 * called once per stall, with the milliseconds of silence, and again only if the
 * run comes back to life and then stalls afresh — one entry per hang, not one every
 * quarter of an hour for the rest of the night.
 */
export function watchProgress({ after = STALL_AFTER_MS, onStall = () => {} } = {}) {
  let last = Date.now();
  let told = false;
  let timer = null;

  const tick = async () => {
    const quiet = Date.now() - last;
    if (quiet < after || told) return;
    told = true;
    try {
      await onStall(quiet);
    } catch {
      // The watchdog never takes the run down with it.
    }
  };

  // A quarter of the budget, so a stall is noticed within a few minutes of the
  // line rather than exactly on it — but never coarser than the budget itself, or a
  // check with a short one would sit through its own deadline waiting for the first
  // look. unref so a finished run's timer cannot be the reason the process stays up.
  timer = setInterval(tick, Math.min(after, Math.max(5_000, Math.round(after / 4))));
  timer.unref?.();

  return {
    beat() {
      last = Date.now();
      told = false;
    },
    stop() {
      if (timer) clearInterval(timer);
      timer = null;
    },
    /** For checks: how long it has been quiet. */
    quietFor: () => Date.now() - last,
  };
}
