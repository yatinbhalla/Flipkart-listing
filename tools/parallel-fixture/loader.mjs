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
import { pathToFileURL } from 'url';
import path from 'path';

const HERE = pathToFileURL(path.resolve('tools/parallel-fixture') + path.sep).href;

const SWAP = {
  '/src/server/index.js': 'index.js',
  '/src/server/store.js': 'store.js',
  '/src/server/profiles.js': 'profiles.js',
  '/src/browser/session.js': 'session.js',
  '/src/browser/listing.js': 'listing.js',
  '/src/server/routes/meesho.js': 'meesho.js',
};

export async function resolve(specifier, context, next) {
  const resolved = await next(specifier, context);
  const url = resolved.url.replace(/\\/g, '/');
  for (const [suffix, stub] of Object.entries(SWAP)) {
    if (url.endsWith(suffix)) {
      return { ...resolved, url: new URL(stub, HERE).href, shortCircuit: true };
    }
  }
  return resolved;
}
