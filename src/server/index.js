import 'dotenv/config';
import express from 'express';
import { createServer } from 'http';
import { WebSocketServer } from 'ws';
import cors from 'cors';
import fs from 'fs/promises';
import pathsRouter from './routes/paths.js';
import runRouter from './routes/run.js';
import uploadsRouter from './routes/uploads.js';
import debugRouter from './routes/debug.js';
import sessionRouter from './routes/session.js';
import discoverRouter from './routes/discover.js';
import meeshoRouter from './routes/meesho.js';
import imagesRouter from './routes/images.js';
import profilesRouter from './routes/profiles.js';
import { setAiRecovery } from '../browser/form.js';
import { recoverClick } from '../ai/recover.js';
import { listSkus, listPaths, savePath } from './store.js';
import { seedPath } from './seed.js';
import { keepAwake, releaseAll } from '../host/awake.js';
import { watchForSleep } from '../host/sleep.js';
import { DEFAULT_PROFILE_ID } from './profiles.js';

const app = express();
const server = createServer(app);

// Give the browser layer its AI fallback. Only fires after the deterministic path
// has failed, and only when a Gemini key is configured — the executor works
// without it, just with fewer second chances.
setAiRecovery(recoverClick, (text) => broadcast({ type: 'info', text }));

// Attached to the same HTTP server so Vite's proxy forwards /ws without extra config.
const wss = new WebSocketServer({ server, path: '/ws' });

export function broadcast(message) {
  track(message);
  remember(message);
  const payload = JSON.stringify(message);
  wss.clients.forEach((client) => {
    if (client.readyState === 1) client.send(payload);
  });
  keepLog(message);
}

/**
 * The last few hundred log lines, for a page that was not here when they went out.
 *
 * The Activity panel only ever held what arrived while that tab was open, so a
 * refresh — or a second tab, or a laptop opened in the morning — came up to
 * "Nothing yet." over a run that had been talking all night. The lines were on disk
 * the whole time and in nobody's screen.
 *
 * Kept in memory rather than read back from the day's file: the file is a day long
 * and what a page needs is the last screenful, and a run that a restart interrupted
 * is not going anyway.
 */
const RECENT_CAP = 400;
const recent = [];

function remember(message) {
  // Events are state, and state is handed over whole on connect by run-state. Only
  // the lines are a history — replaying events would re-fire the page's handlers.
  if (!message || message.type === 'event') return;
  recent.push({ ...message, at: new Date().toISOString() });
  if (recent.length > RECENT_CAP) recent.splice(0, recent.length - RECENT_CAP);
}

/**
 * How far the run that is going has got.
 *
 * Kept here, off the event stream, because the stream only tells you what happened
 * while you were listening. A page loaded in the middle of a run has heard none of
 * it: it came up with no run in progress, offered a Create draft button that the
 * server would refuse, and showed no progress and no Stop — for an hour, on a run
 * that was listing the whole time. Refreshing is the most ordinary thing anyone does.
 *
 * Reduced from the same events the page reduces, so there is one definition of what
 * the numbers mean, and both the Flipkart loop and the Meesho one feed it without
 * either knowing it exists.
 */
let runLabel = '';
let progress = { total: 0, completed: 0, ok: 0, failed: 0 };
/**
 * How far each storefront has got, when more than one is listing at once.
 *
 * Flipkart and Meesho are driven in separate browsers, so a run lists on both at
 * the same time rather than one after the other. Their batches then interleave:
 * one `batch-start` and one set of counters could only ever describe whichever
 * storefront spoke last, and the bar jumped between the two.
 *
 * Keyed by storefront, so each has its own row. `progress` above stays as the sum
 * of them — one run, one overall figure — which is what the panels that were
 * written before any of this still read.
 */
const lanes = new Map();

const rollUp = () => {
  progress = { total: 0, completed: 0, ok: 0, failed: 0 };
  for (const lane of lanes.values()) {
    progress.total += lane.total;
    progress.completed += lane.completed;
    progress.ok += lane.ok;
    progress.failed += lane.failed;
  }
};

/** Which storefront an event belongs to. Older events carry none; they are the run. */
const laneOf = (message) => message.storefront || 'run';
/**
 * The last run's result, per storefront, kept after it ends.
 *
 * The progress a run reports is per storefront — each one broadcasts its own
 * batch-start and counts from one again — so when the run is over the live numbers
 * describe whichever storefront went last. Held here so the finished report outlives
 * the run, and so a page that loads afterwards still sees it rather than an empty
 * panel where thirty listings should be.
 */
let lastRun = null;
/**
 * Every run since the browser was last idle — a queue's whole night, not its last hour.
 *
 * `lastRun` answers "what did that run do", which was the right question while a run
 * was something you pressed a button for and watched. Queue five paths and go to bed
 * and the question changes: what happened to all five, on every storefront each of
 * them was listed on. The last run's report answers a fifth of it, and the four paths
 * before it have scrolled out of the log.
 *
 * A chain stays open while runs follow one another out of the queue and is closed
 * when the queue drains — queue.js says so, because it is the only thing that knows
 * nothing more is coming. The finished chain is kept while the next one builds up, so
 * a page opened during tomorrow's first run still shows last night's.
 */
let batch = [];
let lastBatch = [];
let batchOpen = false;
/** Whose run it is, remembered from run-started: the finishing event does not say. */
let runProfile = '';

function track(message) {
  if (message?.type !== 'event') return;
  switch (message.event) {
    case 'run-started':
      runLabel = message.pathName || '';
      runProfile = message.profileName || '';
      // A new chain clears the board. The one before it is kept rather than dropped:
      // the first run of a new batch is exactly when someone is most likely to look
      // at what the last one did.
      if (!batchOpen) {
        if (batch.length) lastBatch = batch;
        batch = [];
        batchOpen = true;
      }
      lanes.clear();
      progress = { total: 0, completed: 0, ok: 0, failed: 0 };
      break;
    // Broadcast by the queue when the browser falls idle: nothing more is coming, so
    // the next run that starts belongs to a new chain.
    case 'queue-drained':
      batchOpen = false;
      break;
    case 'batch-start':
      lanes.set(laneOf(message), {
        storefront: laneOf(message),
        total: message.total || 0,
        completed: 0,
        ok: 0,
        failed: 0,
      });
      rollUp();
      break;
    case 'item-done': {
      const lane = lanes.get(laneOf(message));
      // A storefront that reports an item without having announced its batch: count
      // it anyway rather than drop it, and let the total catch up when it does.
      if (!lane) {
        lanes.set(laneOf(message), {
          storefront: laneOf(message),
          total: 0,
          completed: 1,
          ok: message.ok ? 1 : 0,
          failed: message.ok ? 0 : 1,
        });
      } else {
        lane.completed += 1;
        lane.ok += message.ok ? 1 : 0;
        lane.failed += message.ok ? 0 : 1;
      }
      rollUp();
      break;
    }
    case 'run-finished':
      lastRun = {
        at: new Date().toISOString(),
        pathName: message.pathName || runLabel,
        profileName: runProfile,
        report: Array.isArray(message.report) ? message.report : [],
        // Set when the run never began — refused for missing details, or thrown out
        // of before the first listing. It belongs in the batch all the same: "that
        // path did not run, and here is why" is half of what the morning report is
        // for, and a path silently missing from it reads as one that went fine.
        error: message.error || '',
      };
      batch = [...batch, lastRun];
      // Stamped onto the event on its way out. The page hears events and nothing
      // else, and asking it to keep its own tally of which runs belong together
      // would mean two copies of the rule — one of them wrong after a reload.
      message.batch = batch;
      runLabel = '';
      runProfile = '';
      lanes.clear();
      progress = { total: 0, completed: 0, ok: 0, failed: 0 };
      break;
    default:
  }
}

/** Whether a run is going, which path it is, and how far in — for a page just loaded. */
export const runStatus = () => ({
  running: Boolean(activeRun),
  pathName: runLabel,
  ...progress,
  lastRun,
  // The chain in progress until it has something in it, then the one before it: a
  // page loaded during the first run of the night should still show last night's.
  batch: batch.length ? batch : lastBatch,
  // One row per storefront that is listing, in the order they started.
  lanes: [...lanes.values()],
});

/**
 * Every message the UI sees, also written to data/runs/log-<date>.txt.
 *
 * The live log existed only in the browser tab, so a run that failed "for different
 * reasons" left nothing to read afterwards — the reasons were gone with the tab.
 * Appended without awaiting: a slow disk must never hold up a run.
 */
function keepLog(message) {
  const text = message.text || (message.event ? `[${message.event}]${message.error ? ` ${message.error}` : ''}` : '');
  if (!text) return;
  const now = new Date();
  const day = now.toISOString().slice(0, 10);
  // Which storefront said it, when two were listing at once — without this the
  // morning's log has two batches' lines in one column, each saying "listing 7/30",
  // and no way to tell which run a failure belongs to. Set only on a parallel run.
  const whose = message.tag ? `[${message.tag}] ` : '';
  const line = `${now.toISOString().slice(11, 19)} ${message.type || ''} ${whose}${text}\n`;
  fs.mkdir('data/runs', { recursive: true })
    .then(() => fs.appendFile(`data/runs/log-${day}.txt`, line, 'utf8'))
    .catch(() => {});
}

wss.on('connection', (ws) => {
  // To this socket alone: the other tabs have been connected all along and do not
  // need telling, and the state is what the new one is missing, not what happened.
  // What it missed, then where things stand. In that order, so the state is the
  // last word: a page that opens mid-run reads the night so far and then the bar.
  if (recent.length) ws.send(JSON.stringify({ type: 'history', lines: recent }));
  ws.send(JSON.stringify({ type: 'info', text: 'Connected to ListOnce.' }));
  ws.send(JSON.stringify({ type: 'event', event: 'run-state', ...runStatus() }));
});

// Only one Playwright run at a time — two runs would fight over the same browser
// profile and the same half-built form.
let activeRun = null;

// Held for exactly as long as a run is. Clicking through a form with Playwright is
// not activity as far as Windows is concerned — no mouse, no keyboard — so the
// machine slept under two overnight batches and took three hours off one night and
// six the next. Asking it to stay up costs nothing and is undone the moment the run
// ends; see src/host/awake.js for what it cannot promise.
let releaseAwake = null;

export const getActiveRun = () => activeRun;
export const setActiveRun = (v) => {
  activeRun = v;
  stopRequested = false; // a fresh run never inherits the last one's stop
  releaseAwake?.();
  releaseAwake = keepAwake((text) => broadcast({ type: 'info', text }));
};
export const clearActiveRun = () => {
  activeRun = null;
  stopRequested = false;
  releaseAwake?.();
  releaseAwake = null;
};

/**
 * Stopping a run.
 *
 * Closing the browser was the only way out, which loses the session and leaves
 * whatever was half-typed on screen. A run now checks this at each step boundary,
 * so a mistake — the wrong image picked for a path, most obviously — costs one
 * partly-built draft rather than a whole batch.
 */
let stopRequested = false;
export const requestStop = () => {
  stopRequested = true;
};
export const isStopRequested = () => stopRequested;

/** Throw out of a run loop at the next checkpoint. */
export class RunStopped extends Error {
  constructor() {
    super('Run stopped.');
    this.name = 'RunStopped';
  }
}
export function throwIfStopped() {
  if (stopRequested) throw new RunStopped();
}

app.use(cors());
app.use(express.json({ limit: '4mb' }));

app.use('/api/paths', pathsRouter);
app.use('/api/run', runRouter);
app.use('/api/uploads', uploadsRouter);
app.use('/api/debug', debugRouter);
app.use('/api/session', sessionRouter);
app.use('/api/discover', discoverRouter);
app.use('/api/meesho', meeshoRouter);
app.use('/api/images', imagesRouter);
app.use('/api/profiles', profilesRouter);
app.get('/api/skus', async (_req, res) => res.json(await listSkus()));
app.get('/api/health', (_req, res) => {
  const key = process.env.GEMINI_API_KEY;
  res.json({
    ok: true,
    activeRun,
    gemini: Boolean(key) && key !== 'your_gemini_api_key_here',
  });
});

/**
 * Never bind PORT directly. Dev tooling that launches the app injects PORT set to
 * the *web* port, and binding that put the API on top of Vite with requests going to
 * whichever socket won.
 *
 * But ignoring PORT entirely was also wrong: it pinned the API to 3002 while the web
 * port was free to move, so a second copy of the app could not start. So derive it —
 * PORT + 1 when a host assigned one, 3002 otherwise. vite.config.js derives the
 * proxy target the same way; keep the two in step.
 */
const PORT =
  Number(process.env.API_PORT) ||
  (process.env.PORT ? Number(process.env.PORT) + 1 : 3002);

// On first boot, seed the Table Cover path from the listing that was built by hand
// so there is something runnable immediately.
async function bootstrap() {
  await fs.mkdir('data', { recursive: true });
  const existing = await listPaths();
  if (!existing.length) {
    await savePath(seedPath.id, { ...seedPath, profile: DEFAULT_PROFILE_ID });
    console.log('   Seeded the "PVC Table Cover" path from the verified manual listing.');
  }
}

// Silent failure here is how a stale server from a previous run ends up serving
// stale code — say so loudly instead. This has to be attached to `wss` as well as
// `server`: ws mirrors every http-server error onto the WebSocketServer, and an
// unhandled 'error' there throws before this handler would otherwise run.
function onListenError(err) {
  if (err.code === 'EADDRINUSE') {
    console.error(
      `\n❌  Port ${PORT} is already in use — most likely an older ListOnce ` +
        `server is still running. Stop it, then start again:\n` +
        `      npx kill-port ${PORT}\n`,
    );
    process.exit(1);
  }
  throw err;
}

server.on('error', onListenError);
wss.on('error', onListenError);

// From boot, not from the first run: a run needs to know whether the machine was
// away, and the only way to know that is to have been watching the clock already.
watchForSleep();
process.on('exit', () => releaseAll());
for (const signal of ['SIGINT', 'SIGTERM']) {
  // Exiting explicitly: attaching a listener to SIGINT replaces Node's own, and a
  // server that no longer answers Ctrl+C would be a poor trade for a wake lock.
  process.on(signal, () => {
    releaseAll();
    process.exit(0);
  });
}

bootstrap()
  .catch((err) => console.error('Bootstrap failed:', err.message))
  .finally(() => {
    server.listen(PORT, () => {
      console.log(`\n✅  ListOnce API on http://localhost:${PORT}`);
      console.log(`   Open the UI at http://localhost:5174\n`);
    });
  });
