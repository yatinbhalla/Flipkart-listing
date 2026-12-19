/**
 * Swap the browser and the data layer out from under the real run route.
 *
 * check-parallel.mjs needs the genuine src/server/routes/run.js — its lane split,
 * its event stream, its error handling — without a browser, a Meesho account or a
 * SKU taken from the real ledger. A Node loader is the only way to do that without
 * threading injection points through code that does not otherwise need them.
 *
 * Every module listed here is replaced wherever it is imported from; everything
 * else (the queue, the price jitter, the partner table, the outage helpers) is the
 * real thing.
 */

// Its own directory, not the working one: the fixture server runs from a scratch
// folder so that the data it writes is not the seller's.
const HERE = new URL('./', import.meta.url).href;

// server.mjs keeps the real server — the real Express app, the real socket — and
// swaps only what would open a browser or touch the seller's own data.
const SWAP = {
  ...(process.env.PARALLEL_REAL_SERVER ? {} : { '/src/server/index.js': 'index.js' }),
  '/src/server/store.js': 'store.js',
  '/src/server/profiles.js': 'profiles.js',
  '/src/browser/session.js': 'session.js',
  '/src/browser/listing.js': 'listing.js',
  '/src/server/routes/meesho.js': 'meesho.js',
};

export async function resolve(specifier, context, next) {
  // `...?real` is how a fixture reaches the module it stands in for, so it can
  // re-export everything it does not need to change. The query makes it a
  // different module URL, so there is no loop.
  if (specifier.endsWith('?real')) return next(specifier, context);
  const resolved = await next(specifier, context);
  const url = resolved.url.replace(/\\/g, '/');
  for (const [suffix, stub] of Object.entries(SWAP)) {
    if (url.endsWith(suffix)) {
      return { ...resolved, url: new URL(stub, HERE).href, shortCircuit: true };
    }
  }
  return resolved;
}
