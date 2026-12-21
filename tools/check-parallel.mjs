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
// And work in it. The run writes as it goes now — the trouble log keeps a journal
// and screenshots under data/ — and a check has no business putting fixture
// failures into the seller's own record of what went wrong last night.
const here = process.cwd();
process.chdir(dir);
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
// Likewise the pause after a crashed tab: half a minute in a real run, so the
// memory it was holding is back before the form is loaded again (CRASH_BREATHERS_MS),
// and a tenth of a second here.
process.env.CRASH_WAIT_MS = '100';

// Absolute throughout, and against the project rather than the working directory:
// a relative specifier here would resolve against tools/, the loader matches on the
// resolved path, and the check works in a scratch directory of its own.
const mod = (rel) => pathToFileURL(path.resolve(here, rel)).href;
register(mod('tools/parallel-fixture/loader.mjs'), pathToFileURL(`${here}/`));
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

console.log('\nWhen the listing tab runs out of memory');
{
  // The thing that keeps happening to the seller overnight: "Aw, Snap! — Error code:
  // Out of Memory" on one listing of fifty, and every listing after it tried against
  // a tab that cannot answer. A reload by hand fixed it each time; this is the run
  // doing that for itself.
  stub.reset();
  await session.reset();
  const started = runRequest({ body: body(['flipkart']) }, collector());
  // Mid-batch, once a listing or two is safely behind it.
  setTimeout(() => session.crashTab(), 120);
  await started;
  const events = [...stub.events];
  const report = row(events, 'flipkart');

  ok('the crash was noticed', events.some((e) => /tab crashed/.test(e.text || '')), 'nothing said');
  ok(
    'and it was not blamed on the listing',
    !events.some((e) => /listing \d+\/\d+ failed/.test(e.text || '')),
    (events.find((e) => /failed/.test(e.text || '')) || {}).text,
  );
  ok('the batch finished all four anyway', report?.listed === 4, JSON.stringify(report));
  ok('with nothing recorded as failed', report?.failed === 0);
  ok('the browser was never relaunched', session.opened.length === 1, `${session.opened.length} launches`);
  ok('a fresh tab was opened in it', session.tabsOpened() > 1, `${session.tabsOpened()} tabs`);
}

console.log('\nWhen the tab is nearly out of memory but still alive');
{
  // The half that stops the crash happening at all: a tab close to its limit is
  // swapped between listings, where nothing is half-built.
  stub.reset();
  await session.reset();
  const started = runRequest({ body: body(['flipkart']) }, collector());
  setTimeout(() => session.fillHeap(0.95), 120);
  await started;
  const events = [...stub.events];
  ok(
    'the run said it was replacing the tab',
    events.some((e) => /starting a fresh one/.test(e.text || '')),
    'nothing said',
  );
  ok('it opened one', session.tabsOpened() > 1, `${session.tabsOpened()} tabs`);
  ok('nothing was interrupted', row(events, 'flipkart')?.listed === 4);
  ok('and no crash was reported', !events.some((e) => /tab crashed/.test(e.text || '')));
  await session.reset();
}

console.log('\nWhen a tab has been open a long time');
{
  // The half that performance.memory cannot see: five images a listing, their
  // previews, a five-tab form and a variant matrix, held by a tab that has been
  // open since midnight. Retired on a count rather than on a reading.
  stub.reset();
  await session.reset();
  process.env.TAB_LIFE_LISTINGS = '2';
  await runRequest({ body: body(['flipkart']) }, collector());
  delete process.env.TAB_LIFE_LISTINGS;
  const events = [...stub.events];
  ok(
    'the tab was retired mid-batch',
    events.some((e) => /has built \d+ listings/.test(e.text || '')),
    'nothing said',
  );
  ok('more than one tab was used', session.tabsOpened() > 1, `${session.tabsOpened()} tabs`);
  ok('the browser stayed where it was', session.opened.length === 1);
  ok('and all four listings went out', row(events, 'flipkart')?.listed === 4);
  await session.reset();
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

console.log('\nWhen the session signs out mid-batch');
{
  // The night this came from: the Seller Hub session expired, and every listing
  // after it was built three times and abandoned — four images lost to something
  // no amount of retrying could fix, because Flipkart's sign-in ends in an OTP to
  // the seller's phone. Had it happened an hour earlier it would have been fifty.
  stub.reset();
  await session.reset();
  const started = runRequest({ body: body(['flipkart']) }, collector());
  setTimeout(() => session.signOut(), 120);
  // The seller comes down in the morning.
  setTimeout(() => session.signIn(), 500);
  await started;
  const events = [...stub.events];
  const report = row(events, 'flipkart');

  ok('it says it is waiting', events.some((e) => /NOT SIGNED IN/.test(e.text || '')), 'nothing said');
  ok(
    'and the bar is told, so a held run does not look like a working one',
    events.some((e) => e.event === 'waiting' && e.what === 'sign in'),
  );
  ok(
    'the waiting is cleared once they are in',
    events.filter((e) => e.event === 'waiting').at(-1)?.what === '',
  );
  ok('nothing was skipped', report?.listed === 4, JSON.stringify(report));
  ok('and nothing was burned', report?.failed === 0, JSON.stringify(report?.errors));
  const starts = events.filter((e) => e.event === 'item-start').map((e) => e.index);
  ok(
    'the listing it stopped on is the one it went back to',
    starts.some((v, i) => starts.indexOf(v) !== i),
    JSON.stringify(starts),
  );
  ok(
    'and every listing was begun, in order',
    [0, 1, 2, 3].every((n) => starts.includes(n)),
    JSON.stringify(starts),
  );
}

console.log('\nWhen nobody ever signs in');
{
  // The other half of leaving it alone: the rest of the batch is left unattempted
  // rather than spent. A listing not attempted can go out tomorrow; one marked
  // failed with its SKU burned cannot.
  stub.reset();
  await session.reset();
  process.env.SIGNIN_WAIT_MS = '300';
  const started = runRequest({ body: body(['flipkart']) }, collector());
  // Part-way in, so there is both something listed and something left.
  setTimeout(() => session.signOut(), 260);
  await started;
  delete process.env.SIGNIN_WAIT_MS;
  const events = [...stub.events];
  const report = row(events, 'flipkart');

  ok('it gave up waiting', events.some((e) => /Still not signed in/.test(e.text || '')));
  ok('it listed what it could before the wall', report?.listed > 0, JSON.stringify(report));
  ok('it did not list everything', report?.listed < 4, JSON.stringify(report));
  ok(
    'and it failed nothing — the rest are untouched',
    report?.failed === 0,
    JSON.stringify(report?.errors),
  );
  ok(
    'the run still reported and did not hang',
    Boolean(finished(events)),
  );
  ok(
    'the bar is not left saying it is waiting',
    events.filter((e) => e.event === 'waiting').at(-1)?.what === '',
  );
}

console.log('\nWhat the morning finds in the trouble log');
{
  // Everything above has been breaking things on purpose for the last few seconds:
  // a lane that failed every listing, a crashed tab, a browser that would not open.
  // All of it should be written down, and the two kinds told apart — what the app
  // got over, and what is still a job for the seller.
  const trouble = await import(mod('src/host/trouble.js'));
  const all = await trouble.entries();
  ok('the night left entries behind', all.length > 0, `${all.length} entries`);
  ok(
    'newest first',
    all.every((e, i) => i === 0 || e.at <= all[i - 1].at),
    JSON.stringify(all.slice(0, 2).map((e) => e.at)),
  );

  const crashes = all.filter((e) => e.kind === 'crash');
  ok('the crashed tab is in there', crashes.length > 0, `${crashes.length}`);
  ok(
    'and it is marked as something the app got over',
    crashes.every((e) => e.outcome === 'fixed'),
    JSON.stringify(crashes.map((e) => e.outcome)),
  );
  ok(
    'with no picture, because a dead tab cannot be photographed',
    crashes.every((e) => !e.shot && /died/.test(e.shotNote || '')),
    JSON.stringify(crashes.map((e) => e.shotNote)),
  );

  const signIns = all.filter((e) => e.kind === 'login');
  ok('the sign-in walls are in there', signIns.length >= 2, `${signIns.length}`);
  ok(
    'one waited and was got past, one was not',
    signIns.some((e) => e.outcome === 'fixed') && signIns.some((e) => e.outcome === 'given-up'),
    JSON.stringify(signIns.map((e) => e.outcome)),
  );

  const lost = all.filter((e) => e.outcome === 'given-up');
  ok('the listings that were lost are in there', lost.length > 0, `${lost.length}`);
  ok(
    'each says which storefront and which listing',
    lost.every((e) => e.storefront && (e.where || e.kind === 'browser')),
    JSON.stringify(lost.map((e) => [e.storefront, e.where])),
  );
  ok(
    'and a failure that could be photographed was',
    lost.some((e) => e.shot),
    JSON.stringify(lost.map((e) => [e.kind, e.shot, e.shotNote])),
  );
  ok(
    'the picture is a real file',
    await (async () => {
      const shot = lost.find((e) => e.shot);
      if (!shot) return false;
      const file = await trouble.shotPath(shot.id);
      return Boolean(file) && (await fs.stat(file)).size > 0;
    })(),
  );
  ok(
    'every entry carries the log lines around it',
    all.every((e) => Array.isArray(e.lines)),
  );
  ok(
    'a made-up id gets no picture',
    (await trouble.shotPath('../../../etc/passwd')) === null,
  );

  // It survives the night it describes: the journal is a file, not a variable.
  const again = await import(`${mod('src/host/trouble.js')}?second`);
  const reread = await again.entries();
  ok('and it is still there after a restart', reread.length === all.length, `${reread.length}`);

  // Ticking one off, and forgetting one.
  const first = all[0];
  await trouble.setHandled(first.id, true);
  ok('an entry can be ticked off', (await trouble.entries())[0].handled === true);
  await trouble.forget(first.id);
  ok('and forgotten', !(await trouble.entries()).some((e) => e.id === first.id));
  const left = (await trouble.entries()).length;
  await trouble.clear();
  ok('the lot can be cleared', (await trouble.entries()).length === 0, `${left} before`);
}

console.log('\nWhen a run stops getting anywhere');
{
  // The hang: nothing crashes, nothing errors, the bar still says 7 of 50 and the
  // browser is sitting on a form nobody is filling in. Only the clock notices.
  const { watchProgress } = await import(mod('src/host/stall.js'));
  const stalls = [];
  const watch = watchProgress({ after: 300, onStall: (m) => stalls.push(m) });
  await new Promise((r) => setTimeout(r, 200));
  watch.beat();
  await new Promise((r) => setTimeout(r, 200));
  ok('a run that is working is left alone', stalls.length === 0, `${stalls.length} stalls`);

  await new Promise((r) => setTimeout(r, 700));
  ok('silence is noticed', stalls.length === 1, `${stalls.length} stalls`);
  await new Promise((r) => setTimeout(r, 700));
  ok('but only once per hang', stalls.length === 1, `${stalls.length} stalls`);

  watch.beat();
  await new Promise((r) => setTimeout(r, 700));
  ok('a fresh hang is noticed afresh', stalls.length === 2, `${stalls.length} stalls`);

  watch.stop();
  await new Promise((r) => setTimeout(r, 700));
  ok('and nothing is watched after the lane ends', stalls.length === 2, `${stalls.length} stalls`);
}

// Back to the project before anything that reads it: the child harness, the page's
// own import check, and the tidy-up of the scratch directory itself — which Windows
// will not remove while it is the working directory.
process.chdir(here);

console.log('\nThe parts that sit underneath (separate process)');
const child = spawnSync(process.execPath, [path.resolve(here, 'tools/check-lanes-underneath.mjs')], {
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
