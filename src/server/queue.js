import { broadcast, getActiveRun, setActiveRun, clearActiveRun } from './index.js';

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

/**
 * Which browser a storefront needs. The queue schedules by browser, not by path.
 *
 * Flipkart and Shopsy are one signed-in Seller Hub and take turns; Meesho is its
 * own account in its own window. So they are two queues wearing one list: each
 * browser walks the jobs in order and takes the next one that wants it, without
 * waiting for what the other is doing. Queue two paths for both platforms and
 * Meesho starts the second one the moment it finishes the first, while Flipkart is
 * still working through its own — which is an hour a night that used to be spent
 * watching an idle browser.
 */
export const LANES = { 'seller-hub': ['flipkart', 'shopsy'], meesho: ['meesho'] };
export const laneOf = (storefront) => (storefront === 'meesho' ? 'meesho' : 'seller-hub');
/** The lanes a job needs, in a stable order, from the storefronts it asked for. */
export const lanesOf = (storefronts = []) =>
  Object.keys(LANES).filter((lane) => storefronts.some((s) => laneOf(s) === lane));

const jobs = [];
let nextId = 1;
let runner = null;
/** One flag per browser: two drains of the same browser would double-book it. */
const draining = new Set();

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

/** Jobs still wanting this browser, in the order they were added. */
const waitingFor = (lane) => jobs.filter((job) => job.lanes[lane] === 'waiting');
/** Nothing of this job left to do anywhere. */
const allDone = (job) => Object.values(job.lanes).every((state) => state === 'done');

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
  // Where each browser has got to with this job: the two can be far apart, and a
  // queue that says only "waiting" cannot show that Meesho has already listed it.
  lanes: { ...job.lanes },
});

export const listQueue = () => jobs.map(summary);

function announce() {
  broadcast({ type: 'event', event: 'queue', jobs: listQueue() });
}

export function enqueue(job) {
  const lanes = {};
  for (const lane of lanesOf(job.storefronts || [])) lanes[lane] = 'waiting';
  const entry = { ...job, lanes, id: `q${nextId++}`, addedAt: new Date().toISOString() };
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

/**
 * Take a job off the queue — or as much of it as has not started.
 *
 * A job can be listing on one browser and still waiting for the other, so it is no
 * longer simply in the queue or out of it. What has not started is dropped; what is
 * running keeps running, because the way to end that is Stop, which leaves a
 * part-built draft rather than a browser mid-keystroke.
 */
export function removeJob(id) {
  const job = jobs.find((j) => j.id === id);
  if (!job) return null;
  const running = Object.keys(job.lanes).filter((lane) => job.lanes[lane] === 'running');
  for (const lane of Object.keys(job.lanes)) {
    if (job.lanes[lane] === 'waiting') job.lanes[lane] = 'done';
  }
  if (running.length) {
    broadcast({
      type: 'info',
      text:
        `Taken off the queue: ${job.pathName} — but it is already listing on ` +
        `${running.join(' and ')}, which carries on. Press Stop to end that.`,
    });
    announce();
    return summary(job);
  }
  jobs.splice(jobs.indexOf(job), 1);
  broadcast({ type: 'info', text: `Taken off the queue: ${job.pathName}` });
  announce();
  return summary(job);
}

export function clearQueue() {
  const dropped = jobs.filter((job) => !Object.values(job.lanes).includes('running'));
  // Same rule as one job: what has already reached a browser is left to it.
  for (const job of jobs) {
    for (const lane of Object.keys(job.lanes)) {
      if (job.lanes[lane] === 'waiting') job.lanes[lane] = 'done';
    }
  }
  for (const job of dropped) jobs.splice(jobs.indexOf(job), 1);
  const n = dropped.length;
  if (!n && !jobs.length) return 0;
  broadcast({
    type: 'info',
    text:
      `Queue cleared — ${n} run${n === 1 ? '' : 's'} dropped` +
      `${jobs.length ? `, ${jobs.length} already listing and left to finish` : ''}.`,
  });
  announce();
  return n;
}

/**
 * Start queued runs, one browser at a time, until nothing is waiting for it.
 *
 * Called when a job is added and again whenever a lane falls free — including from
 * inside a run, the moment that run's Meesho browser is done, long before its
 * Flipkart one is. Both guards matter: the per-lane flag because those two can land
 * together, and the active check because a run started from the Run panel owns that
 * browser until it says otherwise.
 *
 * A job that fails does not stop the queue. The seller queued three paths and went
 * to do something else; the one with a missing photo should say so and let the
 * other two run, not leave all three unlisted. A job that fails on one browser
 * still runs on the other: a Flipkart OTP is no reason for Meesho to skip the path.
 */
export async function drainLane(lane) {
  if (draining.has(lane)) return;
  if (getActiveRun(lane)) return;
  draining.add(lane);
  /**
   * The browser is held by the queue for the whole job, not by the listing inside
   * it.
   *
   * A run gives its browser back the moment its own listing ends, which is how the
   * other path gets to start early — but between that and the queue reaching the
   * next job the browser reads as free, and a Run pressed in that instant would
   * have taken a browser the queue was already handing over. Two Chromiums on one
   * profile directory is not a thing to find out about at two in the morning.
   */
  const held = Symbol('queued');
  try {
    for (;;) {
      const job = waitingFor(lane)[0];
      if (!job) break;
      job.lanes[lane] = 'running';
      // Taken before anything is awaited, so there is no moment where the lane is
      // free and this job already has it.
      setActiveRun(lane, {
        queued: job.id,
        pathId: job.pathId,
        pathName: job.pathName,
        storefronts: LANES[lane],
        holds: 'job',
        token: held,
      });
      announce();
      try {
        // Resolved here rather than before the loop so that nothing is awaited
        // between taking this browser and being asked for it; it is one cached
        // import after the first job.
        const run = await getRunner();
        await run(job, lane);
      } catch (err) {
        broadcast({ type: 'error', text: `Queued run failed: ${job.pathName} — ${err.message}` });
      }
      job.lanes[lane] = 'done';
      // Off the list only when every browser it asked for has had it. Until then it
      // stays, showing what is done and what is still waiting.
      if (allDone(job)) {
        const i = jobs.indexOf(job);
        if (i !== -1) jobs.splice(i, 1);
      }
      announce();
    }
  } finally {
    // Nothing left for this browser: let it go, unless a run has since taken it.
    clearActiveRun(lane, held);
    draining.delete(lane);
    announce();
    settle();
  }
}

/** Every browser, from a single call — what a new job or a finished run asks for. */
export function drain() {
  for (const lane of Object.keys(LANES)) drainLane(lane);
}

/**
 * The night is over when no browser is listing and nothing is waiting for one.
 *
 * Only this module can tell: a run cannot know whether another is about to follow
 * it, and with two browsers going at different speeds, neither can the one that
 * happens to finish last. The final report is cut here.
 */
function settle() {
  if (draining.size) return;
  if (jobs.length) return;
  if (Object.keys(LANES).some((lane) => getActiveRun(lane))) return;
  broadcast({ type: 'event', event: 'queue-drained' });
}

