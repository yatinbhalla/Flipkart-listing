/**
 * Read the WHOLE option list of one or more Meesho selects.
 *
 * meesho-discover.mjs keeps only the first screenful of each list, because the long
 * ones (HSN, dimensions) are paged behind a search box. That is not enough to know
 * whether a value exists: the shelf liner run asked Product Length for 394 (inch)
 * and was refused, and the saved schema could not say what the list does hold.
 * This walks the same flow, then scrolls each named list to its end. Nothing is
 * submitted; a Draft may be left behind, as with any opened catalog.
 *
 * Run: node tools/meesho-option-list.mjs "<category>" "<front image>" <id> [<id> …]
 */
import { getMeeshoSession } from '../src/browser/meesho/session.js';
import { appears } from '../src/browser/meesho/listing.js';

const SELECT_CATEGORY_URL =
  'https://supplier.meesho.com/panel/v3/new/cataloging/vaqbo/catalogs/single/select-category';
const LIST = '[role="listbox"], ul.MuiMenu-list, .MuiAutocomplete-listbox';
const SEARCH_BOX = 'input.MuiInputBase-input.MuiInputBase-inputAdornedStart';
// Every one- and two-digit prefix, which between them surface every number a
// dimension list can hold (a search matches anywhere in the label).
const SEARCHES = [
  ...Array.from({ length: 10 }, (_, i) => String(i)),
  ...Array.from({ length: 90 }, (_, i) => String(i + 10)),
];

const [, , categoryArg, frontImage, ...ids] = process.argv;
if (!categoryArg || !frontImage || !ids.length) {
  console.error('usage: node tools/meesho-option-list.mjs "<category>" "<image>" <id> [<id> …]');
  process.exit(1);
}
const category = categoryArg.replace(/\s*[/>]\s*/g, ' > ').trim();
const leaf = category.split('>').pop().trim();
const log = (t) => console.log(t);

const { page, context } = await getMeeshoSession(log);
await page.goto(SELECT_CATEGORY_URL, { waitUntil: 'domcontentloaded' });
if (!(await appears(page, 'input[placeholder*="Sarees" i]', 12000))) {
  const addSingle = page.locator('button:has-text("Add Single Catalog")').first();
  if (await addSingle.isVisible().catch(() => false)) await addSingle.click();
}
if (!(await appears(page, 'input[placeholder*="Sarees" i]', 40000))) {
  throw new Error('The category search box never rendered.');
}
await page.locator('input[placeholder*="Sarees" i]').first().fill(leaf);
if (!(await appears(page, `text="${category}"`, 25000))) throw new Error(`No "${category}" offered.`);
await page.locator(`text="${category}"`).first().click();
await appears(page, 'button:has-text("Add Product Images")', 30000);
const chooser = page.waitForEvent('filechooser', { timeout: 25000 });
await page.locator('button:has-text("Add Product Images")').first().click();
(await chooser).setFiles(frontImage);
const cont = page.locator('button:has-text("Continue")').first();
const until = Date.now() + 90000;
while (Date.now() < until) {
  if ((await cont.isVisible().catch(() => false)) && !(await cont.isDisabled().catch(() => true))) {
    await cont.click().catch(() => {});
    if (await appears(page, '#supplier_gst_percent', 8000)) break;
  }
  await page.waitForTimeout(250);
}
if (!(await appears(page, '#supplier_gst_percent', 5000))) throw new Error('The form never rendered.');

for (const id of ids) {
  await page.locator(`[id="${id}"]`).first().click({ timeout: 10000 });
  if (!(await appears(page, LIST, 6000))) {
    log(`${id}: the list did not open`);
    continue;
  }
  // The list renders lazily as it scrolls, so collect while scrolling to the end.
  const seen = new Set();
  for (let i = 0, still = 0; i < 400 && still < 4; i++) {
    const texts = await page.locator(LIST).last().locator('li').allInnerTexts().catch(() => []);
    const before = seen.size;
    texts.map((t) => t.trim()).filter(Boolean).forEach((t) => seen.add(t));
    still = seen.size === before ? still + 1 : 0;
    await page.locator(LIST).last().evaluate((el) => (el.scrollTop += 400)).catch(() => {});
    await page.waitForTimeout(150);
  }
  // A long list shows one screenful and hides the rest behind its search box, so
  // scrolling stops at ~15 entries. Searching is the only way to see the others:
  // ask for each digit prefix and keep whatever each search turns up.
  const box = page.locator(SEARCH_BOX).first();
  if (await box.isVisible().catch(() => false)) {
    for (const q of SEARCHES) {
      await box.fill(q).catch(() => {});
      await page.waitForTimeout(500);
      const texts = await page.locator(LIST).last().locator('li').allInnerTexts().catch(() => []);
      texts.map((t) => t.trim()).filter(Boolean).forEach((t) => seen.add(t));
    }
    await box.fill('').catch(() => {});
  }
  const all = [...seen];
  const nums = all.map(Number).filter(Number.isFinite).sort((a, b) => a - b);
  log(`${id}: ${all.length} options` + (nums.length ? `, numeric ${nums[0]} … ${nums.at(-1)}` : ''));
  log(`  ${all.join(' ; ')}`);
  await page.keyboard.press('Escape').catch(() => {});
  await page.waitForTimeout(300);
}
await context.close().catch(() => {});
