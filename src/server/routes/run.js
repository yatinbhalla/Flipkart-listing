import express from 'express';
import fs from 'fs/promises';
import crypto from 'crypto';
import {
  broadcast,
  runStatus,
  getActiveRun,
  setActiveRun,
  clearActiveRun,
  throwIfStopped,
  stopperFor,
  activeCount,
  RunStopped,
  requestStop,
  recentLines,
} from '../index.js';
import {
  getPath,
  allocateSku,
  sharedImagePaths,
  variantSharedImagePaths,
  resolveVariant,
} from '../store.js';
import { getSession, confirmSignedIn, waitForSignIn } from '../../browser/session.js';
import { restingTab, workingTab, tabAnswers, pageCrashed } from '../../browser/tab.js';
import * as L from '../../browser/listing.js';
import {
  MAX_BATCH,
  variantNeedsImage,
  archivedBlocker,
  LANE_STAGGER_MS,
  CRASH_BREATHERS_MS,
} from '../constants.js';
import { describeListing, listingSkus, fitModelName } from '../format.js';
import { PARTNERS, verticalFor, shopsyBlocker, adaptFields } from '../partners.js';
import { jitterPrice } from '../price.js';
import { enqueue, listQueue, removeJob, clearQueue, drain, drainLane, laneOf, lanesOf } from '../queue.js';
import { interruptionReason, pause, waitForNetwork } from '../../host/outage.js';
import { note, settle } from '../../host/trouble.js';
import { watchProgress } from '../../host/stall.js';
import { sleepMark, sleptSince } from '../../host/sleep.js';
import { resolveProfile, profileBlocker, sellerBlocker } from '../profiles.js';
import { runMeesho, runMeeshoBatch, meeshoBlocker, meeshoVariantFronts } from './meesho.js';

export { variantNeedsImage };

const router = express.Router();

const SHARED_SLOTS = ['img2', 'img3', 'img4', 'img5'];

/**
 * The variants and matrix columns as one storefront sees them.
 *
 * The two storefronts do not always offer the same variant axis on a vertical.
 * Appliance Cover varies by Color on Flipkart but only by Brand Color on Shopsy
 * (both read off the live Variant tab on 2026-10-18), so a variant can name a
 * `shopsyAxis` and `shopsyAxisValue` to use there instead. The axis column of the
 * matrix is a locked label, and a column entry for it stalls the run, so the
 * column of whichever axis is in use is dropped from the ones filled. A path can
 * then list both axes as columns and each storefront fills the one it can edit.
 *
 * Only the FIRST column of that name is the axis. Table Cover's matrix has two
 * "Color" columns: the locked axis, then the colour-filter dropdown (`at: 1`), which
 * the variant rows must still fill — dropping both left it blank on every row.
 *
 * The columns go through the same Shopsy renames as the tabs. They used to be passed
 * as written for Flipkart, so on Shopsy "Items Included" and the second "Color" were
 * not found under their Shopsy names (Sales Package, Color For Refiner), the rows
 * went out without them, and Send to QC did nothing at all (2026-11-01).
 */
export function variantsFor(variants, columns, storefront, vertical) {
  const swapped =
    storefront === 'shopsy'
      ? variants.map((v) =>
          v.shopsyAxis ? { ...v, axis: v.shopsyAxis, axisValue: v.shopsyAxisValue } : v,
        )
      : variants;
  const axes = new Set(swapped.map((v) => v.axis).filter(Boolean));
  const kept = columns ? columns.filter((c) => !(axes.has(c.label) && !c.at)) : null;
  return {
    variants: swapped,
    columns: kept && storefront === 'shopsy' ? adaptFields(kept, vertical, storefront) : kept,
  };
}

/** The path's reused images, with any run-scoped overrides applied. */
async function resolveShared(pathId, overrides = {}) {
  const shared = await sharedImagePaths(pathId);
  return shared.map((file, i) => overrides[SHARED_SLOTS[i]] || file);
}

const hashFile = async (file) =>
  crypto.createHash('md5').update(await fs.readFile(file)).digest('hex');

/**
 * Reject a Front View that is byte-identical to one of the reused images.
 *
 * Flipkart's catalog validation fails the whole listing with
 * CMS_CATALOG_VALIDATION_FAILURE_DUPLICATE_IMAGE_FOUND when two slots hold the same
 * photo — and it only surfaces at QC, long after the run reported success. Cheaper
 * to catch it here: the form is otherwise perfectly valid, so nothing else warns.
 */
async function findDuplicateImages(fronts, shared) {
  const sharedHashes = new Map();
  for (const [i, file] of shared.entries()) {
    if (file) sharedHashes.set(await hashFile(file), `reused slot ${i + 2}`);
  }
  const clashes = [];
  for (const front of fronts) {
    const hit = sharedHashes.get(await hashFile(front));
    if (hit) clashes.push(`${front.split(/[\\/]/).pop()} is the same image as your ${hit}`);
  }
  return clashes;
}

/**
 * Build the ready-to-list variant set for ONE listing: shared defaults + variant
 * overrides + the copy stored on the path + a freshly allocated SKU.
 *
 * Copy is read from the path, never generated here. A run makes no AI calls.
 */
/**
 * `index` selects which of the stored copy variants this listing uses.
 *
 * A batch lists the same product many times over with one image each; taking
 * pool[index % size] means those listings go out with different wording instead of
 * the same paragraph repeated, without costing an AI call during the run.
 */
async function buildListing(path, index = 0, storefront = 'flipkart') {
  const out = [];
  for (const variant of path.variants) {
    if (!variant.copy && !variant.copyPool?.length) {
      throw new Error(
        `No saved copy for variant "${variant.label || variant.key}". ` +
          `Generate it once from the Copy panel, then run.`,
      );
    }
    const v = resolveVariant(path, variant);
    // Each listing prices itself a few rupees either side of the seller's figure,
    // so a batch does not go out as fifty identical prices. Capped at the MRP,
    // which the form refuses to be beaten. Every variant row draws its own, which
    // is safe because no two variants on a path sit closer together than the
    // spread — checked across all of them before this went in.
    //
    // The storefront decides the band: here the figure is what the customer pays,
    // so it may drift both ways. On Meesho it is the seller's settlement and only
    // drifts up — see JITTER_BANDS.
    v.sellingPrice = jitterPrice(v.sellingPrice, v.mrp, storefront);
    v.sku = await allocateSku(variant.skuPattern || path.skuPattern);
    v.modelNumber = v.sku; // Model Number mirrors the SKU exactly.
    const pool = variant.copyPool?.length ? variant.copyPool : [variant.copy];
    Object.assign(v, pool[index % pool.length]);

    // Append the SKU to Model Name when the path asks for it. This has to happen
    // here rather than in the stored copy: the SKU is allocated per listing, so a
    // baked-in one would be identical across every listing on the path — and it must
    // come after the copy is merged, since the copy carries its own modelName.
    if (path.appendSkuToModelName && v.modelName && !v.modelName.includes(v.sku)) {
      v.modelName = fitModelName(v.modelName, ` ${v.sku}`);
    } else if (v.modelName) {
      v.modelName = fitModelName(v.modelName);
    }

    out.push(v);
  }
  return out;
}

/**
 * POST /api/run/stop — end the run at its next checkpoint.
 *
 * Deliberately cooperative rather than killing the browser: the session stays
 * signed in, and whatever is on screen can be looked at and deleted. The run stops
 * between steps, so the wait is seconds rather than the rest of the batch.
 */
router.post('/stop', (_req, res) => {
  if (!getActiveRun()) return res.status(409).json({ error: 'No run is in progress.' });
  requestStop();
  // Stop has always meant the runs that are going, not the queue behind them — and
  // with each browser taking its own next path, "it stopped and then carried on"
  // is what it looks like from the outside unless it is said plainly here.
  const waiting = listQueue().length;
  broadcast({
    type: 'info',
    text:
      'Stopping after the current step…' +
      (waiting
        ? ` ${waiting} run${waiting === 1 ? '' : 's'} still queued — clear the queue if you want everything to stop.`
        : ''),
  });
  res.json({ stopping: true, queued: waiting });
});

// ─── POST /api/run/preview — allocate SKUs and show what would be listed ──────
// Reads stored copy; touches neither Gemini nor the browser.
router.post('/preview', async (req, res) => {
  try {
    const path = await getPath(req.body.pathId);
    if (!path) return res.status(404).json({ error: 'Path not found.' });
    // Preview allocates real SKUs from the ledger, so an archived path would burn
    // them for a listing that cannot be made.
    const shelved = archivedBlocker(path);
    if (shelved) return res.status(400).json({ error: shelved });
    res.json({ variants: await buildListing(path) });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

/**
 * POST /api/run/send-to-qc — submit a draft that was left for review.
 *
 * The normal flow ends on a validated draft so a human can look at it; this is how
 * that draft gets submitted afterwards without rebuilding it. Body: { url } to open
 * the draft first, otherwise it acts on whatever the browser is showing.
 *
 * Uses a real Playwright click: Flipkart's React buttons ignore a programmatic
 * element.click(), which looks like a successful submit that never happened.
 */
router.post('/send-to-qc', async (req, res) => {
  const log = (text) => broadcast({ type: 'info', text });
  try {
    const { page } = await getSession(log);
    if (req.body?.url) {
      await page.goto(String(req.body.url), { waitUntil: 'domcontentloaded' });
      await page.waitForTimeout(10000);
    }
    const { problems, submittable } = await L.verifyReady(page);
    if (!submittable) {
      return res.status(400).json({ error: `Not submittable — ${problems.join('; ')}` });
    }
    await L.sendToQc(page, log);
    broadcast({ type: 'success', text: 'Sent to QC.' });
    res.json({ sent: true });
  } catch (err) {
    broadcast({ type: 'error', text: err.message });
    res.status(500).json({ error: err.message });
  }
});

// ─── POST /api/run — drive the real listings ─────────────────────────────────
// `frontImages` is an array of absolute paths: one listing per image, run
// sequentially in a single browser session.
//
// The run is claimed before the checks, not after them. Hashing every photo of a
// large variant set outlasts a client's patience, and a second request arriving in
// the meantime passed the same check: on 2026-11-01 three runs drove one browser at
// once and wrecked each other's forms.
/** The storefronts a request body asks for, however it asks. */
const storefrontsOf = (body = {}) =>
  (Array.isArray(body.partners) && body.partners.length
    ? body.partners
    : [body.partner || 'flipkart']
  ).map((p) => String(p).toLowerCase());

router.post('/', async (req, res) => {
  // Per browser, not per app. Flipkart being busy is no reason to refuse a run on
  // Meesho — they are different accounts in different windows.
  const wanted = lanesOf(storefrontsOf(req.body));
  const busy = wanted.filter((lane) => getActiveRun(lane));
  if (busy.length) {
    const names = busy.flatMap((lane) => getActiveRun(lane)?.storefronts || [lane]);
    return res.status(409).json({
      error: `A run is already using ${names.join(' and ')}. Add this one to the queue instead.`,
    });
  }
  // Held from here rather than from the first listing: the checks before a browser
  // opens take seconds, and a queued job must not take the browser during them.
  const reservation = Symbol('run');
  for (const lane of wanted) {
    setActiveRun(lane, { pathId: req.body?.pathId, starting: true, token: reservation });
  }
  try {
    await run(req, res);
  } finally {
    // Each lane gives itself back as it finishes; this is for the ones that never
    // started, when the run was refused before any listing. The token is why it is
    // safe to do at the end: a browser that finished early and took a queued path
    // is no longer holding this reservation, and is left alone.
    for (const lane of wanted) clearActiveRun(lane, reservation);
    // Whatever was queued while this ran can have the browsers now.
    drain();
  }
});

// ─── Queue ─────────────────────────────────────────────────────────────────────

/**
 * Collects what a route would have sent back, so a queued job can go through the
 * very same run() the Run panel's button goes through.
 *
 * The alternative was splitting run() into a validate half and an execute half and
 * calling them separately — two call paths through five hundred lines of checks
 * that have each been earned by a listing that went out wrong. One path is worth
 * more than a tidier signature.
 */
function collector() {
  return {
    code: 200,
    error: null,
    status(code) {
      this.code = code;
      return this;
    },
    json(payload) {
      if (this.code >= 400) this.error = payload?.error || 'refused';
      return this;
    },
  };
}

/**
 * Run one browser's share of a queued job. Called by the queue, never by a route.
 *
 * A job asked for Flipkart and Meesho; this runs the storefronts belonging to the
 * one browser named by `lane`, and the other browser's share is a separate call
 * that may happen an hour later, or may already have happened. The run itself does
 * not need to know: it is handed the storefronts for this lane and nothing else,
 * which is the same thing the Run panel does when a seller picks one.
 */
export async function runQueuedJob(job, lane = 'seller-hub') {
  const mine = (job.storefronts || []).filter((s) => laneOf(s) === lane);
  if (!mine.length) return;
  const body =
    job.kind === 'meesho' ? job.body : { ...job.body, partner: mine[0], partners: mine };
  broadcast({
    storefront: mine[0],
    type: 'info',
    text:
      `━━ From the queue${job.profileName ? ` (${job.profileName})` : ''}: ` +
      `${job.pathName} on ${mine.join(' and ')} ━━`,
  });
  try {
    const res = collector();
    if (job.kind === 'meesho') await runMeesho({ body }, res);
    else await run({ body }, res);
    // A refusal means it never began, and a run that never began never says it
    // finished — so the page would sit showing a run that is not happening, with
    // its button stuck on Add to queue and no way back short of a reload. Every
    // path out of here that announced a start has to announce an end, the
    // unexpected throw included.
    if (res.error) {
      broadcast({ type: 'error', text: `${job.pathName}: ${res.error}` });
      // The reason travels with the event: it is what the end-of-queue report shows
      // against a path that never started.
      broadcast({
        type: 'event',
        event: 'run-finished',
        pathName: job.pathName,
        profileName: job.profileName || '',
        storefronts: mine,
        stillRunning: activeCount(),
        done: [],
        failed: [],
        report: [],
        error: res.error,
      });
    }
  } catch (err) {
    broadcast({ type: 'error', text: `${job.pathName}: ${err.message}` });
    broadcast({
      type: 'event',
      event: 'run-finished',
      pathName: job.pathName,
      profileName: job.profileName || '',
      storefronts: mine,
      stillRunning: activeCount(),
      done: [],
      failed: [],
      report: [],
      error: err.message,
    });
  }
  // The lane lock is the run's own: it is taken when that lane starts listing and
  // given back the moment it stops, which is how the next path reaches this
  // browser without waiting for the other one. Nothing to release here.
}

/**
 * GET /api/run/status — is a run going, and how far in.
 *
 * The socket says the same thing the moment a page connects, which is what fixes a
 * refresh. This is here because a page may ask before its socket is up, and because
 * it makes the state something you can look at rather than infer.
 */
router.get('/status', (_req, res) => res.json(runStatus()));

router.get('/queue', (_req, res) => res.json(listQueue()));

/**
 * POST /api/run/queue — hold a run until the browser is free.
 *
 * Body: { kind: 'run' | 'meesho', body: <the run request> }. The body is kept whole
 * and checked again by run() when its turn comes, which is the check that counts —
 * what happens here is only so an obviously impossible job is refused while the
 * seller is still looking at the panel, rather than an hour later into an empty room.
 */
router.post('/queue', async (req, res) => {
  const kind = req.body?.kind === 'meesho' ? 'meesho' : 'run';
  const body = req.body?.body || {};
  const path = await getPath(body.pathId);
  if (!path) return res.status(404).json({ error: 'Path not found.' });
  const shelved = archivedBlocker(path);
  if (shelved) return res.status(400).json({ error: shelved });

  // Settled now, not when its turn comes: the body is replayed as it stands, and a
  // job queued for one seller must not run as another because the page has since
  // been switched to a different profile.
  const profile = await resolveProfile(body.profile || path.profile);
  if (path.profile !== profile.id) {
    return res.status(400).json({
      error: `"${path.name}" belongs to ${path.profile}, not ${profile.name}.`,
    });
  }
  const notTheirs = profileBlocker(
    profile,
    kind === 'meesho'
      ? ['meesho']
      : Array.isArray(body.partners) && body.partners.length
        ? body.partners
        : [body.partner || 'flipkart'],
  );
  if (notTheirs) return res.status(400).json({ error: notTheirs });

  const fronts = (Array.isArray(body.frontImages) ? body.frontImages : []).filter(Boolean);
  if (!fronts.length) return res.status(400).json({ error: 'Select at least one Front View image.' });
  const cycles = Math.min(Math.max(Number(body.repeat) || 1, 1), 99);
  res.json(
    enqueue({
      kind,
      body: { ...body, profile: profile.id },
      pathId: path.id,
      pathName: path.name,
      profile: profile.id,
      profileName: profile.name,
      listings: fronts.length * cycles,
      storefronts:
        kind === 'meesho'
          ? ['meesho']
          : Array.isArray(body.partners) && body.partners.length
            ? body.partners
            : [body.partner || 'flipkart'],
      sendToQc: kind === 'meesho' ? Boolean(body.submit) : Boolean(body.sendToQc),
    }),
  );
});

router.delete('/queue/:id', (req, res) => {
  const gone = removeJob(req.params.id);
  if (!gone) return res.status(404).json({ error: 'That run is not in the queue.' });
  res.json(gone);
});

router.delete('/queue', (_req, res) => res.json({ removed: clearQueue() }));

/**
 * The whole of POST /api/run, every storefront the body asks for, in one run.
 *
 * Exported so a check can drive a real run — lane split, events, report and all —
 * without a socket or an HTTP server in front of it. The route above is the only
 * caller in the app; the queue goes through runQueuedJob, one browser at a time.
 */
export { run as runRequest };

async function run(req, res) {
  const {
    pathId,
    frontImages = [],
    variantImages = {},
    sendToQc = false,
    // Which storefront to list on. Flipkart and Shopsy are separate catalogues
    // behind one Seller Hub: listing on one does not list on the other, so the same
    // path is run once per storefront.
    partner = 'flipkart',
    // One upload, listed on several storefronts in turn. The same images and the
    // same repeat count go to each; every listing still gets its own SKU.
    partners,
    // How many times to repeat the whole selection. Flipkart, unlike Meesho, accepts
    // any number of listings carrying the same photo, so 5 images with repeat 4 means
    // 20 listings — each still gets its own freshly allocated SKU.
    repeat = 1,
    // One-off replacements for the reused slots, keyed img2..img5. Scoped to this
    // run only — the path's stored images are left alone, so a one-listing swap
    // leaves no residue to remember to undo.
    sharedOverrides = {},
  } = req.body;
  const path = await getPath(pathId);
  if (!path) return res.status(404).json({ error: 'Path not found.' });
  const shelved = archivedBlocker(path);
  if (shelved) return res.status(400).json({ error: shelved });

  // Whose run this is, and whether the path is theirs. A path belongs to one profile
  // for its whole life; a mismatch is a stale page, never a reason to guess.
  const profile = await resolveProfile(req.body.profile);
  if (path.profile !== profile.id) {
    return res.status(400).json({
      error:
        `"${path.name}" belongs to another profile (${path.profile}), not ${profile.name}. ` +
        `Reload the page and pick it again.`,
    });
  }

  const storefronts = (Array.isArray(partners) && partners.length ? partners : [partner]).map((p) =>
    String(p).toLowerCase(),
  );
  const known = [...PARTNERS, 'meesho'];
  const unknown = storefronts.find((p) => !known.includes(p));
  if (unknown) return res.status(400).json({ error: `Unknown storefront "${unknown}".` });

  // Which storefronts this seller may use at all. Flipkart allows one seller account
  // per machine, so the relatives' profiles are Meesho-only — and listing their
  // stock into the Flipkart account that is signed in here would be unpickable
  // afterwards.
  const notTheirs = profileBlocker(profile, storefronts);
  if (notTheirs) return res.status(400).json({ error: notTheirs });

  // A path may declare the storefronts it belongs on. Some structures simply do not
  // exist everywhere: the baby towel variation varies by Brand Color, and Shopsy's
  // Bath Towel vertical offers only Pack of and Size as axes — so a Shopsy run filled
  // three tabs over four minutes and then failed at the variant step, every time.
  // Refusing here says so in a second instead.
  const allowed = Array.isArray(path.storefronts) && path.storefronts.length ? path.storefronts : null;
  if (allowed) {
    const refused = storefronts.find((p) => !allowed.includes(p));
    if (refused) {
      return res.status(400).json({
        error:
          `"${path.name}" is not listed on ${refused}. It is set up for ${allowed.join(' and ')}.` +
          (refused === 'shopsy' ? ' Shopsy has no Brand Color variant axis on this vertical.' : ''),
      });
    }
  }

  // Meesho is checked BEFORE anything is listed anywhere. Finding out at the
  // handover means a Flipkart batch has already gone out and the run then fails.
  if (storefronts.includes('meesho')) {
    const blocker = meeshoBlocker(path);
    if (blocker) return res.status(400).json({ error: blocker });
    const noSeller = sellerBlocker(profile, path);
    if (noSeller) return res.status(400).json({ error: noSeller });
  }

  // Shopsy for the same reason, and it costs more to find out late here: a path
  // that pins its own shopsyVerticalPath gets past the vertical and the brand, so
  // the throw lands in fillTabs — after five images have been uploaded, leaving a
  // part-built draft behind on every attempt.
  if (storefronts.includes('shopsy')) {
    const blocker = shopsyBlocker(path);
    if (blocker) return res.status(400).json({ error: blocker });
  }

  const selected = Array.isArray(frontImages) ? frontImages : [frontImages];
  if (!selected.length) {
    return res.status(400).json({ error: 'Select at least one Front View image.' });
  }
  if (selected.length > MAX_BATCH) {
    return res.status(400).json({ error: `Too many images — the limit is ${MAX_BATCH} per run.` });
  }

  const cycles = Math.min(Math.max(Number(repeat) || 1, 1), 99);
  // Repeat the selection as a whole cycle rather than consecutively per image, so a
  // run that is stopped part-way has produced a balanced spread of the set.
  const fronts = Array.from({ length: cycles }, () => selected).flat();

  // A variant path batches too: listing i takes the i-th Front View from the parent
  // AND from every variant, so N photos per variant produce N listings each
  // carrying the full variant set. It used to be capped at one listing at a time
  // because only a single photo per variant could be supplied.
  //
  // Slots 2-5 stay fixed across the batch, exactly as they do for a plain path —
  // only the Front Views vary per listing.
  const imageVariants = path.variants.filter(variantNeedsImage);
  const variantFronts = {};
  for (const v of imageVariants) {
    const raw = variantImages[v.key];
    const list = (Array.isArray(raw) ? raw : raw ? [raw] : []).filter(Boolean);
    // Repeat per cycle so the variant selections stay aligned with `fronts`.
    variantFronts[v.key] = Array.from({ length: cycles }, () => list).flat();
  }
  // Meesho needs a front for EVERY variant, including those that share the parent's
  // photo on Flipkart, so it lines up its own set — checked now, before Flipkart lists.
  let meeshoFronts = {};
  if (storefronts.includes('meesho')) {
    const lined = meeshoVariantFronts(path, variantImages, cycles, fronts.length);
    if (lined.error) return res.status(400).json({ error: lined.error });
    meeshoFronts = lined.fronts;
  }
  const missingVariantImage = imageVariants.filter((v) => !variantFronts[v.key].length);
  if (missingVariantImage.length) {
    return res.status(400).json({
      error: `Front View image missing for: ${missingVariantImage.map((v) => v.label || v.key).join(', ')}`,
    });
  }
  // Counts must match exactly. Zipping a short list would silently pair the wrong
  // photo with the wrong listing, which is invisible until the listings are live.
  const uneven = imageVariants
    .filter((v) => variantFronts[v.key].length !== fronts.length)
    .map((v) => `${v.label || v.key}: ${variantFronts[v.key].length / cycles}`);
  if (uneven.length) {
    return res.status(400).json({
      error:
        `Every variant needs the same number of Front View images — ` +
        `${path.variants[0].label || 'main listing'}: ${selected.length}, ${uneven.join(', ')}.`,
    });
  }

  // Fail before opening a browser if the copy was never generated.
  try {
    await buildListing(path);
  } catch (err) {
    return res.status(400).json({ error: err.message });
  }

  // …and before building a listing Flipkart will only reject at QC.
  try {
    const shared = await resolveShared(pathId, sharedOverrides);
    // Check the distinct selection, not the repeated list — repeats are deliberate
    // here and hashing the same file 99 times proves nothing.
    const clashes = await findDuplicateImages(
      [...new Set([...selected, ...Object.values(variantFronts).flat()])],
      shared,
    );
    // A variant that overrides one of its reused slots is checked against ITS set,
    // not the parent's — otherwise a 1-pack whose Front View is the same photo as
    // its own slot-4 pack shot sails past this guard and dies at QC instead.
    for (const v of path.variants.slice(1)) {
      const list = [...new Set(variantFronts[v.key] || [])];
      if (!list.length) continue;
      const own = await variantSharedImagePaths(pathId, v.key, shared);
      if (own.every((f, i) => f === shared[i])) continue;
      for (const hit of await findDuplicateImages(list, own)) {
        clashes.push(`${v.label || v.key}: ${hit}`);
      }
    }
    if (clashes.length) {
      return res.status(400).json({
        error:
          `Duplicate image: ${clashes.join('; ')}. Flipkart fails the whole listing at QC ` +
          `(DUPLICATE_IMAGE_FOUND) when two slots hold the same photo — pick a different Front View.`,
      });
    }

    // Every variant must go out with the SAME number of photos.
    //
    // A buyer flipping between pack sizes on one product page sees a different
    // number of pictures per option otherwise, and it reads as a broken listing.
    // It is also the quiet failure mode of per-variant overrides: drop an img4 in
    // one variant's folder and forget the others and nothing complains — the run
    // just uploads five photos for one option and four for the next.
    if (imageVariants.length) {
      const counts = [
        { label: `${path.variants[0].label || 'parent'} (parent)`, n: 1 + shared.filter(Boolean).length },
      ];
      for (const v of imageVariants) {
        const own = await variantSharedImagePaths(pathId, v.key, shared);
        counts.push({ label: v.label || v.key, n: 1 + own.filter(Boolean).length });
      }
      const distinct = [...new Set(counts.map((c) => c.n))];
      if (distinct.length > 1) {
        return res.status(400).json({
          error:
            `Variants would get different numbers of images — ` +
            `${counts.map((c) => `${c.label}: ${c.n}`).join(', ')}. ` +
            `Every variant needs the same count, or the product page shows a different ` +
            `number of photos per pack size.`,
        });
      }
    }
  } catch (err) {
    return res.status(400).json({ error: `Could not read the images: ${err.message}` });
  }

  // Said once here rather than by whoever asked for the run, so every page learns
  // it — the tab that pressed the button, a second tab, and a tab that loads an
  // hour later and asks for the state on connect.
  broadcast({
    type: 'event',
    event: 'run-started',
    pathId,
    pathName: path.name,
    profile: profile.id,
    profileName: profile.name,
  });
  res.json({ started: true, total: fronts.length, images: selected.length, cycles });

  const log = (text) => broadcast({ type: 'info', text });
  const fail = (text) => broadcast({ type: 'error', text });

  /**
   * Which browser each storefront is listed in.
   *
   * Flipkart and Shopsy are two catalogues of one Seller Hub account, reached by
   * switching the partner inside a single signed-in browser profile — so they can
   * only take turns, and a second copy of that profile cannot be opened at all
   * (Chromium locks the directory, and the sign-in is OTP-gated anyway). Meesho is
   * a different account in a different profile with its own window, which has
   * nothing to say to the other one.
   *
   * So the storefronts are grouped by browser, and the groups run at the same time.
   * A hundred images on Flipkart and Meesho used to be two hours end to end, one
   * after the other; it is now the longer of the two.
   */
  /**
   * This run's own stop check.
   *
   * Stop is a moment rather than a flag (see requestStop), and this run compares it
   * against when it began. A lane that picks up the next path a moment after Stop
   * was pressed for the one before it is not stopped by it, and the run that was
   * actually running is — which a single shared flag could not tell apart once
   * two of them could be in flight.
   */
  const startedAt = Date.now();
  const stop = stopperFor(startedAt);
  /**
   * Who owns a bar on the page.
   *
   * A run's bars used to be cleared by storefront when it finished, which was right
   * while a storefront belonged to one run at a time. It no longer does: Meesho can
   * be four listings into the next path by the time Flipkart finishes this one, and
   * clearing "the meesho bar" then wiped a bar belonging to somebody else — the
   * count started again from nothing with no total against it. A run only clears
   * the bars still stamped with its own name.
   */
  const runId = `${pathId}:${startedAt}`;

  const hub = storefronts.filter((s) => s !== 'meesho');
  const lanes = [];
  if (hub.length) lanes.push({ id: 'seller-hub', storefronts: hub });
  if (storefronts.includes('meesho')) lanes.push({ id: 'meesho', storefronts: ['meesho'] });
  const parallel = lanes.length > 1;

  /**
   * Does this line need to say who said it?
   *
   * Asked as the line is written, not once at the start, because a run no longer
   * knows at the start how much company it will have. Two browsers that set off
   * on one path end up on different paths — each its own single-lane run, each
   * writing into the same log — and an untagged "listing 7/30" from either of
   * them is unreadable. More than one browser listing means the line is tagged;
   * a quiet night with one browser reads exactly as it did.
   */
  const crowded = () => parallel || activeCount() > 1;

  /**
   * This storefront's voice in the log.
   *
   * The storefront rides along on the message whether or not the line is tagged,
   * so the page can count the right bar either way.
   */
  const voice = (storefront) => ({
    log: (text) => broadcast({ storefront, tag: crowded() ? storefront : '', type: 'info', text }),
    fail: (text) => broadcast({ storefront, tag: crowded() ? storefront : '', type: 'error', text }),
  });
  // Everything listed across every storefront, for the finishing event.
  const allDone = [];
  /**
   * One entry per storefront, kept as each finishes.
   *
   * `done` and `failed` are emptied at the top of every storefront's turn, so by the
   * time the run ends they hold the last storefront and nothing else — which is all
   * the finishing event used to carry. List on Flipkart and Shopsy and the report
   * was Shopsy's, with Flipkart's thirty listings nowhere, as though they had not
   * happened. Each storefront's result is copied out here before the next one
   * clears the counters.
   */
  const report = [];

  try {
    const shared = await resolveShared(pathId, sharedOverrides);
    // Trailing slots may be empty — see sharedImagesReady(). A hole in the middle
    // is still rejected, because that is what a failed upload looks like.
    if (!shared[0]) {
      throw new Error('Images 2–5 are not uploaded for this path. Add them in Path settings.');
    }
    const gap = shared.findIndex((p) => !p);
    if (gap !== -1 && shared.slice(gap).some(Boolean)) {
      throw new Error(
        `Reused image slot ${gap + 2} is empty but a later slot is filled — ` +
          `an upload probably failed. Re-check the images for this path.`,
      );
    }
    for (const [slot, file] of Object.entries(sharedOverrides)) {
      log(`Using a one-off image for ${slot}: ${String(file).split(/[\\/]/).pop()}`);
    }

    if (cycles > 1) {
      log(`Repeating ${selected.length} image(s) × ${cycles} = ${fronts.length} listings.`);
    }

    /**
     * One lane: its storefronts, one after another, in its own browser.
     *
     * Everything a lane touches past this point is its own — its page, its
     * counters, its retry tally. What the two share is read-only (the images, the
     * path) or serialised behind its own lock (the SKU ledger). `report` and
     * `allDone` are appended from both, which is safe: this is one event loop, and
     * a push does not yield.
     */
    const runLane = async (lane) => {
      // The lane is this run's for as long as it is listing, and free the moment it
      // is not — which is the whole point: Meesho handing its browser back while
      // Flipkart is still going is what lets the queue start the next path on it.
      //
      // Unless the queue is holding that browser for a job of its own, which it
      // does for the whole job rather than for each listing inside it: then the
      // browser goes back to the queue, not to anybody who asks. The Run panel's
      // reservation covers only the checks before listing starts, so that one is
      // simply released.
      const before = getActiveRun(lane.id);
      setActiveRun(lane.id, { pathId, pathName: path.name, storefronts: lane.storefronts });
      try {
        await listLane(lane);
      } finally {
        if (before?.holds === 'job') setActiveRun(lane.id, before);
        else clearActiveRun(lane.id);
        // Whatever is waiting for this browser can have it now, without waiting for
        // the other lane to finish its path.
        drainLane(lane.id);
      }
    };

    const listLane = async (lane) => {
      for (const storefront of lane.storefronts) {
        const { log: say, fail } = voice(storefront);

        /**
         * What the run is looking at, for anything that wants to photograph it.
         *
         * Updated as the batch moves; read by the stall watchdog, which fires from
         * a timer rather than from inside the listing it is describing.
         */
        const nowOn = { where: '', page: null };

        // Every line this lane says is a sign of life. Silence for a quarter of an
        // hour is not slowness, it is a hang — and a hang at 2am used to leave
        // nothing behind but a log whose last line was six hours old.
        const watch = watchProgress({
          onStall: async (quietMs) => {
            const mins = Math.round(quietMs / 60_000);
            const howLong = mins >= 1 ? `${mins} minutes` : `${Math.round(quietMs / 1000)} seconds`;
            fail(
              `⚠ Nothing has happened on ${storefront} for ${howLong}. A picture of the ` +
                'screen is in the trouble log; the run has not been interrupted.',
            );
            await note({
              kind: 'stall',
              what: `nothing happened for ${howLong}`,
              storefront,
              profile: profile.name || '',
              pathName: path.name,
              where: nowOn.where,
              page: nowOn.page,
              lines: recentLines().slice(-12).map((l) => l.text || ''),
            });
          },
        });
        const log = (text) => {
          watch.beat();
          say(text);
        };

        if (storefronts.length > 1) log(`━━ ${storefront.toUpperCase()} ━━`);

        /**
         * Per storefront, so one that cannot even start still says so.
         *
         * A storefront that throws before its first listing — Flipkart wanting an
         * OTP, a browser that will not launch — used to leave no row in the report
         * at all: the morning's summary showed Meesho's thirty and simply omitted
         * Flipkart, as though it had never been asked for. The row is worth more
         * than its absence.
         */
        try {
          if (storefront === 'meesho') {
            const { listed, errors } = await runMeeshoBatch({
              path, pathId, fronts, variantFronts: meeshoFronts, submit: sendToQc, log, profile,
              stop, runId,
              // So a Meesho stall is photographed too, not just noted.
              onPage: (p) => {
                nowOn.page = p;
              },
              onWaiting: (what) =>
                broadcast({ storefront: 'meesho', type: 'event', event: 'waiting', what }),
            });
            allDone.push(...listed);
            report.push({
              storefront,
              listed: listed.length,
              failed: errors.length,
              items: listed,
              errors,
            });
            continue;
          }

          const done = [];
          const failed = [];
          let { page, context } = await getSession(log, { stop });
          broadcast({
            storefront,
            type: 'event',
            event: 'batch-start',
            runId,
            pathName: path.name,
            total: fronts.length,
          });

          // How many second chances each listing has had. Only the environment earns one.
          const retried = new Map();
          // And which trouble-log entry is waiting to hear how each one turned out.
          const troubled = new Map();

          for (let i = 0; i < fronts.length; i++) {
            const front = fronts[i];
            const label = `listing ${i + 1}/${fronts.length}`;
            nowOn.where = label;
            // Taken before the work, read in the catch: it is the only way to tell a
            // listing that failed from one that was interrupted by a sleeping machine.
            const mark = sleepMark();

            try {
              // Between listings: the cheapest place to stop, since nothing is half-built.
              stop();

              // And the cheapest place to replace a tired tab. Fifty listings is fifty
              // rounds of a heavy single-page app building and tearing down the same
              // form, and the memory does not all come back — which is how a batch ends
              // up looking at "Aw, Snap! Out of Memory" at three in the morning. A tab
              // close to its limit is swapped for a fresh one here, where nothing is
              // half-built and it costs a few seconds.
              page = await restingTab(page, context, log);
              nowOn.page = page;

              // SKUs are allocated per listing, so each one in the batch is unique.
              const resolved = await buildListing(path, i, storefront);
              const parent = resolved[0];
              broadcast({
                storefront,
                type: 'event',
                event: 'item-start',
                index: i,
                total: fronts.length,
                sku: parent.sku,
                skus: listingSkus(resolved),
              });
              log(`── ${label} · ${describeListing(resolved)} ──`);

              // A path may pin the full category path for either storefront. Addressing a
              // vertical by its whole branch rather than a leaf name is what stops two
              // same-named leaves in different branches being confused for each other.
              const wantedVertical =
                storefront === 'shopsy'
                  ? path.shopsyVerticalPath || verticalFor(path.vertical, storefront)
                  : path.verticalPath || path.vertical;
              // Twice at most. The Flipkart/Shopsy switch can flip back to the storefront
              // used last after it has been set, and the other storefront's form then opens
              // under the same vertical name. Nothing is uploaded until after this, so going
              // back and choosing again costs half a minute — failing cost the listing.
              for (let attempt = 1; ; attempt++) {
                await L.selectVertical(page, wantedVertical, log, {
                  partner: storefront,
                  stop,
                });
                stop();
                await L.selectBrand(page, profile.brand || path.brand, log);
                try {
                  L.assertStorefront(page, storefront);
                  break;
                } catch (err) {
                  if (attempt >= 2) throw err;
                  log(`↻ ${err.message.split(' — ')[0]} — choosing the vertical again.`);
                }
              }
              stop();
              // Checked before the images especially: a wrong image is the reason to stop,
              // and stopping here means nothing has been uploaded yet.
              await L.uploadImages(page, [front, ...shared], log);
              stop();

              await L.fillTabs(page, path, parent, log, { partner: storefront });
              stop();
              // Slots 2–5 per variant: the path's reused set, with any per-variant file
              // (typically the slot-4 pack-size shot) swapped in.
              const variantShared = {};
              for (const v of path.variants.slice(1)) {
                variantShared[v.key] = await variantSharedImagePaths(pathId, v.key, shared);
              }
              // This listing's slice of the batch: the i-th Front View for each variant.
              const listingVariantImages = {};
              for (const v of imageVariants) listingVariantImages[v.key] = variantFronts[v.key][i];
              const { variants: onStorefront, columns } = variantsFor(
                resolved, path.variantColumns, storefront, path.vertical,
              );
              await L.fillVariants(
                page, onStorefront, log, columns, listingVariantImages, shared, variantShared,
              );

              const { states, problems, ready } = await L.verifyReady(page);
              // Whose counts these are, and which run they belong to. One slot for
              // all of them meant Shopsy's counts landed on top of Flipkart's with
              // nothing on screen to say they had changed hands.
              broadcast({ storefront, type: 'event', event: 'tabs', runId, states });

              if (!ready) {
                throw new Error(`Not ready for QC — ${problems.join('; ')}`);
              }
              log(`✓ ${label}: all tabs green.`);

              // The draft's own address — its requestId is what reopens it. Without this a
              // draft left for review can only be found again by hunting Listings in
              // Progress, and send-to-qc takes exactly this URL.
              const draftUrl = page.url();
              if (sendToQc) {
                await L.sendToQc(page, log);
              } else {
                log(`${label}: draft complete — not submitted (QC opt-in is off). Draft: ${draftUrl}`);
              }

              done.push({
                sku: parent.sku,
                text: describeListing(resolved),
                skus: listingSkus(resolved),
                url: draftUrl,
              });
              log(`${label} done: ${describeListing(resolved)}`);
              // It broke and then it worked. The entry stays — the seller wants to know
              // how often — but it stops being something to fix.
              if (troubled.has(i)) {
                await settle(troubled.get(i), 'fixed', { tries: (retried.get(i) || 0) + 1 });
                troubled.delete(i);
              }
              broadcast({
                storefront,
                type: 'event',
                event: 'item-done',
                runId,
                index: i,
                sku: parent.sku,
                skus: listingSkus(resolved),
                ok: true,
              });
            } catch (err) {
              // A stop is a decision, not a failure: end the batch quietly rather than
              // logging it as an error and pressing on to the next image.
              if (err instanceof RunStopped) {
                broadcast({
                  storefront,
                  type: 'event',
                  event: 'item-done',
                  runId,
                  index: i,
                  ok: false,
                  error: 'stopped',
                });
                broadcast({
                  storefront,
                  tag: crowded() ? storefront : '',
                  type: 'info',
                  text:
                    `Stopped during ${label}. Anything already on screen is left as a ` +
                    `part-built draft — delete it in the browser if it is not wanted.`,
                });
                break;
              }
              // Was it this listing that was wrong, or the machine it was running on?
              //
              // Two overnight batches have been interrupted by the house: the machine
              // slept for three hours mid-navigation one night and six the next, and the
              // listing that was in flight each time died on a form whose dropdowns had
              // emptied underneath it — "Available: / / / /" with every option blank.
              // Nothing was wrong with the listing. Nobody was awake to re-run it.
              const why = interruptionReason(err, sleptSince(mark));
              const crashed = pageCrashed(err);
              const used = retried.get(i) || 0;

              /**
               * Has the session gone?
               *
               * This is the one failure the app cannot do anything about. Flipkart's
               * sign-in ends with an OTP to the seller's phone, so a session that
               * expires at 1am stays expired however many times the listing is
               * rebuilt — and rebuilding is exactly what used to happen: three goes
               * at one listing, give up, move to the next, three goes, give up. Four
               * images were lost to it on the night this came from. Fifty would have
               * been, had it happened an hour earlier.
               *
               * So the run holds instead. Nothing is skipped, nothing is counted as
               * failed, and the moment somebody signs in it carries on with the same
               * listing. Checked by navigating, not by reading the error: a sign-in
               * wall throws whatever the step it interrupted would have thrown, and
               * the half-built draft is already lost by this point anyway.
               */
              const signedIn =
                crashed || !(await tabAnswers(page))
                  ? true
                  : await confirmSignedIn(page, log, stop);

              if (!signedIn) {
                const held = await note({
                  kind: 'login',
                  what: 'the Seller Hub session signed out',
                  detail: err.message,
                  storefront,
                  profile: profile.name || '',
                  pathName: path.name,
                  where: label,
                  outcome: 'open',
                  page,
                  lines: recentLines().slice(-12).map((l) => l.text || ''),
                });
                // On the bar, not just in the log: the seller looks at this page in
                // the morning, and a run that is holding must not read as a run that
                // is working.
                broadcast({ storefront, type: 'event', event: 'waiting', what: 'sign in' });
                let backIn = false;
                try {
                  backIn = await waitForSignIn(page, log, { stop });
                } finally {
                  broadcast({ storefront, type: 'event', event: 'waiting', what: '' });
                }
                if (backIn) {
                  await settle(held, 'fixed');
                  // The same listing, and no retry spent on it: nothing about it was
                  // wrong.
                  i -= 1;
                  continue;
                }
                // Still nobody. Stopping here leaves the rest of the batch unlisted
                // rather than burned — every one of them would fail the same way, and
                // a listing not attempted can be run tomorrow.
                await settle(held, 'given-up');
                fail(
                  `Still not signed in. Stopping ${storefront} here with ` +
                    `${fronts.length - i} listings unattempted — they are untouched and ` +
                    'can go out on the next run.',
                );
                break;
              }
              // A crashed tab gets one more go than the rest. Nothing about the listing
              // was wrong — Chromium simply ran out of memory holding the form — and the
              // seller's own fix, a reload, works nearly every time.
              const allowed = crashed ? 3 : 2;

              // Written down before the retry, settled after it. An interruption the
              // app gets over leaves no trace otherwise — one ⚠ three thousand lines
              // into a log nobody reads at 7am — and "this keeps happening" should be
              // a count the seller can see, not a feeling.
              const written = await note({
                kind: crashed ? 'crash' : why ? 'house' : 'listing',
                what: why || 'the listing itself failed',
                detail: err.message,
                storefront,
                profile: profile.name || '',
                pathName: path.name,
                where: label,
                tries: used + 1,
                outcome: 'open',
                // Offered even when the tab has died. Usually that comes back with no
                // picture and the reason why, which is worth recording in itself — and
                // when Chromium's own "Aw, Snap" page is still standing, that is exactly
                // the photograph the seller took by hand. Otherwise the picture is the
                // answer: a QC complaint, a dropdown that came back empty, a sign-in page
                // where the form should be.
                page,
                lines: recentLines().slice(-12).map((l) => l.text || ''),
              });
              troubled.set(i, written);

              if (why && used < allowed) {
                log(
                  `⚠ ${label} broke because ${why}. Building it again (try ${used + 2} of ${
                    allowed + 1
                  }) — the part-built draft is left behind, delete it in the browser if it is ` +
                    `not wanted.`,
                );
                try {
                  if (crashed) {
                    // Straight back in is the one way to crash again: the memory the dead
                    // tab was holding goes back to Windows on its own time, and the form
                    // that filled it is about to be loaded once more. The seller found the
                    // same thing by hand — a reload sometimes worked, a reload ten minutes
                    // later always did.
                    const breather = CRASH_BREATHERS_MS[used] ?? CRASH_BREATHERS_MS.at(-1);
                    const howLong =
                      breather < 60_000
                        ? `${Math.round(breather / 1000)} seconds`
                        : `${Math.round(breather / 60_000)} minutes`;
                    log(
                      `   Letting Chromium settle for ${howLong} first, so the memory the dead ` +
                        'tab was using is back before the form is loaded again.',
                    );
                    await pause(breather, stop);
                  }
                  await waitForNetwork({ log, stop });
                  // The browser may have died with the machine. getSession relaunches it
                  // when the handle is stale and signs back in when the session expired.
                  ({ page, context } = await getSession(log, { stop }));
                  retried.set(i, used + 1);
                  i -= 1;
                  continue;
                } catch (again) {
                  if (again instanceof RunStopped) {
                    broadcast({ storefront, type: 'event', event: 'item-done', runId, index: i, ok: false, error: 'stopped' });
                    break;
                  }
                  log(`The browser would not come back: ${again.message}`);
                  await settle(written, 'given-up', { detail: `and again: ${again.message}` });
                }
              }

              // One bad listing should not abandon the other 49.
              await settle(written, 'given-up', { tries: used + 1 });
              failed.push({ index: i, error: err.message });
              fail(`${label} failed: ${err.message} — in the trouble log.`);
              broadcast({ storefront, type: 'event', event: 'item-done', index: i, ok: false, error: err.message });
            }
          }

          const where = storefronts.length > 1 ? `${storefront}: ` : '';
          const summary = `${done.length} listed${failed.length ? `, ${failed.length} failed` : ''}`;
          broadcast({
            storefront,
            tag: crowded() ? storefront : '',
            type: failed.length ? 'error' : 'success',
            text: sendToQc
              ? `${where}Batch finished — ${summary}. Sent to QC: ${done.map((d) => d.text).join(', ') || 'none'}`
              : `${where}Batch finished — ${summary}. Drafts left for review: ${
                  done.map((d) => d.text).join(', ') || 'none'
                }`,
          });
          allDone.push(...done.map((d) => d.text));
          report.push({
            storefront,
            listed: done.length,
            failed: failed.length,
            items: done.map((d) => d.text),
            errors: failed.map((f) => `listing ${f.index + 1}: ${f.error}`),
          });
        } catch (err) {
          // A stop is the seller's decision: it ends the lane without a row calling
          // it a failure.
          if (err instanceof RunStopped) throw err;
          fail(`${storefront} could not run: ${err.message} — in the trouble log.`);
          // The whole storefront, not one listing: an OTP wall, a browser that will
          // not launch, a sign-in that has expired. These are the entries that are
          // nearly always still worth the seller's attention in the morning.
          await note({
            kind: 'browser',
            what: `${storefront} could not run at all`,
            detail: err.message,
            storefront,
            profile: profile.name || '',
            pathName: path.name,
            where: nowOn.where || 'before the first listing',
            outcome: 'given-up',
            page: nowOn.page,
            lines: recentLines().slice(-12).map((l) => l.text || ''),
          });
          report.push({
            storefront,
            listed: 0,
            failed: 0,
            items: [],
            errors: [err.message],
          });
        } finally {
          // The timer goes when the lane does, stall or no stall.
          watch.stop();
        }
      }
    };

    if (parallel) {
      log(
        `Listing on ${lanes
          .map((l) => l.storefronts.join(' then '))
          .join(' and ')} at the same time — one browser window each.`,
      );
    }
    // allSettled, not all: a lane that throws must not take the other one's
    // listings down with it. Flipkart asking for an OTP at midnight is exactly the
    // sort of thing that ends one lane and should leave the other listing.
    const ran = await Promise.allSettled(
      // A few seconds apart, not the same instant: see LANE_STAGGER_MS. Only the
      // second lane waits, and only to open its browser.
      lanes.map(async (lane, i) => {
        if (i) await new Promise((r) => setTimeout(r, i * LANE_STAGGER_MS));
        return runLane(lane);
      }),
    );
    for (const [i, outcome] of ran.entries()) {
      if (outcome.status === 'rejected' && !(outcome.reason instanceof RunStopped)) {
        fail(`${lanes[i].storefronts.join(' / ')} stopped: ${outcome.reason?.message || outcome.reason}`);
      }
    }
  } catch (err) {
    fail(err.message);
  } finally {
    // The report is what the page shows afterwards, so it goes out even when the run
    // threw part-way: the storefronts that did finish still listed what they listed.
    broadcast({
      type: 'event',
      event: 'run-finished',
      pathName: path.name,
      // Whose run this was. The server used to read the seller off the last
      // run-started it heard, which with two runs in flight is whichever started
      // most recently — not necessarily this one.
      profileName: profile.name,
      // Which bars this run owned, and whether anything else is still listing. The
      // page keeps a bar per storefront and a run no longer means the machine is
      // idle afterwards: the other browser may be halfway through another path.
      storefronts,
      runId,
      stillRunning: Math.max(0, activeCount() - lanes.length),
      done: allDone,
      // Every lane's failures, not the last one's. This used to be the counter the
      // storefront loop reused, which by the end held whichever storefront went
      // last — the same bug the per-storefront report was added to fix.
      failed: report.flatMap((r) => r.errors),
      report,
    });
  }
}

export default router;
