/**
 * Does a Baby Blanket catalog get every one of its measurements filled?
 *
 * Last night it did not. Fifteen listings were refused one by one with "Mandatory
 * field, Please provide Length Size | Please provide Width Size", on a form where
 * the log had truthfully reported "picked product length (#product_length) = 48".
 * Two things were wrong and both are checked here:
 *
 *   • the filler stopped at the first id of a pair, so the parcel's Product Length
 *     was filled and the blanket's own Length Size was not;
 *   • Length Size and Width Size are not on the form until the Size answer brings
 *     them there, two steps after the measurements were filled.
 *
 * Drives the real src/browser/meesho/listing.js against tools/meesho-dimensions-fixture,
 * which behaves the way the form does. No network, no Meesho account, nothing listed.
 *
 *   node tools/check-meesho-dimensions.mjs
 */
import { chromium } from 'playwright';
import path from 'path';
import { pathToFileURL } from 'url';
import { createFiller, fillMeasurements, emptyMeasurements } from '../src/browser/meesho/listing.js';

const FIXTURE = pathToFileURL(path.resolve('tools/meesho-dimensions-fixture/index.html')).href;
const VARIANT = { sizeInches: { length: 48, width: 29 } };

let pass = true;
const check = (label, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) pass = false;
  console.log(
    `${ok ? 'ok  ' : 'FAIL'}  ${label}` +
      (ok ? '' : `\n        got  ${JSON.stringify(got)}\n        want ${JSON.stringify(want)}`),
  );
};

const browser = await chromium.launch({ headless: true });
const lines = [];
const log = (m) => lines.push(String(m));

const boxes = async (page) => {
  const out = {};
  for (const id of ['product_length', 'product_breadth', 'length_size', 'width_size']) {
    const el = page.locator(`#${id}`);
    out[id] = (await el.count()) ? await el.first().inputValue() : null;
  }
  return out;
};

const open = async ({ bothFromTheStart = false } = {}) => {
  const page = await browser.newPage();
  if (bothFromTheStart) await page.addInitScript(() => { window.__bothFromTheStart = true; });
  await page.goto(FIXTURE, { waitUntil: 'domcontentloaded' });
  return page;
};

try {
  // ── The form as it was last night: Size brings the second pair in ─────────────
  {
    const page = await open();
    const f = createFiller(page, log);

    await fillMeasurements(f, {}, VARIANT);
    check('the parcel is measured first', await boxes(page), {
      product_length: '48',
      product_breadth: '29',
      length_size: null,
      width_size: null,
    });

    await f.pick('#size', 'Crib', 'size');
    check('answering Size brings the blanket’s own boxes onto the form', [
      await page.locator('#length_size').count(),
      await page.locator('#width_size').count(),
    ], [1, 1]);

    // What last night did: fill once, then submit.
    check(
      'and leaves them empty — which is what Meesho refused fifteen times',
      await emptyMeasurements(page),
      ['Length Size (#length_size) is empty', 'Width Size (#width_size) is empty'],
    );

    // What it does now: measure again once the size is answered.
    await fillMeasurements(f, {}, VARIANT);
    check('the second pass fills what the Size answer revealed', await boxes(page), {
      product_length: '48',
      product_breadth: '29',
      length_size: '48',
      width_size: '29',
    });
    check('nothing is left empty', await emptyMeasurements(page), []);
    check('and the first pair was not refilled', lines.filter((l) => l.includes('(already)')).length, 2);
    check('no problems to stop the catalog', f.problems, []);
    await page.close();
  }

  // ── A form carrying both pairs from the start ────────────────────────────────
  {
    const page = await open({ bothFromTheStart: true });
    const f = createFiller(page, log);

    await fillMeasurements(f, {}, VARIANT);
    check('one pass fills both pairs when both are there', await boxes(page), {
      product_length: '48',
      product_breadth: '29',
      length_size: '48',
      width_size: '29',
    });
    check('and reports no empty box', await emptyMeasurements(page), []);
    await page.close();
  }

  // ── A path that states its own inches ────────────────────────────────────────
  {
    const page = await open({ bothFromTheStart: true });
    const f = createFiller(page, log);
    await fillMeasurements(f, { lengthInches: '34', widthInches: '26' }, VARIANT);
    check('a path’s own inches win over the variant’s', await boxes(page), {
      product_length: '34',
      product_breadth: '26',
      length_size: '34',
      width_size: '26',
    });
    await page.close();
  }

  // ── A category with no measurement boxes at all ──────────────────────────────
  {
    const page = await browser.newPage();
    await page.goto('data:text/html,<input id="colour" />', { waitUntil: 'domcontentloaded' });
    const f = createFiller(page, log);
    const before = lines.length;
    await fillMeasurements(f, {}, VARIANT);
    check(
      'a category without them says so rather than failing',
      lines.slice(before).filter((l) => l.includes('no known id')).length,
      2,
    );
    check('and the sweep finds nothing to report', await emptyMeasurements(page), []);
    check('with no problems raised', f.problems, []);
    await page.close();
  }
} finally {
  await browser.close();
}

console.log(pass ? '\nall checks passed' : '\nSOMETHING FAILED');
process.exit(pass ? 0 : 1);
