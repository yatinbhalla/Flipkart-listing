#!/usr/bin/env node
/**
 * Can both browsers be open at the same time?
 *
 * A run now lists on Flipkart and Meesho side by side, which means two persistent
 * Chromium contexts at once — two profile directories, two windows, on one
 * machine. Everything else about the change is checked against fixtures; this is
 * the part only the real thing can answer, so it opens both the way a run does and
 * then closes them.
 *
 * It lists nothing, fills nothing and submits nothing: it opens the sessions,
 * reports what each one landed on, and shuts them.
 *
 *   node tools/check-two-browsers.mjs
 */
import 'dotenv/config';
import { getSession, closeSession } from '../src/browser/session.js';
import { getMeeshoSession, closeMeeshoSession } from '../src/browser/meesho/session.js';
import { LANE_STAGGER_MS } from '../src/server/constants.js';

const at = Date.now();
const since = () => `${((Date.now() - at) / 1000).toFixed(1)}s`;
const say = (who) => (text) => console.log(`  [${who}] ${since()} ${text}`);

console.log('\nOpening both browsers at once — nothing is listed.\n');

// The same stagger a run uses, so this measures what a run actually does.
const after = (ms, work) => new Promise((r) => setTimeout(r, ms)).then(work);
const both = await Promise.allSettled([
  getSession(say('flipkart')).then((s) => ({ who: 'Flipkart', page: s.page })),
  after(LANE_STAGGER_MS, () =>
    getMeeshoSession(say('meesho')).then((s) => ({ who: 'Meesho', page: s.page })),
  ),
]);

console.log('');
let bad = 0;
for (const outcome of both) {
  if (outcome.status === 'rejected') {
    bad += 1;
    console.log(`  ✗ one of them did not open: ${outcome.reason?.message || outcome.reason}`);
    continue;
  }
  const { who, page } = outcome.value;
  const url = page.url();
  const title = await page.title().catch(() => '');
  console.log(`  ✓ ${who} is open at ${url}`);
  if (title) console.log(`      ${title}`);
}

console.log('\nClosing both.');
await Promise.allSettled([closeSession(), closeMeeshoSession()]);
console.log(bad ? `\n${bad} browser(s) failed to open.\n` : '\nBoth browsers opened together.\n');
process.exit(bad ? 1 : 0);
