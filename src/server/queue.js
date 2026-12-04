import { broadcast, getActiveRun } from './index.js';

/**
 * Runs waiting their turn at the browser.
 *
 * One run holds the Playwright session for as long as it takes — fifty listings is
 * about an hour — and starting a second would have two batches fighting over the
 * same browser profile and the same half-built form, so a second request is refused
 * outright. That refusal is right, but it made the hour dead time: the seller could
 * pick the next path and generate its images, and then had to sit and watch for the
 * batch to end to press the button.
 *
 * So the setup is kept and the press is not needed. A queued job is the exact
 * request body the Run panel would have posted, held until the browser is free.
 *
 * It lives in memory, deliberately. Reloading the tab does not lose it, because it
 * is the server's and not the page's — but restarting the server does, and that is
 * the safer failure: a queue read back from disk at boot would start putting
 * listings live before anyone had looked at the screen.
 */

const jobs = [];
let nextId = 1;
let runner = null;
let draining = false;

/**
 * The run route owns the active-run lock and knows how to run a job, so the runner
 * lives there — and is fetched the first time one is needed, not at import.
 *
 * Importing it at the top would be a cycle: queue → routes/run → queue, and run.js
 * is reached through index.js while queue.js is still evaluating, so a registration
 * call made during run.js's own evaluation lands in this module's temporal dead zone
 * ("Cannot access 'runner' before initialization"). By the time anything is queued,
 * every module is long since evaluated and the import resolves from cache.
 */
async function getRunner() {
  if (!runner) ({ runQueuedJob: runner } = await import('./routes/run.js'));
  return runner;
}

/** Replace the runner. Only a harness does this; the app uses the import above. */
export function setQueueRunner(fn) {
  runner = fn;
}

/** What the client is told about a job — never the image paths or the whole body. */
const summary = (job) => ({
  id: job.id,
  kind: job.kind,
  pathId: job.pathId,
  pathName: job.pathName,
  // Whose run it is. With three sellers' catalogues in one app, a queue that only
  // says "Net Table Cover variation" is a queue you have to guess at.
  profile: job.profile,
  profileName: job.profileName,
  listings: job.listings,
  storefronts: job.storefronts,
  sendToQc: job.sendToQc,
  addedAt: job.addedAt,
});

export const listQueue = () => jobs.map(summary);

function announce() {
  broadcast({ type: 'event', event: 'queue', jobs: listQueue() });
}

export function enqueue(job) {
  const entry = { ...job, id: `q${nextId++}`, addedAt: new Date().toISOString() };
  jobs.push(entry);
  broadcast({
    type: 'info',
    text: `Queued${entry.profileName ? ` for ${entry.profileName}` : ''}: ${entry.pathName} — ${
      entry.listings
    } listing${entry.listings === 1 ? '' : 's'}, ${jobs.length} waiting.`,
  });
  announce();
  // Nothing is running, so this one starts now rather than waiting for a run that
  // will never finish because it never began.
  drain();
  return summary(entry);
}

export function removeJob(id) {
  const i = jobs.findIndex((j) => j.id === id);
  if (i === -1) return null;
  const [gone] = jobs.splice(i, 1);
  broadcast({ type: 'info', text: `Taken off the queue: ${gone.pathName}` });
  announce();
  return summary(gone);
}

export function clearQueue() {
  if (!jobs.length) return 0;
  const n = jobs.length;
  jobs.length = 0;
  broadcast({ type: 'info', text: `Queue cleared — ${n} run${n === 1 ? '' : 's'} dropped.` });
  announce();
  return n;
}

/**
 * Start queued runs one after another until the queue is empty.
 *
 * Called when a job is added and again when a run finishes. Both guards matter: the
 * `draining` flag because those two can land together, and the active-run check
 * because a run started directly from the Run panel owns the browser and will call
 * this itself when it is done.
 *
 * A job that fails does not stop the queue. The seller queued three paths and went
 * to do something else; the one with a missing photo should say so and let the other
 * two run, not leave all three unlisted.
 */
export async function drain() {
  if (draining) return;
  if (getActiveRun()) return;
  draining = true;
  try {
    const run = await getRunner();
    while (jobs.length) {
      const job = jobs.shift();
      announce();
      try {
        await run(job);
      } catch (err) {
        broadcast({ type: 'error', text: `Queued run failed: ${job.pathName} — ${err.message}` });
      }
    }
  } finally {
    draining = false;
    announce();
    // The browser is idle and nothing is waiting: whatever has been listing since the
    // last time this was true is one night's work, and it is finished. Said out loud
    // because only this function knows it — a run cannot tell whether another is
    // about to follow it, and guessing from the queue's depth at the moment a run
    // ends gets it wrong by one job either way. The final report is cut here.
    broadcast({ type: 'event', event: 'queue-drained' });
  }
}
