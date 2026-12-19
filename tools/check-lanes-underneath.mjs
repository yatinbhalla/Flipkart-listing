#!/usr/bin/env node
/**
 * The two pieces of shared state that two lanes meet, checked against the real
 * modules — no fixtures, no loader.
 *
 *   1. data/used_skus.json. allocateSku reads it, picks a number, writes it back.
 *      Interleave two of those and the second write loses the first's number, which
 *      is then free to be handed out twice; Flipkart refuses a duplicate SKU and the
 *      listing is wasted.
 *   2. The progress the page shows. One pair of counters could only describe
 *      whichever storefront spoke last.
 *
 * Both run against a scratch data directory, so the seller's ledger is untouched.
 * Started by check-parallel.mjs; run it alone with PARALLEL_SCRATCH set to a
 * writable directory.
 */
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

let checks = 0;
let bad = 0;
const ok = (label, pass, detail = '') => {
  checks += 1;
  if (!pass) bad += 1;
  console.log(`  ${pass ? '✓' : '✗'} ${label}${detail && !pass ? ` — ${detail}` : ''}`);
};

const root = process.env.PARALLEL_SCRATCH || (await fs.mkdtemp(path.join(os.tmpdir(), 'lanes-')));
const here = process.cwd();
await fs.mkdir(path.join(root, 'data'), { recursive: true });
process.chdir(root);

// ── 1. Two lanes taking SKUs at the same moment ───────────────────────────────
{
  const { allocateSku } = await import(pathToFileURL(path.join(here, 'src/server/store.js')).href);
  // 60 at once, the way two batches racing through buildListing would.
  const skus = await Promise.all(Array.from({ length: 60 }, () => allocateSku('TST/{X}')));
  const ledger = JSON.parse(await fs.readFile(path.join(root, 'data/used_skus.json'), 'utf8'));
  ok('every SKU handed out is different', new Set(skus).size === skus.length);
  ok('and every one of them reached the ledger', skus.every((s) => ledger.includes(s)),
    `${ledger.length} of ${skus.length} in the ledger`);
  const again = await Promise.all(Array.from({ length: 20 }, () => allocateSku('TST/{X}')));
  ok('a second burst takes none of the first burst\'s numbers',
    again.every((s) => !skus.includes(s)));
}

// ── 2. One run, two storefronts, one set of numbers on the page ───────────────
{
  process.env.PORT = '0'; // listen on whatever is free: the seller's own app may be up
  const index = await import(pathToFileURL(path.join(here, 'src/server/index.js')).href);
  const { broadcast, runStatus } = index;
  const event = (event, extra = {}) => broadcast({ type: 'event', event, ...extra });

  event('run-started', { pathName: 'Fixture Path', profileName: 'Test Seller' });
  event('batch-start', { storefront: 'flipkart', total: 30 });
  event('batch-start', { storefront: 'meesho', total: 30 });
  for (let i = 0; i < 4; i++) event('item-done', { storefront: 'flipkart', ok: true, index: i });
  for (let i = 0; i < 2; i++) event('item-done', { storefront: 'meesho', ok: true, index: i });
  event('item-done', { storefront: 'meesho', ok: false, index: 2 });

  const state = runStatus();
  const lane = (s) => state.lanes.find((l) => l.storefront === s);
  ok('each storefront has its own row', state.lanes.length === 2);
  ok('Flipkart counted its own four', lane('flipkart')?.completed === 4, JSON.stringify(lane('flipkart')));
  ok('Meesho counted its own three', lane('meesho')?.completed === 3, JSON.stringify(lane('meesho')));
  ok('the failure landed on the lane that had it', lane('meesho')?.failed === 1 && lane('flipkart')?.failed === 0);
  ok('the overall figure is the two added up', state.completed === 7 && state.total === 60,
    `${state.completed} of ${state.total}`);
  ok('and so is the tally of what worked', state.ok === 6 && state.failed === 1);

  event('run-finished', { pathName: 'Fixture Path', done: [], failed: [], report: [] });
  const after = runStatus();
  ok('the lanes are cleared when the run ends', after.lanes.length === 0);
  ok('and so is the progress', after.completed === 0 && after.total === 0);

  // An event from a storefront whose batch-start never arrived must still count.
  event('run-started', { pathName: 'Fixture Path' });
  event('item-done', { storefront: 'shopsy', ok: true, index: 0 });
  ok('an item without a batch is counted anyway', runStatus().lanes[0]?.completed === 1);
}

process.chdir(here);
console.log(`  (${checks} checks underneath${bad ? `, ${bad} failed` : ''})`);
process.exit(bad ? 1 : 0);
