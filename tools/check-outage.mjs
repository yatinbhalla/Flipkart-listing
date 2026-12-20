/**
 * Does a run survive the house?
 *
 * Two overnight batches were cut short by things that had nothing to do with
 * listing: the machine slept (174 minutes one night, 364 the next) and the Wi-Fi
 * went down with the electricity. This drives the real modules that are supposed to
 * cope with that — no browser automation, no network, no listings.
 *
 *   node tools/check-outage.mjs
 */
import { execFileSync, spawn } from 'child_process';
import { chromium } from 'playwright';
import {
  looksOffline,
  formLostItsData,
  interruptionReason,
  pageCrashed,
  pageIsBlank,
  waitForNetwork,
} from '../src/host/outage.js';
import { heapInUse, restingTab, tabAnswers, workingTab } from '../src/browser/tab.js';
import { watchForSleep, sleepMark, sleptSince, describeSleep } from '../src/host/sleep.js';
import { keepAwake, releaseAll } from '../src/host/awake.js';

let pass = true;
const check = (label, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) pass = false;
  console.log(
    `${ok ? 'ok  ' : 'FAIL'}  ${label}` +
      (ok ? '' : `\n        got  ${JSON.stringify(got)}\n        want ${JSON.stringify(want)}`),
  );
};

// ── telling the connection apart from the page ───────────────────────────────
// The left column is real: every string here was copied from a log or is the shape
// Chromium and undici actually produce.
const OFFLINE = [
  'page.goto: net::ERR_INTERNET_DISCONNECTED at https://seller.flipkart.com/index.html',
  'net::ERR_NAME_NOT_RESOLVED at https://supplier.meesho.com/panel/',
  'net::ERR_CONNECTION_RESET',
  'net::ERR_NETWORK_CHANGED at https://seller.flipkart.com/',
  'fetch failed',
  'getaddrinfo ENOTFOUND generativelanguage.googleapis.com',
  'connect ETIMEDOUT 104.18.2.1:443',
  'socket hang up',
  'Timeout 30000ms exceeded.\n=> navigating to "https://seller.flipkart.com", waiting until "load"',
  'GoogleGenerativeAI Error: The operation was aborted',
];
const NOT_OFFLINE = [
  'Option "Light Blue" not found for "Color". Available: Red / Blue / Light Blue',
  'Not ready for QC — Price, Stock and Shipping has 2 problems',
  'Reused image slot 3 is empty but a later slot is filled',
  'A Chromium window using the saved Flipkart profile is already open.',
  'Switched to SHOPSY but the vertical list never populated after 3 re-toggles.',
];
check(
  'every connection failure is recognised',
  OFFLINE.filter((m) => !looksOffline(new Error(m))),
  [],
);
check(
  'no listing failure is mistaken for one',
  NOT_OFFLINE.filter((m) => looksOffline(new Error(m))),
  [],
);

// ── the page that came back empty ────────────────────────────────────────────
// The real line, from log-2026-12-02.txt at 06:09:39, after a six-hour freeze.
const BLANKED =
  'Option "Light Blue" not found for "Color". Available:  /  /  /  /  /  /  /  /  /  /  / ';
check('a dropdown with no labels left is a lost page', formLostItsData(new Error(BLANKED)), true);
check(
  'a dropdown that simply lacks the option is not',
  formLostItsData(new Error('Option "Light Blue" not found for "Color". Available: Red / Blue')),
  false,
);
check(
  'so is a form step that never rendered',
  formLostItsData(new Error('The product details form never rendered after Continue.')),
  true,
);

// ── which failures earn the listing another go ───────────────────────────────
check(
  'a sleeping machine does, and is quoted in hours',
  interruptionReason(new Error('anything'), 364 * 60_000),
  'the machine was asleep for 6 h 4 min',
);
check(
  'a dead connection does',
  interruptionReason(new Error('net::ERR_INTERNET_DISCONNECTED'), 0),
  'the connection went down',
);
check('an emptied form does', interruptionReason(new Error(BLANKED), 0), 'the form came back empty');
check(
  'a listing Flipkart refused does NOT',
  interruptionReason(new Error('Not ready for QC — Color is missing'), 0),
  null,
);
check('and nor does a brand gate', interruptionReason(new Error('brand gate'), 0), null);

// ── waiting for the line to come back ────────────────────────────────────────
{
  let probes = 0;
  const back = await waitForNetwork({
    probe: async () => ++probes >= 3,
    waitMs: 20,
    log: () => {},
  });
  check('it waits, re-checks, and carries on the moment the line is back', [back, probes], [true, 3]);
}
{
  const said = [];
  const gaveUp = await waitForNetwork({
    probe: async () => false,
    waitMs: 20,
    budgetMs: 200,
    log: (m) => said.push(m),
  });
  check('an outage that outlasts the budget fails honestly', gaveUp, false);
  check(
    '…having said both things out loud',
    [/No connection/.test(said[0] || ''), /giving up/.test(said.at(-1) || '')],
    [true, true],
  );
}
{
  // A stop during an outage must end the run, not wait out the two-hour budget.
  class Stopped extends Error {}
  let ticks = 0;
  const started = Date.now();
  let caught = null;
  await waitForNetwork({
    probe: async () => false,
    waitMs: 60_000,
    log: () => {},
    stop: () => {
      if (++ticks > 2) throw new Stopped();
    },
  }).catch((err) => {
    caught = err;
  });
  check('a stop gets out of the wait', caught instanceof Stopped, true);
  check('…in seconds, not at the end of the budget', Date.now() - started < 10_000, true);
}

// ── a blank page ─────────────────────────────────────────────────────────────
{
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage();
    await page.goto('about:blank');
    check('about:blank counts as blank', await pageIsBlank(page), true);
    // goto, not setContent: setContent leaves the URL at about:blank, so the check
    // would answer on the URL alone and never read the body — and the interesting
    // half of it would be proving nothing.
    await page.goto('data:text/html,<body><p>Select The Vertical</p></body>');
    check('a nearly-empty page counts as blank', await pageIsBlank(page), true);
    await page.goto(
      `data:text/html,<body>${'<p>Listings management and plenty of text here.</p>'.repeat(5)}</body>`,
    );
    check('a page with content on it does not', await pageIsBlank(page), false);
  } finally {
    await browser.close();
  }
}

// ── a tab Chromium has killed ────────────────────────────────────
// What the seller keeps finding in the morning: "Aw, Snap! — Error code: Out of
// Memory" on listing one of fifty, the rest of the night spent against a tab that
// could not answer. chrome://crash kills a renderer exactly as running out of
// memory does, so this is the real thing rather than a story about it.
{
  const browser = await chromium.launch({ headless: true });
  try {
    const context = await browser.newContext();
    const page = await context.newPage();
    await page.goto('data:text/html,<body><p>The listing form, pretending.</p></body>');
    check('a healthy tab answers', await tabAnswers(page), true);

    const before = context.pages().length;
    await page.goto('chrome://crash').catch(() => {}); // the renderer dies mid-navigation
    check('a crashed tab does not answer', await tabAnswers(page), false);

    // What the old code did with that: probe, fail, throw the browser away.
    let whyItBroke = null;
    await page.click('p').catch((err) => {
      whyItBroke = err;
    });
    check('and what it throws reads as a crash', pageCrashed(whyItBroke), true);
    check('which the batch loop hears as an interruption', interruptionReason(whyItBroke), 'the browser tab crashed');
    check('not as the connection', looksOffline(whyItBroke), false);

    // The fix: a new tab in the same browser. No relaunch, no login, no profile lock.
    const revived = await workingTab(context);
    check('a working tab comes back', Boolean(revived), true);
    check('it answers', await tabAnswers(revived), true);
    check('it is not the dead one', revived !== page, true);
    check('the browser was never closed', browser.isConnected(), true);
    check('and the dead tab was cleared away', context.pages().length <= before, true);

    await revived.goto('data:text/html,<body><p>Fresh.</p></body>');
    check('the new tab works like any other', await pageIsBlank(revived), true);

    // The preventive half: a tab near its memory limit is replaced between listings.
    const used = await heapInUse(revived);
    check('the tab says how much memory it is using', typeof used === 'number' && used > 0 && used < 1, true);
    const kept = await restingTab(revived, context, () => {}, { limit: 0.99 });
    check('a tab with room in it is kept', kept === revived, true);
    const swapped = await restingTab(kept, context, () => {}, { limit: 0 });
    check('one that is nearly full is swapped', swapped !== kept, true);
    check('and the swap answers', await tabAnswers(swapped), true);
    check('with the full one closed behind it', kept.isClosed(), true);

    // The browser really gone is the one case that still wants a relaunch.
    await context.close();
    check('a closed browser gives no tab at all', await workingTab(context), null);
  } finally {
    await browser.close();
  }
}

// ── noticing that the machine was away ───────────────────────────────────────
check('nothing to report before anything happens', sleptSince(sleepMark()), 0);
watchForSleep();
{
  const mark = sleepMark();
  const realNow = Date.now;
  // A suspend, from the process's point of view: the wall clock jumped and no timer
  // fired while it did.
  Date.now = () => realNow() + 10 * 60_000;
  const seen = sleptSince(mark);
  Date.now = realNow;
  check('a ten-minute jump is seen even before the next tick', Math.round(seen / 60_000), 10);
  check('and reads as a sentence', describeSleep(seen), '10 min');
}
check('describes an hour-long absence', describeSleep(185 * 60_000), '3 h 5 min');

// ── holding the machine awake ────────────────────────────────────────────────
const holders = () => {
  if (process.platform !== 'win32') return -1;
  try {
    const out = execFileSync(
      'powershell.exe',
      [
        '-NoProfile',
        '-Command',
        // The second clause excludes this very query: its own command line
        // contains the name it is searching for, so without it every count comes
        // back one too high and reads as a leaked hold.
        "(Get-CimInstance Win32_Process -Filter \"Name='powershell.exe'\" | " +
          "Where-Object { $_.CommandLine -like '*SetThreadExecutionState*' " +
          "-and $_.CommandLine -notlike '*Get-CimInstance*' } | " +
          'Measure-Object).Count',
      ],
      { encoding: 'utf8', timeout: 30_000 },
    );
    return Number(String(out).trim());
  } catch {
    return -1;
  }
};

if (process.platform === 'win32') {
  const before = holders();
  const releaseA = keepAwake(() => {});
  const releaseB = keepAwake(() => {}); // a second storefront in the same run
  await new Promise((r) => setTimeout(r, 2500));
  check('a run holds the machine awake', holders(), before + 1);
  releaseA();
  await new Promise((r) => setTimeout(r, 1200));
  check('one storefront finishing does not release it', holders(), before + 1);
  releaseB();
  await new Promise((r) => setTimeout(r, 1500));
  check('the hold is gone when the run is', holders(), before);
  check('releasing twice is harmless', (releaseB(), holders()), before);
  releaseAll();

  // The one way this could do harm: a holder that outlives a hard-killed server
  // would leave the machine unable to sleep, with nothing on screen to say why.
  const victim = spawn(
    process.execPath,
    [
      '-e',
      "import('file:///" +
        process.cwd().replace(/\\/g, '/') +
        "/src/host/awake.js').then((m) => { m.keepAwake(); setInterval(() => {}, 1000); })",
    ],
    { stdio: 'ignore' },
  );
  await new Promise((r) => setTimeout(r, 3500));
  check('a holder appears for another process too', holders(), before + 1);
  victim.kill('SIGKILL'); // nothing of ours gets to run on the way out
  await new Promise((r) => setTimeout(r, 20_000)); // the holder checks every 15s
  check('and dies by itself once its owner is gone', holders(), before);
} else {
  console.log('--    keep-awake is Windows-only; skipped on ' + process.platform);
}

console.log(pass ? '\nall checks passed' : '\nFAILURES above');
process.exit(pass ? 0 : 1);
