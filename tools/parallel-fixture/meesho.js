/**
 * Stands in for src/server/routes/meesho.js: the same events, none of the listing.
 *
 * It broadcasts what the real batch broadcasts — batch-start, item-start,
 * item-done, each stamped with its storefront — so the check can watch the two
 * lanes interleave in one event stream.
 */
import express from 'express';
import { broadcast, throwIfStopped, RunStopped } from './index.js';

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
export const pace = { perListing: 60 };

export const meeshoBlocker = () => null;
export const meeshoVariantFronts = () => ({ fronts: {} });
export const runMeesho = async () => {};

export async function runMeeshoBatch({ fronts, log }) {
  const listed = [];
  const errors = [];
  broadcast({ storefront: 'meesho', type: 'event', event: 'batch-start', total: fronts.length });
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
    broadcast({ storefront: 'meesho', type: 'event', event: 'item-done', index: i, ok: true });
  }
  return { listed, errors };
}

export default express.Router();
