#!/usr/bin/env node
/**
 * Do two storefronts list at the same time — and still list correctly?
 *
 * Drives the real src/server/routes/run.js with the browser, the Meesho batch, the
 * path store and the profiles swapped for fixtures (see parallel-fixture/loader.mjs),
 * so the lane logic under test is the genuine article while nothing opens a browser,
 * touches an account or takes a SKU from the seller's ledger.
 *
 * What it proves:
 *   · Flipkart and Meesho overlap   — the point of the change.
 *   · Flipkart and Shopsy do not    — they are one signed-in Seller Hub, and a
 *                                     second window on the same profile cannot
 *                                     exist; listing them at once would mean
 *                                     switching partner underneath a half-filled
 *                                     form.
 *   · A lane that dies leaves the other one listing.
 *   · The finishing report still carries every storefront.
 *
 * Run: node tools/check-parallel.mjs
 */
import { register } from 'node:module';
import { pathToFileURL } from 'node:url';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

let checks = 0;
let bad = 0;
const ok = (label, pass, detail = '') => {
  checks += 1;
  if (!pass) bad += 1;
  console.log(`  ${pass ? '✓' : '✗'} ${label}${detail && !pass ? ` — ${detail}` : ''}`);
};

// Real files: the run hashes every Front View against every reused slot before it
// opens anything, and refuses a batch whose photos repeat.
const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'parallel-fixture-'));
process.env.FIXTURE_IMAGES = dir;
const write = async (name, byte) => {
  const file = path.join(dir, name);
  await fs.writeFile(file, Buffer.alloc(64, byte));
  return file;
};
for (const [i, name] of ['img2.png', 'img3.png', 'img4.png', 'img5.png'].entries()) {
  await write(name, 10 + i);
}
const fronts = [];
for (let i = 0; i < 4; i++) fronts.push(await write(`front-${i}.png`, 100 + i));

// The lanes start a few seconds apart in a real run, so two cold Chromium starts
// do not collide (see LANE_STAGGER_MS). Nothing here opens a browser and a whole
// fixture batch is over in half a second, so the wait is cut right down — far
// enough to still be measured below, short enough that the lanes still overlap.
process.env.LANE_STAGGER_MS = '150';

// Absolute throughout: a relative specifier here would resolve against tools/,
// and the loader matches on the resolved path.
const mod = (rel) => pathToFileURL(path.resolve(rel)).href;
register(mod('tools/parallel-fixture/loader.mjs'), pathToFileURL(`${process.cwd()}/`));
const stub = await import(mod('tools/parallel-fixture/index.js'));
const listing = await import(mod('tools/parallel-fixture/listing.js'));
const session = await import(mod('tools/parallel-fixture/session.js'));
const { runRequest } = await import(mod('src/server/routes/run.js'));

/** What a route would have sent back, so a check can read a refusal. */
const collector = () => ({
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
});

const body = (partners) => ({
  pathId: 'test-path',
  frontImages: fronts,
  partners,
  sendToQc: true,
  repeat: 1,
  profile: 'test-profile',
});

/** When each storefront was busy, read off the events it sent. */
function spans(events) {
  const out = {};
  for (const e of events) {
    if (e.type !== 'event') continue;
    if (!['item-start', 'item-done', 'batch-start'].includes(e.event)) continue;
    const key = e.storefront || 'run';
    const span = (out[key] ||= { from: e.at, to: e.at, items: 0 });
    span.from = Math.min(span.from, e.at);
    span.to = Math.max(span.to, e.at);
    if (e.event === 'item-done') span.items += 1;
  }
  return out;
}
const overlap = (a, b) => Boolean(a && b) && a.from < b.to && b.from < a.to;
const finished = (events) => events.find((e) => e.event === 'run-finished');
const row = (events, storefront) =>
  (finished(events)?.report || []).find((r) => r.storefront === storefront);

async function run(partners) {
  stub.reset();
  const at = Date.now();
  await runRequest({ body: body(partners) }, collector());
  return { events: [...stub.events], ms: Date.now() - at };
}

console.log('\nFlipkart and Meesho together');
{
  const { events, ms } = await run(['flipkart', 'meesho']);
  const s = spans(events);
  ok('both storefronts announced a batch', Boolean(s.flipkart && s.meesho));
  // Not the same instant: two cold Chromium starts together cost Seller Hub its
  // first paint, which it then has to retry. See LANE_STAGGER_MS.
  ok(
    'the second lane waited before it opened anything',
    s.meesho.from - s.flipkart.from >= 100,
    `${s.meesho.from - s.flipkart.from}ms apart`,
  );
  ok('their listing runs overlap in time', overlap(s.flipkart, s.meesho));
  const serial = (s.flipkart.to - s.flipkart.from) + (s.meesho.to - s.meesho.from);
  ok(
    'the run took less than the two of them end to end',
    ms < serial,
    `${ms}ms vs ${serial}ms of work`,
  );
  // The stream itself has to interleave: grouped events would mean one after the other.
  const dones = events.filter((e) => e.event === 'item-done').map((e) => e.storefront);
  const first = dones.indexOf('flipkart');
  const last = dones.lastIndexOf('flipkart');
  ok(
    'a Meesho listing finished between two Flipkart ones',
    dones.slice(first, last).includes('meesho'),
    dones.join(','),
  );
  ok('Flipkart listed all four', row(events, 'flipkart')?.listed === 4, JSON.stringify(row(events, 'flipkart')));
  ok('Meesho listed all four', row(events, 'meesho')?.listed === 4);
  ok('the report carries both storefronts', finished(events)?.report.length === 2);
  ok('every listing is in the finishing event', finished(events)?.done.length === 8);
}

console.log('\nFlipkart, Shopsy and Meesho together');
{
  const { events } = await run(['flipkart', 'shopsy', 'meesho']);
  const s = spans(events);
  ok('all three listed', [s.flipkart, s.shopsy, s.meesho].every(Boolean));
  ok(
    'Flipkart and Shopsy took turns — one Seller Hub, one window',
    !overlap(s.flipkart, s.shopsy),
  );
  ok('Meesho ran alongside them', overlap(s.meesho, s.flipkart) || overlap(s.meesho, s.shopsy));
  ok('the report carries all three', finished(events)?.report.length === 3);
  ok(
    'twelve listings in all',
    (finished(events)?.report || []).reduce((n, r) => n + r.listed, 0) === 12,
  );
}

console.log('\nWhen the Seller Hub lane dies');
{
  listing.fault.on = 'flipkart:fillTabs';
  const { events } = await run(['flipkart', 'meesho']);
  listing.fault.on = null;
  ok('Flipkart listed nothing', row(events, 'flipkart')?.listed === 0);
  ok('Flipkart reported its failures', row(events, 'flipkart')?.failed === 4);
  ok(
    'Meesho listed everything anyway',
    row(events, 'meesho')?.listed === 4,
    JSON.stringify(row(events, 'meesho')),
  );
  ok('the run still announced that it finished', Boolean(finished(events)));
  ok(
    'the failures reached the finishing event',
    finished(events)?.failed.length === 4,
    JSON.stringify(finished(events)?.failed),
  );
}

console.log('\nWhen the seller presses Stop mid-run');
{
  stub.reset();
  const started = runRequest({ body: body(['flipkart', 'meesho']) }, collector());
  setTimeout(() => stub.requestStop(), 150);
  await started;
  const events = [...stub.events];
  const listed = (finished(events)?.report || []).reduce((n, r) => n + r.listed, 0);
  ok('it stopped before listing everything', listed < 8, `${listed} of 8 listed`);
  ok('but kept what it had already listed', listed > 0, `${listed} listed`);
  ok('both storefronts still reported', finished(events)?.report.length === 2);
  ok(
    'a stop is not reported as a crash',
    !events.some((e) => /could not run|stopped: /.test(e.text || '')),
    (events.find((e) => /could not run|stopped: /.test(e.text || '')) || {}).text,
  );
  stub.clearActiveRun();
}

console.log('\nWhen the Seller Hub browser will not open at all');
{
  session.fault.on = true;
  const { events } = await run(['flipkart', 'meesho']);
  session.fault.on = false;
  ok('Flipkart is still in the report', Boolean(row(events, 'flipkart')));
  ok(
    'and the report says why',
    /would not open/.test((row(events, 'flipkart')?.errors || []).join(' ')),
    JSON.stringify(row(events, 'flipkart')),
  );
  ok('Meesho listed all four regardless', row(events, 'meesho')?.listed === 4);
  ok('the run announced that it finished', Boolean(finished(events)));
}

console.log('\nOne storefront on its own');
{
  const { events } = await run(['meesho']);
  ok('Meesho still lists', row(events, 'meesho')?.listed === 4);
  const tagged = events.filter((e) => e.tag);
  ok('nothing is tagged when there is only one lane', tagged.length === 0, `${tagged.length} tagged`);
  const said = events.find((e) => /at the same time/.test(e.text || ''));
  ok('and it does not claim to be running two', !said);
}

console.log('\nThe parts that sit underneath (separate process)');
const child = spawnSync(process.execPath, [path.resolve('tools/check-lanes-underneath.mjs')], {
  encoding: 'utf8',
  env: { ...process.env, PARALLEL_SCRATCH: dir },
});
process.stdout.write(child.stdout || '');
if (child.stderr) process.stderr.write(child.stderr);
checks += 1;
if (child.status !== 0) bad += 1;

// ── The page shares these files, and the page has no process ────────────────
// LANE_STAGGER_MS read process.env at the top of constants.js, which RunPanel
// imports: the server was fine and the page died before React drew a thing. A
// browser has no process, so this loads the shared module with none.
console.log('\nWhat the page imports from the server');
{
  const probe = spawnSync(
    process.execPath,
    [
      '-e',
      "globalThis.process = undefined; import('./src/server/constants.js').then(" +
        '(m) => { if (!m.LANE_STAGGER_MS) throw new Error("no stagger"); },' +
        ').catch((e) => { console.error(e.message); globalThis.process = undefined; });',
    ],
    { encoding: 'utf8', cwd: path.resolve('.') },
  );
  ok(
    'the shared constants load in something with no process',
    probe.status === 0 && !probe.stderr.trim(),
    (probe.stderr || '').split('\n')[0],
  );
}

await fs.rm(dir, { recursive: true, force: true });
console.log(`\n${bad ? `${bad} of ${checks} checks failed.` : `All ${checks} checks passed.`}\n`);
process.exit(bad ? 1 : 0);
