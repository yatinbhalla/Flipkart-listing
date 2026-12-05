/**
 * Look at the Meesho draft catalogues, and optionally submit them.
 *
 * The listing driver only ever builds a NEW catalogue, so a draft that was filled but
 * never submitted had no way back in. This opens the catalogue list, reports the
 * drafts it finds, and — only when asked — opens each and runs the same submission
 * sequence the driver uses, declaration and all.
 *
 * A draft left by a refused submit can also be repaired: its product tabs opened,
 * any of the extra images (slots 2, 3, 5) that did not survive into the draft put
 * back from the path, the measurements filled, and everything read back before it is
 * submitted.
 *
 * Run: node tools/meesho-drafts.mjs                  # look only, change nothing
 *      node tools/meesho-drafts.mjs --repair <id,…> --log data/runs/log-….txt
 *                                   [--path <path id>] [--submit] [--verbose]
 *
 * Without --submit a repair fills and checks, then leaves without saving.
 */
import fs from 'fs/promises';
import { getMeeshoSession } from '../src/browser/meesho/session.js';
import {
  appears,
  createFiller,
  fillMeasurements,
  emptyMeasurements,
  selectProduct,
  finishSubmission,
} from '../src/browser/meesho/listing.js';
import {
  SHARED_SLOTS,
  sharedImagePaths,
  variantSharedImagePaths,
  resolveVariant,
} from '../src/server/store.js';

const LIST_URL = 'https://supplier.meesho.com/panel/v3/new/cataloging/vaqbo/catalogs';
const args = process.argv.slice(2);
const opt = (name, fallback = '') => {
  const i = args.indexOf(name);
  return i >= 0 && args[i + 1] && !args[i + 1].startsWith('--') ? args[i + 1] : fallback;
};
const repairIds = opt('--repair').split(',').map((s) => s.trim()).filter(Boolean);
const logPath = opt('--log');
const pathId = opt('--path', 'baby-blanket-cap-singles-variation');
const doSubmit = args.includes('--submit');
const verbose = args.includes('--verbose');
const log = (t) => console.log(t);
if (repairIds.length && !logPath) {
  console.error('--repair needs --log <run log>: a draft is only touched if its SKUs are in it.');
  process.exit(1);
}

const { page } = await getMeeshoSession(log);
await page.goto(LIST_URL, { waitUntil: 'domcontentloaded' });
await page.waitForTimeout(4000);

// The catalogs URL lands on Bulk Uploads; single catalogues — the ones the driver
// builds, and the ones left as drafts — are behind their own tab.
const single = page.locator('text=/^Single Uploads/i').first();
if (await single.isVisible().catch(() => false)) {
  await single.click().catch(() => {});
  await page.waitForTimeout(4000);
  log('opened the Single Uploads tab');
}

// Narrow to drafts only, so nothing already submitted can be caught up in this.
const draftTab = page.locator('text=/^Draft \\(/i').first();
if (await draftTab.isVisible().catch(() => false)) {
  await draftTab.click().catch(() => {});
  await page.waitForTimeout(4000);
  log('opened the Draft tab');
}

log(`url: ${page.url()}`);

// What the list offers: tabs, and the rows under them.
const shape = await page.evaluate(() => {
  const vis = (el) => {
    const r = el.getBoundingClientRect();
    return r.width > 4 && r.height > 4;
  };
  const text = (el) => (el.innerText || '').replace(/\s+/g, ' ').trim();
  const tabs = [...document.querySelectorAll('[role=tab], button')]
    .filter(vis)
    .map((e) => text(e))
    .filter((t) => t && t.length < 40);
  const rows = [...document.querySelectorAll('tr, [class*=row i], [class*=card i]')]
    .filter(vis)
    .map((e) => text(e))
    .filter((t) => t.length > 10 && t.length < 220);
  return { tabs: [...new Set(tabs)].slice(0, 30), rows: [...new Set(rows)].slice(0, 45) };
});

log(`\ntabs/buttons: ${shape.tabs.join(' | ')}`);
log(`\nrows (${shape.rows.length}):`);
shape.rows.forEach((r, i) => log(`  ${i + 1}. ${r.slice(0, 160)}`));

// Page through, because the list shows ten at a time and the drafts that matter are
// not necessarily on the first page.
const pages = Number(args[args.indexOf('--pages') + 1]) || 1;
for (let p = 1; p < pages; p++) {
  const next = page
    .locator('[aria-label*="next" i], button:has-text("Next"), li:has-text("›")')
    .first();
  if (!(await next.isVisible().catch(() => false))) break;
  await next.click().catch(() => {});
  await page.waitForTimeout(3500);
  const more = await page.evaluate(() => {
    const vis = (el) => {
      const r = el.getBoundingClientRect();
      return r.width > 4 && r.height > 4;
    };
    return [...document.querySelectorAll('tr')]
      .filter(vis)
      .map((e) => (e.innerText || '').replace(/\s+/g, ' ').trim())
      .filter((t) => /Draft/i.test(t));
  });
  log(`\npage ${p + 1}:`);
  more.forEach((r, i) => log(`  ${i + 1}. ${r.slice(0, 150)}`));
}

const shot = `data/runs/${Date.now()}_drafts-list.png`;
await page.screenshot({ path: shot, fullPage: true }).catch(() => {});
log(`\nscreenshot: ${shot}`);

// ─── repair: named drafts only ───────────────────────────────────────────────
//
// The account holds hundreds of drafts from every night there has ever been, so
// "click the first Draft" is not a selection. A draft is named by its File Id, and
// before anything is typed into it every product's SKU has to appear in the run log
// it is meant to come from — a draft from another night stops here untouched.

const PRODUCT_COUNT = 3;
const EXTRA_SLOTS = ['img2', 'img3', 'img5'];

const cfg = JSON.parse(await fs.readFile(`data/paths/${pathId}/config.json`, 'utf8'));
// SKU prefix → variant: BBC_SK/{X} → "BBC_SK/" → sky-blue.
const variantFor = (sku) =>
  cfg.variants.find((v) => sku.startsWith(String(v.skuPattern).replace('{X}', '')));

const runLog = await fs.readFile(logPath, 'utf8');
const nightSkus = new Set(
  (runLog.slice(runLog.indexOf('━━ MEESHO ━━')).match(/\b[A-Z]+_[A-Z]+\/\d+\b/g) || []),
);
log(`\n${nightSkus.size} Meesho SKUs in ${logPath}`);

async function openDraft(fileId) {
  await page.goto(LIST_URL, { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(3500);
  await page.locator('text=/^Single Uploads/i').first().click().catch(() => {});
  await page.waitForTimeout(3500);
  await page.locator('text=/^Draft \\(/i').first().click().catch(() => {});
  await page.waitForTimeout(3500);
  const search = page.locator('input[placeholder*="file id" i]').first();
  await search.fill(fileId);
  await search.press('Enter').catch(() => {});
  await page.waitForTimeout(3500);
  const row = page.locator('tr', { hasText: fileId });
  if ((await row.count()) !== 1) return false;
  await row.locator('button:has-text("Edit Catalog")').first().click();
  return appears(page, '#supplier_gst_percent', 40000);
}

/** The images in this product's "Uploaded Images" box, by file name. */
const productImages = () =>
  page.evaluate(() => {
    const head = [...document.querySelectorAll('*')].find(
      (e) => e.childElementCount === 0 && (e.textContent || '').trim() === 'Uploaded Images',
    );
    let box = head?.parentElement;
    while (box && box.querySelectorAll('img').length === 0) box = box.parentElement;
    const names = box
      ? [...box.querySelectorAll('img')]
          .filter((e) => e.getBoundingClientRect().width > 30)
          .map((e) => (e.getAttribute('src') || '').split('/').pop())
      : [];
    const addVisible = [...document.querySelectorAll('*')].some(
      (e) =>
        e.childElementCount === 0 &&
        /^Add Images$/.test((e.textContent || '').trim()) &&
        e.getBoundingClientRect().width > 0,
    );
    return { names, addVisible };
  });

/** Where a File Id now sits: the row as the All tab shows it, or null. */
async function rowStatus(fileId) {
  await page.goto(LIST_URL, { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(3500);
  await page.locator('text=/^Single Uploads/i').first().click().catch(() => {});
  await page.waitForTimeout(3500);
  await page.locator('text=/^All$/').first().click().catch(() => {});
  await page.waitForTimeout(3000);
  const search = page.locator('input[placeholder*="file id" i]').first();
  await search.fill(fileId);
  await search.press('Enter').catch(() => {});
  await page.waitForTimeout(4000);
  const row = page.locator('tr', { hasText: fileId }).first();
  if (!(await row.count())) return null;
  return (await row.innerText()).replace(/\s+/g, ' ').trim();
}

/** Restore missing extras and fill the measurements on the open product tab. */
async function repairProduct(index, say) {
  const sku = await page.locator('#supplier_sku_id').first().inputValue().catch(() => '');
  if (!nightSkus.has(sku)) return { sku, problems: [`SKU "${sku}" is not in ${logPath}`] };
  const variant = variantFor(sku);
  if (!variant) return { sku, problems: [`no variant of ${pathId} for SKU ${sku}`] };

  const before = await productImages();
  const missing = EXTRA_SLOTS.filter((slot) => !before.names.some((n) => n.startsWith(slot + '.')));
  if (missing.length) {
    const slots = await variantSharedImagePaths(pathId, variant.key, await sharedImagePaths(pathId));
    const files = missing.map((slot) => slots[SHARED_SLOTS.indexOf(slot)]).filter(Boolean);
    say(`restoring ${missing.join(', ')} (${variant.key})`);
    await page.locator('#addMoreImagesInput').setInputFiles(files);
    // "Add Images" goes the moment the upload starts, but the pictures take their
    // time: three 2–3 MB files took 42s to show on 2026-12-05. Wait for the names.
    const until = Date.now() + 180000;
    while (Date.now() < until) {
      const now = await productImages();
      if (missing.every((slot) => now.names.some((n) => n.startsWith(slot + '.')))) break;
      await page.waitForTimeout(3000);
    }
    await page.waitForTimeout(1500);
  }

  const f = createFiller(page, say);
  await fillMeasurements(f, {}, resolveVariant(cfg, variant));
  await page.waitForTimeout(800);

  const after = await productImages();
  const stillMissing = EXTRA_SLOTS.filter((slot) => !after.names.some((n) => n.startsWith(slot + '.')));
  const problems = [
    ...f.problems,
    ...(await emptyMeasurements(page)),
    ...(stillMissing.length ? [`images still missing: ${stillMissing.join(', ')}`] : []),
    ...(after.addVisible ? [`only ${after.names.length} image(s) — Add Images still offered`] : []),
  ];
  return { sku, images: after.names.length, problems };
}

if (!repairIds.length) {
  log('\nLook-only: nothing was opened or submitted. Pass --repair <File Id,…> --log <run log> to act.');
  process.exit(0);
}

// One at a time with a line each, so a sequence that goes wrong stops at one.
const tally = { submitted: [], ready: [], stopped: [] };
for (const fileId of repairIds) {
  const say = (t) => (verbose ? log(`      ${t}`) : null);
  if (!(await openDraft(fileId))) {
    log(`${fileId}: could not open as a draft — stopping.`);
    tally.stopped.push(`${fileId} (would not open)`);
    break;
  }
  const lines = [];
  let bad = false;
  for (let i = 0; i < PRODUCT_COUNT; i++) {
    if (i > 0 && !(await selectProduct(page, i, say))) {
      lines.push(`p${i + 1}: tab would not open`);
      bad = true;
      break;
    }
    const r = await repairProduct(i, say);
    lines.push(`p${i + 1} ${r.sku} ${r.problems.length ? `✗ ${r.problems.join('; ')}` : `✓ ${r.images} images, 4 measurements`}`);
    if (r.problems.length) {
      bad = true;
      break;
    }
  }
  // The measurements of an earlier tab, read once more from where the submit sees them.
  if (!bad) {
    for (let i = 0; i < PRODUCT_COUNT; i++) {
      await selectProduct(page, i, say);
      const empty = await emptyMeasurements(page);
      if (empty.length) {
        lines.push(`p${i + 1} lost its values: ${empty.join('; ')}`);
        bad = true;
      }
    }
  }
  log(`${fileId}\n   ${lines.join('\n   ')}`);
  if (bad) {
    tally.stopped.push(fileId);
    log('   stopped — nothing submitted.');
    break;
  }
  if (!doSubmit) {
    tally.ready.push(fileId);
    log('   ready (not submitted: --submit not given; leaving without saving)');
    continue;
  }

  await page.locator('button:has-text("Submit Catalog")').first().click({ timeout: 15000 });
  const result = await finishSubmission(page, (t) => say(t), { timeout: 150000 });
  const status = result.ok ? await rowStatus(fileId) : null;
  const went = result.ok && status && !/Drafts?\b/i.test(status.replace(/Edit Catalog/i, ''));
  log(
    `   ${went ? 'SUBMITTED' : 'NOT SUBMITTED'} — ${
      result.ok ? `list now says: ${status ?? '(row not found)'}` : result.problems.join('; ')
    }`,
  );
  if (!went) {
    tally.stopped.push(fileId);
    break;
  }
  tally.submitted.push(fileId);
}

log(
  `\nsubmitted ${tally.submitted.length}, ready ${tally.ready.length}, stopped ${tally.stopped.length}, ` +
    `not reached ${repairIds.length - tally.submitted.length - tally.ready.length - tally.stopped.length}`,
);
if (tally.stopped.length) log(`stopped at: ${tally.stopped.join(', ')}`);
process.exit(0);
