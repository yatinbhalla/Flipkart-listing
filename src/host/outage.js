/**
 * Riding out a dead connection instead of being killed by it.
 *
 * The Wi-Fi goes down with the electricity and a run that would otherwise have
 * worked through the night burns its remaining listings against a browser that
 * cannot reach Flipkart, or stops on a page that never loaded. Nothing here tries
 * to be clever about it: when a step fails for a reason that is plainly the network
 * and not the page, wait for the connection to come back and do the step again.
 *
 * Imports nothing but its sibling on purpose. The browser layer, the AI layer and
 * the run route all use it, and every one of those is already in an import cycle
 * with something.
 */
import { describeSleep } from './sleep.js';

/** How long to sit before looking again. */
export const RETRY_WAIT_MS = 30_000;

/** How often to say something while waiting, so the log does not look dead. */
export const ANNOUNCE_EVERY_MS = 5 * 60_000;

/** Give up and fail the step after this long with no connection. */
export const OUTAGE_BUDGET_MS = 2 * 60 * 60_000;

/**
 * Is this error the connection rather than the page?
 *
 * Chromium's net:: errors are the reliable half. The rest are Node's: an undici
 * `fetch failed`, a DNS miss, a socket that died when the adapter went down. A
 * navigation timeout counts too — with no route to the host, a goto does not fail,
 * it waits.
 */
export function looksOffline(err) {
  const msg = String(err?.message || err || '');
  return (
    /net::ERR_(INTERNET_DISCONNECTED|NAME_NOT_RESOLVED|NAME_RESOLUTION_FAILED|NETWORK_CHANGED|NETWORK_IO_SUSPENDED|ADDRESS_UNREACHABLE|CONNECTION_(RESET|CLOSED|REFUSED|ABORTED|TIMED_OUT|FAILED)|PROXY_CONNECTION_FAILED|SOCKET_NOT_CONNECTED|EMPTY_RESPONSE|TIMED_OUT)/i.test(
      msg,
    ) ||
    /\b(ENOTFOUND|EAI_AGAIN|ECONNRESET|ECONNREFUSED|ETIMEDOUT|EHOSTUNREACH|ENETUNREACH|ENETDOWN|EPIPE)\b/.test(
      msg,
    ) ||
    /fetch failed|socket hang up|network (error|changed)|Could not resolve host/i.test(msg) ||
    // What an API call that ran past its own timeout looks like. Nothing else in
    // this app aborts a request, so an abort here means the far end went quiet.
    /operation was aborted|AbortError|TimeoutError/i.test(msg) ||
    // Playwright writes the "=> navigating to …" half on a SECOND line, so this has
    // to cross a newline. With no route to the host a goto does not fail, it waits,
    // and this is the only thing it ever says about it.
    /Timeout\s+\d+ms exceeded[\s\S]*navigat/i.test(msg)
  );
}

/**
 * A page with nothing on it.
 *
 * What a Seller Hub tab looks like after the connection dropped under it: the shell
 * is there, the body is empty or a Chromium error page, and every selector the run
 * waits for times out one after another. Worth a reload rather than a failure.
 */
export async function pageIsBlank(page) {
  try {
    if (/^(chrome-error|about:blank)/i.test(page.url())) return true;
    const text = await page.evaluate(() => (document.body?.innerText || '').trim().length);
    return text < 40;
  } catch {
    return false; // the page is gone, which is a different problem
  }
}

/**
 * Did the tab die under us?
 *
 * Chromium runs each tab's page in its own process, and that process can be killed
 * while the browser carries on: out of memory on a long batch, most often, which
 * the seller sees as "Aw, Snap! — Error code: Out of Memory" and fixes by hand with
 * a reload. Everything Playwright is asked to do with that tab afterwards comes
 * back as one of these, and none of them says anything about the listing.
 *
 * "Target closed" is in here too, and it covers the tab being closed as well as
 * crashing — including by the seller, shutting the window at two in the morning.
 * The answer is the same either way: get a tab that works, or say plainly that the
 * browser is gone.
 */
export function pageCrashed(err) {
  const msg = String(err?.message || err || '');
  return (
    /\b(Target|Page|Session|Browser) (crashed|closed)\b/i.test(msg) ||
    /Protocol error[\s\S]*?(Target closed|Session closed|Connection closed)/i.test(msg) ||
    /(browser|page|context) has been closed/i.test(msg) ||
    /Execution context was destroyed[\s\S]*crash/i.test(msg) ||
    /ERR_OUT_OF_MEMORY|Out of Memory|SIGSEGV|STATUS_BREAKPOINT/i.test(msg)
  );
}

/**
 * Did the page lose its data rather than disagree with us?
 *
 * The real line out of a run that was interrupted mid-form:
 *
 *   listing 33/40 failed: Option "Light Blue" not found for "Color".
 *   Available:  /  /  /  /  /  /  /  /  /  /  /  /  /  /  /  /  /  /
 *
 * Twenty-two options and not one of them has a label. The form had been sitting in
 * a frozen browser for six hours, its session long expired, and what came back was
 * the shape of a dropdown with nothing in it. "Light Blue" was always there. The
 * listing is fine; the page is not, and a fresh one fixes it.
 */
export function formLostItsData(err) {
  const msg = String(err?.message || err || '');
  // "Available:" followed by nothing but separators and space.
  if (/Available:\s*(\/\s*)+$/.test(msg)) return true;
  return /never rendered|never populated|came up blank|came back empty/i.test(msg);
}

/**
 * Why a listing broke, when the answer is "not the listing" — or null.
 *
 * The one question the batch loop needs answered. A listing that failed because
 * Flipkart would not take it has to be recorded and left behind; a listing that
 * failed because the house lost power has to be built again. Telling them apart is
 * the difference between losing one listing and losing a night.
 */
export function interruptionReason(err, sleptMs = 0) {
  if (sleptMs > 0) return `the machine was asleep for ${describeSleep(sleptMs)}`;
  if (looksOffline(err)) return 'the connection went down';
  // Before the form check: a crashed tab answers nothing, so its errors can read
  // like an empty form, and the two want different handling — one wants a fresh
  // tab, the other only a fresh form.
  if (pageCrashed(err)) return 'the browser tab crashed';
  if (formLostItsData(err)) return 'the form came back empty';
  return null;
}

/** The portal itself, not a general-purpose "is the internet up" service. */
const PROBE_URL = 'https://seller.flipkart.com/favicon.ico';

/** Can we reach the outside world right now? */
export async function online(probeUrl = PROBE_URL, timeoutMs = 8000) {
  try {
    const res = await fetch(probeUrl, {
      method: 'HEAD',
      cache: 'no-store',
      signal: AbortSignal.timeout(timeoutMs),
    });
    return res.status < 500;
  } catch {
    return false;
  }
}

/**
 * Hold until the connection is back.
 *
 * Returns true the moment it can reach the portal — so a two-minute outage costs
 * about two minutes, not a flat five. False means the budget ran out and the caller
 * should fail the step honestly.
 *
 * `stop` is called on every pass: pass `throwIfStopped` and a stop during an outage
 * ends the run within half a minute instead of at the end of the budget.
 */
export async function waitForNetwork({
  log = () => {},
  stop,
  probe = online,
  waitMs = RETRY_WAIT_MS,
  budgetMs = OUTAGE_BUDGET_MS,
} = {}) {
  stop?.();
  if (await probe()) return true;

  const started = Date.now();
  log('⚠ No connection to the storefront — waiting for it to come back.');
  let announced = Date.now();

  while (Date.now() - started < budgetMs) {
    stop?.();
    await sleep(waitMs, stop);
    stop?.();
    if (await probe()) {
      const mins = Math.max(1, Math.round((Date.now() - started) / 60_000));
      log(`✓ Connection is back after ${mins} min — carrying on.`);
      return true;
    }
    if (Date.now() - announced >= ANNOUNCE_EVERY_MS) {
      announced = Date.now();
      log(`   still no connection after ${Math.round((Date.now() - started) / 60_000)} min…`);
    }
  }
  log(`✗ Still no connection after ${Math.round(budgetMs / 60_000)} min — giving up on this step.`);
  return false;
}

/**
 * Wait, and let a stop land while waiting.
 *
 * The same slicing the outage loop uses, for callers that want a plain pause: a
 * crashed tab wants a breather before the next try, and the seller pressing Stop
 * during it should be heard in seconds rather than minutes.
 */
export const pause = (ms, stop) => sleep(ms, stop);

/** Sleep in slices, so a stop lands in seconds rather than at the end of the wait. */
async function sleep(ms, stop) {
  const slice = 2000;
  for (let left = ms; left > 0; left -= slice) {
    stop?.();
    await new Promise((r) => setTimeout(r, Math.min(slice, left)));
  }
}

/**
 * Run something, and if the connection is what broke it, wait and run it again.
 *
 * For a step that is safe to repeat whole — a navigation, an API call. Not for one
 * that has already half-filled a form.
 */
export async function withNetworkRetry(fn, { log = () => {}, stop, what = 'that step', tries = 3 } = {}) {
  let lastErr;
  for (let attempt = 1; attempt <= tries; attempt++) {
    try {
      return await fn(attempt);
    } catch (err) {
      lastErr = err;
      if (!looksOffline(err) || attempt === tries) throw err;
      log(`${what} failed with the connection down (attempt ${attempt}/${tries}).`);
      if (!(await waitForNetwork({ log, stop }))) throw err;
    }
  }
  throw lastErr;
}
