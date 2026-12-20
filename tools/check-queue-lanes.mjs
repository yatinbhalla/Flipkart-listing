#!/usr/bin/env node
/**
 * Does a browser that finishes early take the next path, or stand and wait?
 *
 * Two paths queued for Flipkart and Meesho used to be four batches in a fixed
 * order: both browsers on path one, both idle until the slower finished, then both
 * on path two. Meesho is usually the quicker of the two, so it spent a good part of
 * every night watching Flipkart work.
 *
 * The queue now schedules by browser rather than by path: each one walks the queue
 * in order and takes the next job that wants it. This drives the real queue and the
 * real run route, with the browser, the Meesho batch and the path store swapped for
 * the fixtures next door — so nothing opens, nothing lists, and no SKU leaves the
 * seller's ledger.
 *
 * Run: node tools/check-queue-lanes.mjs
 */
import { register } from 'node:module';
import { pathToFileURL } from 'node:url';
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

// Real files: a run hashes every Front View against every reused slot before it
// opens anything.
const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'queue-lanes-'));
process.env.FIXTURE_IMAGES = dir;
process.env.LANE_STAGGER_MS = '10';
const write = async (name, byte) => {
  const file = path.join(dir, name);
  await fs.writeFile(file, Buffer.alloc(64, byte));
  return file;
};
for (const [i, name] of ['img2.png', 'img3.png', 'img4.png', 'img5.png'].entries()) {
  await write(name, 10 + i);
}
const fronts = [];
for (let i = 0; i < 3; i++) fronts.push(await write(`front-${i}.png`, 100 + i));

// Against the project, not the working directory: the check works in a scratch
// directory so that nothing it breaks on purpose lands in the seller's own trouble
// log, and the fixtures still have to be found.
const here = process.cwd();
const mod = (rel) => pathToFileURL(path.resolve(here, rel)).href;
register(mod('tools/parallel-fixture/loader.mjs'), pathToFileURL(`${here}/`));
process.chdir(dir);
const stub = await import(mod('tools/parallel-fixture/index.js'));
const meesho = await import(mod('tools/parallel-fixture/meesho.js'));
const queue = await import(mod('src/server/queue.js'));
const { routeRun } = await import(mod('tools/parallel-fixture/route.mjs'));

// Meesho finishes a path well before the Seller Hub does, which is the case worth
// testing: the quick browser must not sit and wait for the slow one.
meesho.pace.perListing = 20;

/** The name a run announces comes from the store, so the check matches on that. */
const named = (pathId) => `Fixture Path (${pathId})`;

const job = (pathId, storefronts, repeat = 1) => ({
  kind: 'flipkart',
  pathId,
  pathName: named(pathId),
  profile: 'test-profile',
  profileName: 'Test Seller',
  listings: fronts.length * repeat,
  storefronts,
  sendToQc: true,
  body: {
    pathId,
    frontImages: fronts,
    partners: storefronts,
    sendToQc: true,
    repeat,
    profile: 'test-profile',
  },
});

/** Wait for the queue to empty and every browser to fall idle. */
const settled = () =>
  new Promise((resolve) => {
    const tick = () => {
      const idle = !queue.listQueue().length && !stub.activeCount();
      if (idle) return resolve();
      setTimeout(tick, 20);
    };
    setTimeout(tick, 50);
  });

/** Every batch-start, in the order the two browsers announced them. */
const batches = (events) =>
  events
    .filter((e) => e.event === 'batch-start')
    .map((e) => ({ storefront: e.storefront, pathName: e.pathName, at: e.at }));

console.log('\nTwo paths, both storefronts');
{
  stub.reset();
  queue.enqueue(job('test-path', ['flipkart', 'meesho']));
  queue.enqueue(job('test-path-2', ['flipkart', 'meesho']));
  await settled();
  const events = [...stub.events];
  const started = batches(events);

  ok('every browser listed every path', started.length === 4, JSON.stringify(started.map((b) => `${b.storefront}:${b.pathName}`)));
  const fkTwo = started.find((b) => b.storefront === 'flipkart' && b.pathName === named('test-path-2'));
  const msTwo = started.find((b) => b.storefront === 'meesho' && b.pathName === named('test-path-2'));
  const fkOneDone = events
    .filter((e) => e.event === 'item-done' && e.storefront === 'flipkart')
    .slice(0, fronts.length)
    .at(-1);
  ok(
    'Meesho started the second path before Flipkart had finished the first',
    msTwo && fkOneDone && msTwo.at < fkOneDone.at,
    msTwo && fkOneDone ? `${fkOneDone.at - msTwo.at}ms` : 'one of them never happened',
  );
  ok('each browser kept the queue in order', Boolean(fkTwo && msTwo));
  ok(
    'and neither did a path twice',
    new Set(started.map((b) => `${b.storefront}:${b.pathName}`)).size === 4,
  );
  const drained = events.filter((e) => e.event === 'queue-drained');
  ok('the night is called over exactly once', drained.length === 1, `${drained.length} times`);
  ok('the last word comes after the last listing', drained[0]?.at >= started.at(-1)?.at);
  ok('the queue is empty afterwards', queue.listQueue().length === 0);

  // The page hears a run's ending and its last listing as two separate things, and
  // when both land in one render it needs to know which run each belongs to —
  // otherwise a finished run's last tick raises the bar its ending just took down.
  const ticks = events.filter((e) => e.event === 'item-done');
  ok('every listing says which run it belongs to', ticks.length > 0 && ticks.every((e) => e.runId));
  const ids = new Set(events.filter((e) => e.event === 'batch-start').map((e) => e.runId));
  ok(
    'and it is a run that announced itself',
    ticks.every((e) => ids.has(e.runId)),
    JSON.stringify([...new Set(ticks.map((e) => e.runId))]),
  );
  ok(
    'the ending carries the same one',
    events.filter((e) => e.event === 'run-finished').every((e) => !e.runId || ids.has(e.runId)),
  );
}

console.log('\nA path for one storefront, queued behind one for both');
{
  stub.reset();
  queue.enqueue(job('test-path', ['flipkart', 'meesho']));
  queue.enqueue(job('test-path-2', ['meesho']));
  await settled();
  const started = batches([...stub.events]);
  ok('three batches in all', started.length === 3, JSON.stringify(started.map((b) => b.pathName)));
  ok(
    'the Meesho-only path did not wait for Flipkart',
    started.filter((b) => b.storefront === 'meesho').length === 2,
  );
  ok(
    'and Flipkart was never asked for it',
    !started.some((b) => b.storefront === 'flipkart' && b.pathName === named('test-path-2')),
  );
}

console.log('\nWhat the queue shows while it works');
{
  stub.reset();
  meesho.pace.perListing = 120;
  queue.enqueue(job('test-path', ['flipkart', 'meesho']));
  queue.enqueue(job('test-path-2', ['flipkart', 'meesho']));
  // Caught mid-flight rather than at the end: the point of the panel is what it
  // says while the two browsers are in different places.
  await new Promise((r) => setTimeout(r, 260));
  const mid = queue.listQueue();
  const states = mid.flatMap((j) => Object.entries(j.lanes).map(([lane, s]) => `${j.pathName}/${lane}:${s}`));
  ok('the queue says where each browser has got to', states.length > 0, JSON.stringify(states));
  ok(
    'a job is only off the list when every browser has had it',
    mid.every((j) => Object.values(j.lanes).some((s) => s !== 'done')),
    JSON.stringify(states),
  );
  await settled();
  ok('and it empties when they have', queue.listQueue().length === 0);
  meesho.pace.perListing = 20;
}

console.log('\nThe Run button, with paths already queued behind it');
{
  stub.reset();
  meesho.pace.perListing = 20;
  // The seller's actual night: press Run for the first path, then queue two more
  // while it is going.
  const first = routeRun(job('test-path', ['flipkart', 'meesho']).body);
  await new Promise((r) => setTimeout(r, 20));
  queue.enqueue(job('test-path-2', ['flipkart', 'meesho']));
  queue.enqueue(job('test-path-3', ['flipkart', 'meesho']));
  const started = await first;
  ok('the run itself was not refused', started.code === 200, `got ${started.code}`);
  await settled();
  const seen = batches([...stub.events]);
  ok('all three paths listed on both browsers', seen.length === 6, JSON.stringify(seen.map((b) => `${b.storefront}:${b.pathName}`)));
  ok('every browser came to rest', stub.activeCount() === 0);
  const drained = [...stub.events].filter((e) => e.event === 'queue-drained');
  ok('the night was called over once', drained.length === 1, `${drained.length} times`);
  ok(
    'and after the last listing, not before it',
    drained[0]?.at >= [...stub.events].filter((e) => e.event === 'item-done').at(-1)?.at,
  );
}

console.log('\nThe run that is over does not free a browser that has moved on');
{
  stub.reset();
  meesho.pace.perListing = 60;
  // A long Meesho job queued behind a run on both browsers: Meesho finishes its
  // share of the run, takes the queued path, and is still listing it when the run
  // itself ends and hands its browsers back.
  const running = routeRun(job('test-path', ['flipkart', 'meesho'], 3).body);
  await new Promise((r) => setTimeout(r, 20));
  queue.enqueue(job('test-path-2', ['meesho'], 8));
  await running;

  const held = stub.getActiveRun('meesho');
  ok('Meesho is still held by the path it took from the queue', Boolean(held), 'the lock was given away');
  ok(
    'and the page is told something is still listing',
    stub.activeCount() > 0,
    `${stub.activeCount()} browsers busy`,
  );
  // The Run panel must refuse a second Meesho run while that one is going.
  const second = await routeRun(job('test-path-3', ['meesho']).body);
  ok('a second Meesho run is refused', second.code === 409, `got ${second.code}`);

  await settled();
  ok('and it finishes on its own', stub.activeCount() === 0 && !queue.listQueue().length);
  meesho.pace.perListing = 20;
}

console.log('\nStop, while the other browser is starting its next path');
{
  stub.reset();
  meesho.pace.perListing = 30;
  queue.enqueue(job('test-path', ['flipkart', 'meesho']));
  queue.enqueue(job('test-path-2', ['meesho']));
  // Long enough for Meesho to have moved on to its second path, so the stop lands
  // in exactly the window that used to lose it.
  await new Promise((r) => setTimeout(r, 300));
  stub.requestStop();
  await settled();
  const events = [...stub.events];
  const listed = events.filter((e) => e.event === 'item-done' && e.ok).length;
  ok('the stop was heard', listed < 9, `${listed} listings went out`);
  ok('nothing crashed on the way out', !events.some((e) => /could not run/.test(e.text || '')));
  ok('every browser came to rest', stub.activeCount() === 0);
  ok('and the queue did not keep the stopped job', queue.listQueue().length === 0);
}

// Out of it before removing it: Windows will not delete the working directory.
process.chdir(here);
await fs.rm(dir, { recursive: true, force: true });
console.log(`\n${bad ? `${bad} of ${checks} checks failed.` : `All ${checks} checks passed.`}\n`);
process.exit(bad ? 1 : 0);
