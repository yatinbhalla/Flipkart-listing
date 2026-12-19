/**
 * Stands in for src/server/routes/meesho.js: the same events, none of the listing.
 *
 * It broadcasts what the real batch broadcasts — batch-start, item-start,
 * item-done, each stamped with its storefront — so the check can watch the two
 * lanes interleave in one event stream.
 */
import express from 'express';
// The real module path on purpose, not './index.js': under the harness the loader
// swaps it for the stub next door, and under the fixture server (which keeps the
// real server) it stays real — so this talks to whichever one is actually running.
// Importing the stub directly meant every Meesho line vanished from the server's
// own log while the run looked fine.
import { broadcast, throwIfStopped, RunStopped } from '../../src/server/index.js';

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
// How long a fixture catalogue takes. Milliseconds by default, so a check is over
// in a blink; set MEESHO_FIXTURE_PACE to something human to watch a run on the page.
export const pace = { perListing: Number(process.env.MEESHO_FIXTURE_PACE ?? 60) };

export const meeshoBlocker = () => null;
export const meeshoVariantFronts = () => ({ fronts: {} });
export const runMeesho = async () => {};

export async function runMeeshoBatch({ fronts, log, path, runId = '' }) {
  const listed = [];
  const errors = [];
  // The path's name rides along, as it does in the real batch: with each browser on
  // its own path, a bar that does not say which one is a bar you cannot read.
  broadcast({
    storefront: 'meesho',
    type: 'event',
    event: 'batch-start',
    runId,
    pathName: path?.name || '',
    total: fronts.length,
  });
  for (let i = 0; i < fronts.length; i++) {
    // The real batch checks between catalogues, and a stop there is a decision
    // rather than a failure: it ends the batch with what it has.
    try {
      throwIfStopped();
    } catch (err) {
      if (err instanceof RunStopped) break;
      throw err;
    }
    broadcast({ storefront: 'meesho', type: 'event', event: 'item-start', index: i, total: fronts.length });
    log?.(`  meesho listing ${i + 1}/${fronts.length}`);
    await wait(pace.perListing);
    listed.push(`meesho ${i + 1}`);
    broadcast({ storefront: 'meesho', type: 'event', event: 'item-done', runId, index: i, ok: true });
  }
  return { listed, errors };
}

export default express.Router();
