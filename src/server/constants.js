/**
 * Shared constants. Deliberately imports nothing — both the run route and the
 * upload route need MAX_BATCH, and importing it from either one creates a cycle
 * (index → uploads → run → index) that can leave the value undefined at module
 * evaluation time, where it is read by `upload.array(...)`.
 */

/** Ceiling on one batch. 50 listings is already roughly an hour of unattended run. */
export const MAX_BATCH = 50;

/**
 * Axes whose variants reuse the parent's photo instead of supplying their own.
 *
 * Seating Capacity is the case: a 4-seater and a 6-seater table cover are the same
 * cloth photographed once, and Flipkart does not ask again.
 *
 * Size behaves the same on Mat, verified on the aasan variation listing: adding the
 * Medium variant raises no image block for it at all, so asking the seller for a
 * photo Flipkart will never take is the opposite of helpful. Note the cost this
 * carries — the variant then shows the parent's slot 2, which on the aasan is the
 * 19x19 size card. Flipkart simply offers nowhere else to put a 23x23 one.
 *
 * WHY this is a denylist and not a list of axes that DO need photos: it was the
 * other way round and the default was wrong. An unlisted axis silently meant "no
 * photo needed", so the UI stopped rendering per-variant pickers and the run
 * uploaded only the parent's image — no error, nothing to notice until the listing
 * was live with the wrong picture. That happened three times: 'Number of Holders'
 * on Hanging Organizers, then again when the client kept its own stale copy of the
 * list, then again when Blanket's axis turned out to be 'Brand Color'. Defaulting
 * to "this variant needs its own photo" fails loudly instead — the UI asks for an
 * image nobody wanted, which someone notices immediately.
 */
export const AXES_SHARING_PARENT_IMAGE = new Set(['Seating Capacity', 'Size']);

export function variantNeedsImage(variant) {
  const axis = variant?.axis;
  if (!axis) return false; // the parent row has no axis and uses the main picker
  return !AXES_SHARING_PARENT_IMAGE.has(axis);
}

/**
 * How many distinct versions of the copy each variant carries.
 *
 * A run lists one product many times over with a different image each, and listing
 * N takes pool[N % size] — so at 30 a fifty-image batch repeats a given wording
 * twice rather than fifty times. Generated once and stored, so a run still makes no
 * AI calls.
 */
export const COPY_POOL_SIZE = 30;

/**
 * Why an archived path is refused by the server and not only hidden in the UI.
 *
 * Hiding it from the pickers stops it being chosen, but a selection survives in a
 * tab left open, and a run request carries nothing but an id. A listing that goes
 * out for stock that does not exist is an order that cannot be filled, which costs
 * far more than a refusal — so every route that can put a listing live checks it,
 * the Meesho one included. It lives here because run.js imports meesho.js, so a
 * shared helper in either of them would be a cycle.
 */
export function archivedBlocker(path) {
  if (!path?.archived) return null;
  return (
    `"${path.name}" is archived — it was shelved as out of stock` +
    `${path.archivedAt ? ` on ${String(path.archivedAt).slice(0, 10)}` : ''}. ` +
    `Restore it from the Archived list before listing it.`
  );
}

/**
 * How long the second lane waits before it opens its browser.
 *
 * Two Chromium instances cold-starting on the same second is enough contention
 * that Seller Hub's first paint misses the check that decides whether the page
 * came up at all: measured here, Flipkart alone was signed in seven seconds after
 * launch, and alongside Meesho it printed "Seller Hub came up blank — the
 * connection looks down" and took fourteen to nineteen. It recovered both times —
 * that retry is exactly what it is for — but the run is hours long and the pause
 * costs nothing, so the lanes start a few seconds apart and neither has to.
 *
 * Settable from the environment — LANE_STAGGER_MS=0 to start them together on a
 * machine that does not need the pause, and a few milliseconds in the checks,
 * whose fixture listings are over before a real browser would have opened.
 *
 * The guard is not decoration: this file is shared with the page, which has no
 * process at all, and reaching for one threw before React had drawn anything — a
 * blank screen from a constant the page does not even use.
 */
/**
 * How long to leave Chromium alone after it has killed a tab, before asking it to
 * load the same form again.
 *
 * Half a minute, then three, then ten. The seller's own experience is the source of
 * the shape: a reload straight away sometimes worked and sometimes crashed again,
 * and a reload ten minutes later always worked — which is the memory the dead tab
 * was holding making its way back. A run has all night; it can wait.
 *
 * CRASH_WAIT_MS collapses all three to one value, for checks that cannot sit about
 * for a quarter of an hour.
 */
const settle = Number(
  (typeof process === 'undefined' ? undefined : process.env?.CRASH_WAIT_MS) ?? 0,
);
export const CRASH_BREATHERS_MS =
  settle > 0 ? [settle, settle, settle] : [30_000, 3 * 60_000, 10 * 60_000];

export const LANE_STAGGER_MS = Number(
  (typeof process === 'undefined' ? undefined : process.env?.LANE_STAGGER_MS) ?? 4000,
);
