/**
 * Keeping a working tab under a browser that keeps dying.
 *
 * Chromium's renderer is a separate process from the browser, and Seller Hub can
 * kill it: fifty listings into a batch the tab goes white and shows "Aw, Snap! —
 * Error code: Out of Memory". The seller has hit this several times, each time
 * overnight, and each time a reload by hand put it right — once at midnight on the
 * first listing, again the next morning on the second.
 *
 * Two things went wrong when it happened. The run did not recognise it: a crashed
 * tab is not an offline tab, so every remaining listing was tried against a page
 * that could not answer and the batch crawled to the end failing each one. And the
 * recovery made it worse — getSession probed the tab, found it dead, threw the
 * whole context away and tried to launch a new browser on a profile directory the
 * old browser still had locked, which fails with "a Chromium window using the saved
 * profile is already open".
 *
 * The important thing about a renderer crash is what survives it: the browser
 * process, the window, the profile, the cookies, the signed-in session. Only the
 * tab is gone. A new tab in the same window is signed in and ready — no relaunch,
 * no login, no lock. That is what this module is for, and the same code serves
 * Seller Hub and Meesho because both sessions cache a context the same way.
 */
import { pageCrashed } from '../host/outage.js';

/** A dead tab can hang on close, and the run must not hang with it. */
const CLOSE_TIMEOUT_MS = 5000;

/** How full the tab's JS heap may get before it is replaced rather than risked. */
export const HEAP_LIMIT = 0.7;

/**
 * Listings after which a tab is replaced whatever its heap says.
 *
 * performance.memory counts JavaScript and nothing else, and a listing form is far
 * more than that: five uploaded images per listing, their previews, the DOM of a
 * five-tab form and a variant matrix, and whatever Chromium is holding on the GPU.
 * A tab can be killed for all of that together while its JS heap still looks
 * modest, which is why the seller's crashes have come on long batches rather than
 * on big listings. Twenty is a few seconds spent every twenty listings against a
 * night lost to the thirty-ninth.
 */
const TAB_LIFE = () =>
  Number((typeof process === 'undefined' ? undefined : process.env?.TAB_LIFE_LISTINGS) ?? 20);

/** Listings this tab has been through. Keyed by the tab, so it goes when it does. */
const listingsOn = new WeakMap();

/** Shut a tab without waiting on it for ever. */
export async function closeQuietly(page) {
  if (!page || page.isClosed?.()) return;
  await Promise.race([
    page.close({ runBeforeUnload: false }).catch(() => {}),
    new Promise((r) => setTimeout(r, CLOSE_TIMEOUT_MS)),
  ]);
}

/**
 * Does this tab still answer?
 *
 * The cheapest possible round trip into the renderer. A crashed one does not come
 * back with 1 — it throws "Target crashed", which is the whole signal.
 */
export async function tabAnswers(page) {
  if (!page || page.isClosed?.()) return false;
  try {
    await page.evaluate(() => 1);
    return true;
  } catch {
    return false;
  }
}

/**
 * A tab in this browser that works, opening a new one if the old one is gone.
 *
 * Returns null only when the browser itself has gone — which is the one case that
 * really does need a relaunch.
 */
export async function workingTab(context, log = () => {}) {
  if (!context) return null;

  let pages = [];
  try {
    pages = context.pages();
  } catch {
    return null; // the browser handle is stale
  }

  for (const page of pages) {
    if (await tabAnswers(page)) return page;
  }

  // Open the new tab before closing the old ones: with a persistent context, closing
  // the last page can take the window with it.
  log(
    pages.length
      ? 'The listing tab is not answering — Chromium has lost it. Opening a fresh one in the same window.'
      : 'No tab open — opening one.',
  );
  let fresh = null;
  try {
    fresh = await context.newPage();
  } catch {
    return null;
  }
  for (const dead of pages) await closeQuietly(dead);
  return (await tabAnswers(fresh)) ? fresh : null;
}

/**
 * How much of the tab's memory allowance is gone.
 *
 * Chromium gives a renderer a few gigabytes of JS heap and kills it on the spot
 * when it asks for more. performance.memory is Chromium's own measure of exactly
 * that, so the run can see the crash coming instead of being surprised by it: 0.9
 * here is a tab that is about to show "Aw, Snap".
 *
 * Null means the browser would not say, which is not an error — just no opinion.
 */
export async function heapInUse(page) {
  try {
    return await page.evaluate(() => {
      const m = performance?.memory;
      if (!m?.usedJSHeapSize || !m?.jsHeapSizeLimit) return null;
      return m.usedJSHeapSize / m.jsHeapSizeLimit;
    });
  } catch {
    return null;
  }
}

/**
 * Hand back a tab with room to work in — the same one, or a new one.
 *
 * Called between listings, where nothing is half-built and a new tab costs a few
 * seconds. A batch of fifty listings is fifty rounds of a heavy single-page app
 * building and tearing down a form, and the memory does not all come back; this is
 * the difference between a tab that is replaced in three seconds between listings
 * and one that dies in the middle of the thirty-ninth.
 */
export async function restingTab(page, context, log = () => {}, { limit = HEAP_LIMIT } = {}) {
  if (!context) return page;
  if (!(await tabAnswers(page))) return (await workingTab(context, log)) || page;

  const been = (listingsOn.get(page) || 0) + 1;
  listingsOn.set(page, been);

  const used = await heapInUse(page);
  const old = been > TAB_LIFE();
  if (!old && (used === null || used < limit)) return page;

  log(
    old
      ? `This tab has built ${been - 1} listings — starting a fresh one before the next, so ` +
          'nothing is lost to a tab that has been open all night.'
      : `The listing tab is using ${Math.round(used * 100)}% of the memory Chromium allows it — ` +
          'starting a fresh one before the next listing, so it does not run out mid-form.',
  );
  let fresh = null;
  try {
    fresh = await context.newPage();
  } catch {
    return page;
  }
  if (!(await tabAnswers(fresh))) {
    await closeQuietly(fresh);
    return page;
  }
  await closeQuietly(page);
  return fresh;
}

/**
 * Was this the tab dying rather than the listing being wrong?
 *
 * Re-exported here so the run route asks one module about tabs rather than two.
 */
export { pageCrashed };
