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
  // The API's own port, not the web one: PORT is the page's, and the API takes
  // PORT + 1 — so asking for a free port that way asked for port 1.
  process.env.API_PORT = '0'; // listen on whatever is free: the seller's own app may be up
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

  // One run ending takes its own bars and leaves the other browser's alone: the two
  // are on different paths now, and Meesho finishing says nothing about Flipkart.
  event('run-finished', {
    pathName: 'Fixture Path',
    storefronts: ['meesho'],
    stillRunning: 1,
    done: [],
    failed: [],
    report: [],
  });
  const half = runStatus();
  ok("the finished storefront's bar goes", !half.lanes.some((l) => l.storefront === 'meesho'));
  ok('the one still listing keeps its bar', half.lanes.some((l) => l.storefront === 'flipkart'));
  ok('and the overall figure is only what is left', half.completed === 4 && half.total === 30);

  // An event from a storefront whose batch-start never arrived must still count.
  event('item-done', { storefront: 'shopsy', ok: true, index: 0 });
  ok(
    'an item without a batch is counted anyway',
    runStatus().lanes.find((l) => l.storefront === 'shopsy')?.completed === 1,
  );

  // Every browser idle and nothing waiting: the night is over and the board clears.
  event('queue-drained');
  const after = runStatus();
  ok('the lanes are cleared when the queue drains', after.lanes.length === 0);
  ok('and so is the progress', after.completed === 0 && after.total === 0);
}

// ── 3. A browser that has moved on keeps its new bar ─────────────────────────
{
  const index = await import(pathToFileURL(path.join(here, 'src/server/index.js')).href);
  const { broadcast, runStatus } = index;
  const event = (event, extra = {}) => broadcast({ type: 'event', event, ...extra });
  const lane = (s) => runStatus().lanes.find((l) => l.storefront === s);

  event('queue-drained'); // a clean board
  event('run-started', { pathName: 'Path one' });
  event('batch-start', { storefront: 'flipkart', runId: 'one', pathName: 'Path one', total: 30 });
  event('batch-start', { storefront: 'meesho', runId: 'one', pathName: 'Path one', total: 30 });
  for (let i = 0; i < 30; i++) event('item-done', { storefront: 'meesho', runId: 'one', ok: true });

  // Meesho is done with path one and takes path two from the queue while Flipkart
  // is still listing path one.
  event('batch-start', { storefront: 'meesho', runId: 'two', pathName: 'Path two', total: 30 });
  event('item-done', { storefront: 'meesho', runId: 'two', ok: true });
  // Only now does path one finish on Flipkart, and its run owns both storefronts.
  event('run-finished', {
    pathName: 'Path one',
    storefronts: ['flipkart', 'meesho'],
    runId: 'one',
    stillRunning: 1,
    done: [],
    failed: [],
    report: [],
  });

  ok('the finished run took its own bar', !lane('flipkart'));
  ok('and left the one that had moved on', lane('meesho')?.pathName === 'Path two');
  ok(
    'with its own total, not a count against nothing',
    lane('meesho')?.total === 30 && lane('meesho')?.completed === 1,
    JSON.stringify(lane('meesho')),
  );
  event('queue-drained');
}

// ── 4. The morning report has one row per path, not one per browser ────────
{
  const { broadcast, runStatus } = await import(
    pathToFileURL(path.join(here, 'src/server/index.js')).href
  );
  const event = (event, extra = {}) => broadcast({ type: 'event', event, ...extra });
  const finish = (pathName, storefront, listed, runId) =>
    event('run-finished', {
      pathName,
      storefronts: [storefront],
      runId,
      stillRunning: 1,
      done: [],
      failed: [],
      report: [{ storefront, listed, failed: 0, items: [], errors: [] }],
    });

  event('queue-drained');
  event('run-started', { pathName: 'Path one' });
  finish('Path one', 'meesho', 12, 'a');
  finish('Path two', 'meesho', 12, 'b');
  finish('Path one', 'flipkart', 12, 'a');

  const chain = runStatus().batch;
  ok('one row per path', chain.length === 2, JSON.stringify(chain.map((r) => r.pathName)));
  const one = chain.find((r) => r.pathName === 'Path one');
  ok(
    'both browsers under the path they listed',
    one?.report.length === 2 && one.report.every((r) => r.listed === 12),
    JSON.stringify(one?.report.map((r) => `${r.storefront}:${r.listed}`)),
  );
  ok('and the other path kept its own row', chain.find((r) => r.pathName === 'Path two')?.report.length === 1);
  event('queue-drained');
}

// ── 5. The night's log keeps the order things happened in ────────────────
{
  const index = await import(pathToFileURL(path.join(here, 'src/server/index.js')).href);
  const { broadcast } = index;
  const n = 60;
  for (let i = 0; i < n; i++) broadcast({ type: 'info', text: `line ${i}` });
  // Written one after another rather than all at once, so the last one landing is
  // the whole file being on disk.
  await new Promise((r) => setTimeout(r, 1500));
  const day = new Date().toISOString().slice(0, 10);
  let lines = [];
  try {
    const file = await fs.readFile(path.join(process.cwd(), 'data/runs', `log-${day}.txt`), 'utf8');
    lines = file
      .split('\n')
      .map((l) => /line (\d+)$/.exec(l))
      .filter(Boolean)
      .map((m) => Number(m[1]));
  } catch (err) {
    lines = [];
  }
  ok('every line reached the log', lines.length === n, `${lines.length} of ${n}`);
  ok(
    'and in the order they were said',
    lines.every((v, i) => v === i),
    JSON.stringify(lines.slice(0, 12)),
  );
}

// ── 6. The machine is not let go of between paths ──────────────────────
{
  const index = await import(pathToFileURL(path.join(here, 'src/server/index.js')).href);
  const { setActiveRun, clearActiveRun, recentLines } = index;
  const before = recentLines().length;

  setActiveRun('meesho', { pathId: 'one' });
  setActiveRun('seller-hub', { pathId: 'one' });
  // Both browsers finish within a moment of each other and the queue has not yet
  // handed the next path over: the gap that used to let the hold go.
  clearActiveRun('meesho');
  clearActiveRun('seller-hub');
  await new Promise((r) => setTimeout(r, 80));
  setActiveRun('meesho', { pathId: 'two' });
  await new Promise((r) => setTimeout(r, 80));
  const said = recentLines()
    .slice(before)
    .map((m) => m.text || '');
  const released = said.filter((t) => /sleep again/.test(t)).length;
  ok('the hold is not dropped between one path and the next', released === 0, `${released} releases`);
  clearActiveRun();
}

// ── 7. A stop belongs to the runs that were going when it was pressed ────────
{
  const { requestStop, throwIfStopped } = await import(
    pathToFileURL(path.join(here, 'src/server/index.js')).href
  );
  const threw = (fn) => {
    try {
      fn();
      return false;
    } catch {
      return true;
    }
  };
  const already = Date.now() - 1000;
  const later = Date.now() + 1000;
  ok('nothing is stopped before Stop is pressed', !threw(() => throwIfStopped(already)));
  requestStop();
  ok('the run that was going stops', threw(() => throwIfStopped(already)));
  // The one that matters: with two browsers, a lane picks up its next path at any
  // moment, and that must not wipe a stop meant for the one still listing.
  ok('a run that starts afterwards is untouched', !threw(() => throwIfStopped(later)));
  ok('and the stopped one stays stopped', threw(() => throwIfStopped(already)));
}

process.chdir(here);
console.log(`  (${checks} checks underneath${bad ? `, ${bad} failed` : ''})`);
process.exit(bad ? 1 : 0);
