#!/usr/bin/env node
/**
 * The real app, with the browser taken out.
 *
 * Boots src/server/index.js exactly as `npm run server` does — the real Express
 * routes, the real queue, the real WebSocket — but with the Seller Hub browser,
 * the Meesho batch, the path store and the profiles swapped for the fixtures next
 * door. So a run started against it is a real run through the real stack that
 * opens nothing, lists nothing, and takes no SKU from the seller's ledger.
 *
 * It is what proves the thing a harness cannot: that the app still serves a run
 * end to end, with the page watching.
 *
 *   PORT=5181 node tools/parallel-fixture/server.mjs     # API on PORT + 1
 *   curl -X POST localhost:5182/api/run -d @run.json -H 'content-type: application/json'
 *
 * Run it from a scratch directory: the server writes its data/ beneath the working
 * directory, and this is not data worth keeping.
 */
import { register } from 'node:module';
import { pathToFileURL } from 'node:url';
import path from 'node:path';

const root = process.env.PARALLEL_ROOT || process.cwd();
const at = (rel) => pathToFileURL(path.resolve(root, rel)).href;

process.env.PARALLEL_REAL_SERVER = '1';
register(at('tools/parallel-fixture/loader.mjs'), pathToFileURL(`${root}/`));
await import(at('src/server/index.js'));
