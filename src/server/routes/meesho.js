import express from 'express';
import crypto from 'crypto';
import fs from 'fs/promises';
import {
  broadcast,
  getActiveRun,
  setActiveRun,
  clearActiveRun,
  throwIfStopped,
  RunStopped,
  recentLines,
} from '../index.js';
import {
  getPath,
  allocateSku,
  sharedImagePaths,
  variantSharedImagePaths,
  resolveVariant,
} from '../store.js';
import { getMeeshoSession, isLoggedIn, signInAgain } from '../../browser/meesho/session.js';
import { createCatalog, MAX_PRODUCTS } from '../../browser/meesho/listing.js';
import { MAX_BATCH, archivedBlocker, CRASH_BREATHERS_MS } from '../constants.js';
import { jitterPrice } from '../price.js';
import { drainLane } from '../queue.js';
import { interruptionReason, pause, waitForNetwork } from '../../host/outage.js';
import { restingTab, tabAnswers, pageCrashed } from '../../browser/tab.js';
import { note, settle } from '../../host/trouble.js';
import { sleepMark, sleptSince } from '../../host/sleep.js';
import {
  resolveProfile,
  profileBlocker,
  sellerBlocker,
  meeshoAccount,
  applySeller,
} from '../profiles.js';

const router = express.Router();

const hashFile = async (file) =>
  crypto.createHash('md5').update(await fs.readFile(file)).digest('hex');

/**
 * A multi-variant path lists on Meesho as ONE catalog holding every variant as its
 * own product — Meesho's form of a variation listing. (Until 2026-10-31 only the
 * first variant was listed and _SET paths were skipped; the seller reversed both.)
 *
 * Every product needs its own front image, the parent's included, so on Meesho
 * every variant after the first needs a photo — even the Seating Capacity and Size
 * variants that share the parent's photo on Flipkart. Table Cloths and the other
 * home categories offer only Free Size, so a 60x90 cover cannot be a size row
 * beside the 40x60; it is a second product, and a second product needs a picture.
 */
export const meeshoImageVariants = (path) => path.variants.slice(1);

/** One product's Meesho values: the path's, with the variant's own on top. */
export const meeshoFor = (path, variant) => ({ ...path.meesho, ...(variant.meesho || {}) });

/**
 * The per-variant fronts lined up with the parent's, or the reason they cannot be.
 * Counts must match exactly: zipping a short list would pair the wrong photo with
 * the wrong product, which is invisible until the catalog is live.
 */
export function meeshoVariantFronts(path, variantImages = {}, cycles, total) {
  const out = {};
  const missing = [];
  const uneven = [];
  for (const v of meeshoImageVariants(path)) {
    const raw = variantImages[v.key];
    const list = (Array.isArray(raw) ? raw : raw ? [raw] : []).filter(Boolean);
    out[v.key] = Array.from({ length: cycles }, () => list).flat();
    if (!list.length) missing.push(v.label || v.key);
    else if (out[v.key].length !== total) uneven.push(`${v.label || v.key}: ${list.length}`);
  }
  if (missing.length) {
    return { error: `Meesho needs a front image for every variant — missing: ${missing.join(', ')}` };
  }
  if (uneven.length) {
    return { error: `Every variant needs the same number of front images as the main one — ${uneven.join(', ')}.` };
  }
  return { fronts: out };
}

/**
 * One product's resolved data, with a freshly allocated SKU.
 *
 * `index` picks the stored copy variant, so a batch of the same product goes out
 * with different titles and descriptions rather than the same words every time.
 */
async function buildOne(path, variant, index = 0) {
  if (!variant.copy && !variant.copyPool?.length) {
    throw new Error(
      `No saved copy for "${variant.label || variant.key}". Generate it from the Copy panel first.`,
    );
  }
  const v = resolveVariant(path, variant);
  v.sku = await allocateSku(variant.skuPattern || path.skuPattern);
  const pool = variant.copyPool?.length ? variant.copyPool : [variant.copy];
  Object.assign(v, pool[index % pool.length]);
  return v;
}

/**
 * The three reused images that follow each product's front.
 *
 * Meesho caps a product at four images against Flipkart's five, so slot 4 is the
 * one that does not fit — the seller's choice is slots 2, 3 and 5. A variant with
 * its own file in one of those slots (the wall organiser's pack shots) gets it.
 */
async function reusedImages(pathId, variantKey = null) {
  const shared = await sharedImagePaths(pathId);
  const slots = variantKey ? await variantSharedImagePaths(pathId, variantKey, shared) : shared;
  const [img2, img3, , img5] = slots;
  if (!img2 || !img3 || !img5) {
    throw new Error('Meesho needs the reused images in slots 2, 3 and 5 saved on the path.');
  }
  return [img2, img3, img5];
}

// ─── POST /api/meesho/run ─────────────────────────────────────────────────────
// Batches exactly like the Flipkart run: every front image becomes its own
// catalogue with its own SKU, and the whole selection can be repeated.
/**
 * Why a path cannot be listed on Meesho, or null when it can.
 *
 * Shared with the combined run, which needs to say so before starting a Flipkart
 * batch rather than after — finding out at the handover is finding out too late.
 */
export function meeshoBlocker(path) {
  if (!path.meesho) return `"${path.name}" is not configured for Meesho.`;
  if (path.variants.length > MAX_PRODUCTS) {
    return `Meesho takes at most ${MAX_PRODUCTS} products per catalog; "${path.name}" has ${path.variants.length} variants.`;
  }
  // A variant without a price of its own inherits the path's, which for a bigger
  // size or pack would list it at the smaller one's settlement — so a variation must
  // state each variant's price unless they genuinely all match.
  const parentMrp = path.variants[0].mrp;
  const unpriced = path.variants.filter(
    (v, i) =>
      !meeshoFor(path, v).sellingPrice ||
      (i > 0 && v.mrp !== parentMrp && !v.meesho?.sellingPrice),
  );
  if (unpriced.length) {
    return `No Meesho price for: ${unpriced.map((v) => v.label || v.key).join(', ')}.`;
  }
  return null;
}

/**
 * List one path's images on Meesho.
 *
 * Deliberately owns neither the active-run flag nor run-finished: a combined run
 * hands this one storefront of several, and each announcing the run over is how a
 * progress bar ends up jumping back to the start halfway through.
 */
export async function runMeeshoBatch({
  path,
  pathId,
  fronts,
  variantFronts = {},
  submit,
  log,
  profile,
  // The run's own stop check — see requestStop. Falling back to the global one
  // keeps the standalone Meesho route working, which has only ever had one run.
  stop = throwIfStopped,
  // Which run owns this storefront's bar on the page; see runId in run.js.
  runId = '',
  // Told which tab is in use, so the stall watchdog in run.js can photograph the
  // supplier panel too rather than only the Seller Hub.
  onPage = null,
  // Told when the batch is holding for something only a person can do, so the page
  // can say so on the bar rather than looking frozen.
  onWaiting = null,
}) {
  const done = [];
  // Kept so the run's finishing report can say what went wrong here, the same way
  // it does for Flipkart — a storefront that lists nothing is worth more than a
  // zero in a column.
  const errors = [];
  const extras = {};
  for (const v of path.variants) {
    extras[v.key] = await reusedImages(pathId, v === path.variants[0] ? null : v.key);
  }
  let { page, context } = await getMeeshoSession(log, { account: meeshoAccount(profile) });
  broadcast({
    storefront: 'meesho',
    type: 'event',
    event: 'batch-start',
    runId,
    pathName: path.name,
    total: fronts.length,
  });

  // Second chances, and only for the environment. Same reasoning as the Flipkart
  // batch: a catalogue that broke because the machine slept has to be built again,
  // while one Meesho refused has to be left alone.
  const retried = new Map();
  // Which trouble-log entry is waiting to hear how each one turned out.
  const troubled = new Map();

  {
    for (let i = 0; i < fronts.length; i++) {
      const label = `listing ${i + 1}/${fronts.length}`;
      let sku = null;
      const mark = sleepMark();
      try {
        stop();
        // Between catalogues, where nothing is half-built: the same tab hygiene the
        // Seller Hub batch does. The supplier panel is no lighter than the Hub, and
        // this browser has the same habit of being open since midnight.
        page = await restingTab(page, context, log);
        onPage?.(page);
        // A product per variant, each with its own SKU, price and front. Listing i
        // takes the i-th front of every variant, exactly as the Flipkart run does.
        const products = [];
        for (const [k, v] of path.variants.entries()) {
          const variant = await buildOne(path, v, i);
          const M = meeshoFor(path, v);
          // Meesho carries its own price, so it is jittered separately from the
          // Flipkart one rather than sharing a figure — two marketplaces drifting in
          // step would be its own kind of pattern. Copied per product so the loaded
          // path keeps the seller's number for the listing after this.
          // Whose shop this is, applied last: the profile's manufacturer and packer
          // details win over anything the path carries, and a copied path carries
          // none at all. This is the line that keeps one seller's name and address
          // off another seller's listing.
          const meesho = applySeller(profile, {
            ...M,
            sellingPrice: jitterPrice(M.sellingPrice, variant.mrp, 'meesho'),
          });
          const front = k === 0 ? fronts[i] : variantFronts[v.key]?.[i];
          if (!front) throw new Error(`No front image for "${v.label || v.key}".`);
          products.push({ meesho, variant, sku: variant.sku, front, extras: extras[v.key] });
        }
        sku = products.map((p) => p.sku).join(', ');

        // Two products with the same front is a duplicate Meesho will flag — and on a
        // Size or Seating Capacity variation it is the easy mistake to make, because
        // those share one photo on Flipkart.
        const seen = new Map();
        for (const [k, p] of products.entries()) {
          const h = await hashFile(p.front);
          if (seen.has(h)) {
            throw new Error(
              `"${path.variants[k].label || path.variants[k].key}" has the same front image as ` +
                `"${path.variants[seen.get(h)].label || path.variants[seen.get(h)].key}" — every product needs its own photo.`,
            );
          }
          seen.set(h, k);
        }

        broadcast({ storefront: 'meesho', type: 'event', event: 'item-start', index: i, total: fronts.length, sku });
        log(`── ${label} · ${products.map((p) => `${p.sku} ₹${p.meesho.sellingPrice}`).join(' · ')} ──`);

        stop();
        const result = await createCatalog(page, {
          category: path.meesho.category,
          products,
          submit,
          log,
        });

        if (result.ok) {
          log(`${label} ${result.submitted ? 'submitted' : 'filled (not submitted)'}: ${sku}`);
          done.push(sku);
          // It broke and then it worked: counted, but no longer something to fix.
          if (troubled.has(i)) {
            await settle(troubled.get(i), 'fixed', { tries: (retried.get(i) || 0) + 1 });
            troubled.delete(i);
          }
        } else {
          errors.push(result.problems.join('; '));
          broadcast({ type: 'error', text: `${label} refused: ${result.problems.join('; ')}` });
          // Photographed where it stands. What Meesho objected to is on the screen,
          // and the objection on its own ("Length is required") has sent the seller
          // back to the browser to find out which field and which product.
          await note({
            kind: 'refused',
            what: 'Meesho refused the catalogue',
            detail: result.problems.join('; '),
            storefront: 'meesho',
            profile: profile?.name || '',
            pathName: path.name,
            where: label,
            outcome: 'given-up',
            page,
            lines: recentLines().slice(-12).map((l) => l.text || ''),
          });
        }
        broadcast({ storefront: 'meesho', type: 'event', event: 'item-done', runId, index: i, ok: result.ok, sku });
      } catch (err) {
        // A stop is a decision, not a failure.
        if (err instanceof RunStopped) {
          broadcast({ storefront: 'meesho', type: 'event', event: 'item-done', runId, index: i, ok: false, sku });
          broadcast({
            storefront: 'meesho',
            type: 'info',
            text: `Stopped during ${label}. A part-built catalogue may be left on screen.`,
          });
          break;
        }
        // Was it this catalogue, or the machine it was running on?
        const why = interruptionReason(err, sleptSince(mark));
        const crashed = pageCrashed(err);
        const used = retried.get(i) || 0;
        const allowed = crashed ? 3 : 2;

        // Or has the panel signed out? Meesho's sign-in ends in an OTP as well, so
        // this is held rather than retried: see the Seller Hub batch.
        const signedIn =
          crashed || !(await tabAnswers(page)) ? true : await isLoggedIn(page).catch(() => true);
        if (!signedIn) {
          const held = await note({
            kind: 'login',
            what: 'the Meesho panel signed out',
            detail: err.message,
            storefront: 'meesho',
            profile: profile?.name || '',
            pathName: path.name,
            where: label,
            outcome: 'open',
            page,
            lines: recentLines().slice(-12).map((l) => l.text || ''),
          });
          // No OTP here: the panel is signed back in from .env on the spot, and the
          // bar is only told to say "waiting" if those credentials stop working.
          let backIn = false;
          try {
            backIn = await signInAgain(page, log, {
              account: meeshoAccount(profile),
              stop,
              onHold: () => onWaiting?.('sign in'),
            });
          } finally {
            onWaiting?.('');
          }
          if (backIn) {
            await settle(held, 'fixed');
            i -= 1;
            continue;
          }
          await settle(held, 'given-up');
          broadcast({
            storefront: 'meesho',
            type: 'error',
            text:
              `Still not signed in — the saved credentials are not getting in. Stopping Meesho ` +
              `here with ${fronts.length - i} catalogues unattempted: they are untouched and ` +
              'can go out once the .env password is right again.',
          });
          break;
        }

        const written = await note({
          kind: crashed ? 'crash' : why ? 'house' : 'listing',
          what: why || 'the catalogue itself failed',
          detail: err.message,
          storefront: 'meesho',
          profile: profile?.name || '',
          pathName: path.name,
          where: label,
          tries: used + 1,
          outcome: 'open',
          page,
          lines: recentLines().slice(-12).map((l) => l.text || ''),
        });
        troubled.set(i, written);

        if (why && used < allowed) {
          log(`⚠ ${label} broke because ${why}. Building it again (try ${used + 2} of ${allowed + 1}) — the part-built catalogue is left behind.`);
          try {
            if (crashed) {
              // The dead tab's memory comes back on its own time; see the Seller Hub
              // batch and CRASH_BREATHERS_MS.
              const breather = CRASH_BREATHERS_MS[used] ?? CRASH_BREATHERS_MS.at(-1);
              log(`   Letting Chromium settle first, so the memory the dead tab was using is back before the panel is loaded again.`);
              await pause(breather, stop);
            }
            await waitForNetwork({ log, stop });
            ({ page, context } = await getMeeshoSession(log, { account: meeshoAccount(profile) }));
            retried.set(i, used + 1);
            i -= 1;
            continue;
          } catch (again) {
            if (again instanceof RunStopped) {
              broadcast({ storefront: 'meesho', type: 'event', event: 'item-done', runId, index: i, ok: false, sku });
              break;
            }
            log(`The supplier panel would not come back: ${again.message}`);
            await settle(written, 'given-up', { detail: `and again: ${again.message}` });
          }
        }
        await settle(written, 'given-up', { tries: used + 1 });

        // One bad listing does not end the batch — the rest of the images are still
        // worth listing, and the SKU it burned is already recorded either way.
        errors.push(err.message);
        broadcast({ type: 'error', text: `${label} failed: ${err.message}` });
        broadcast({ storefront: 'meesho', type: 'event', event: 'item-done', runId, index: i, ok: false, sku });
      }
    }

    broadcast({
      storefront: 'meesho',
      type: done.length ? 'success' : 'error',
      text: done.length
        ? `Meesho: ${done.length}/${fronts.length} ${submit ? 'submitted' : 'filled'} — ${done.join(', ')}`
        : 'Meesho: nothing was listed.',
    });
  }
  return { listed: done, errors };
}

// ─── POST /api/meesho/run — Meesho on its own ─────────────────────────────────
router.post('/run', async (req, res) => {
  // Meesho's own browser only: whatever Flipkart is doing in its window is not this
  // route's business, and has not been since the two started running side by side.
  if (getActiveRun('meesho')) {
    return res.status(409).json({ error: 'A run is already using Meesho.' });
  }
  // Claimed before the first await, so a second request cannot slip past the check
  // while this one is still reading its path (see POST /api/run).
  setActiveRun('meesho', { marketplace: 'meesho', pathId: req.body?.pathId });
  try {
    await runMeesho(req, res);
  } finally {
    clearActiveRun('meesho');
    // That browser is free again — see the queue.
    drainLane('meesho');
  }
});

/** The checks and the run behind POST /api/meesho/run, and behind a queued job. */
export async function runMeesho(req, res) {
  const { pathId, frontImages = [], variantImages = {}, repeat = 1, submit = false } = req.body || {};
  const path = await getPath(pathId);
  if (!path) return res.status(404).json({ error: 'Path not found.' });

  // Whose run this is, checked against whose path it is. A path belongs to one
  // profile for its whole life, so a mismatch here is a bug or a stale page — never
  // something to list through on a guess about which account was meant.
  const profile = await resolveProfile(req.body?.profile);
  if (path.profile !== profile.id) {
    return res.status(400).json({
      error:
        `"${path.name}" belongs to another profile (${path.profile}), not ${profile.name}. ` +
        `Reload the page and pick it again.`,
    });
  }
  const refused = profileBlocker(profile, ['meesho']);
  if (refused) return res.status(400).json({ error: refused });

  const shelved = archivedBlocker(path);
  if (shelved) return res.status(400).json({ error: shelved });
  const blocker = meeshoBlocker(path);
  if (blocker) return res.status(400).json({ error: blocker });
  const noSeller = sellerBlocker(profile, path);
  if (noSeller) return res.status(400).json({ error: noSeller });

  const selected = Array.isArray(frontImages) ? frontImages : [frontImages];
  if (!selected.length) return res.status(400).json({ error: 'Select at least one front image.' });

  const cycles = Math.min(Math.max(Number(repeat) || 1, 1), 99);
  const fronts = Array.from({ length: cycles }, () => selected).flat();
  if (fronts.length > MAX_BATCH) {
    return res.status(400).json({
      error: `That is ${fronts.length} listings; the limit is ${MAX_BATCH} per run.`,
    });
  }
  const lined = meeshoVariantFronts(path, variantImages, cycles, fronts.length);
  if (lined.error) return res.status(400).json({ error: lined.error });

  broadcast({
    type: 'event',
    event: 'run-started',
    pathId,
    pathName: path.name,
    profile: profile.id,
    profileName: profile.name,
  });
  res.json({ started: true });
  const log = (text) => broadcast({ type: 'info', text });
  try {
    if (cycles > 1) {
      log(`Repeating ${selected.length} image(s) × ${cycles} = ${fronts.length} listings.`);
    }
    await runMeeshoBatch({
      path,
      pathId,
      fronts,
      variantFronts: lined.fronts,
      submit,
      log,
      profile,
    });
  } catch (err) {
    broadcast({ type: 'error', text: err.message });
  } finally {
    broadcast({ type: 'event', event: 'run-finished' });
  }
}

// ─── GET /api/meesho/catalogs — what Meesho's own list says ───────────────────
// A submission that reached Proceed is not proof the catalog exists. This reads the
// Single Uploads list from the live session: the page's text, and a screenshot.
// Read-only: it opens a tab and clicks nothing that changes a catalog.
router.get('/catalogs', async (req, res) => {
  // It borrows the Meesho window, so only a Meesho run is in its way.
  if (getActiveRun('meesho')) return res.status(409).json({ error: 'A run is using Meesho.' });
  try {
    // Whose catalogues to read. Defaults to the main profile, as it always did.
    const account = meeshoAccount(await resolveProfile(req.query.profile));
    const { page } = await getMeeshoSession(() => {}, { account });
    await page.goto(CATALOG_LIST_URL, { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(5000);
    const tab = String(req.query.tab || 'Single Uploads');
    const single = page.locator(`text=/^${tab}/i`).first();
    if (await single.isVisible().catch(() => false)) {
      await single.click().catch(() => {});
      await page.waitForTimeout(5000);
    }
    if (req.query.status) {
      const status = page.locator(`text=/^${String(req.query.status)}/i`).first();
      if (await status.isVisible().catch(() => false)) {
        await status.click().catch(() => {});
        await page.waitForTimeout(5000);
      }
    }
    // ?inventoryRow=N opens the Nth row's "View in Inventory", where a QC Error
    // catalog states why it failed. Still read-only: that page only shows the reason.
    const row = Number(req.query.inventoryRow);
    if (row > 0) {
      const link = page.locator('text="View in Inventory"').nth(row - 1);
      if (await link.isVisible().catch(() => false)) {
        const popup = page.context().waitForEvent('page', { timeout: 8000 }).catch(() => null);
        await link.click().catch(() => {});
        const opened = await popup;
        const target = opened || page;
        await target.waitForLoadState('domcontentloaded').catch(() => {});
        await target.waitForTimeout(6000);
        const shotI = `data/runs/${Date.now()}_inventory.png`;
        await target.screenshot({ path: shotI, fullPage: true }).catch(() => {});
        const textI = await target.evaluate(() => document.body.innerText);
        if (opened) await opened.close().catch(() => {});
        return res.json({ url: target.url(), shot: shotI, text: textI.slice(0, Number(req.query.chars) || 8000) });
      }
    }
    // ?scroll=N: the table scrolls inside its own panel and loads ten rows at a time,
    // so older rows only exist after scrolling that panel to the bottom N times.
    for (let i = 0; i < Math.min(Number(req.query.scroll) || 0, 10); i++) {
      await page.evaluate(() => {
        for (const el of document.querySelectorAll('*')) {
          if (el.scrollHeight > el.clientHeight + 40 && /(auto|scroll)/.test(getComputedStyle(el).overflowY)) {
            el.scrollTop = el.scrollHeight;
          }
        }
        window.scrollTo(0, document.body.scrollHeight);
      });
      await page.waitForTimeout(3000);
    }
    const shot = `data/runs/${Date.now()}_catalog-list.png`;
    await page.screenshot({ path: shot, fullPage: true }).catch(() => {});
    const text = await page.evaluate(() => document.body.innerText);
    res.json({ url: page.url(), shot, text: text.slice(0, Number(req.query.chars) || 8000) });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

const CATALOG_LIST_URL = 'https://supplier.meesho.com/panel/v3/new/cataloging/vaqbo/catalogs';

export default router;
