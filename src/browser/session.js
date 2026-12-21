import { chromium } from 'playwright';
import path from 'path';
import fs from 'fs/promises';
import { looksOffline, pageIsBlank, waitForNetwork } from '../host/outage.js';
import { workingTab } from './tab.js';

// WHY a persistent profile dir: cookies, localStorage and IndexedDB all come back
// on the next launch, so you log into Seller Hub once by hand and every later run
// skips authentication entirely. Far simpler than serialising cookies, and it
// survives Flipkart's session-token rotation.
const PROFILE_DIR = path.resolve('data/.browser-profile');
const HUB_URL = 'https://seller.flipkart.com/index.html#dashboard/home-page';
/**
 * How long to wait for a human to sign in.
 *
 * Twelve hours, because of when it is needed. Flipkart's sign-in ends in an OTP to
 * the seller's phone, and no amount of retrying gets past that — so a session that
 * expires at 1am is not an error the app can fix, it is an error the app should
 * wait out. The seller's own words: "I'll just log in the morning and have it
 * running." Five minutes covered the case where somebody was sitting there; it
 * failed the case that actually happens.
 */
export const SIGNIN_WAIT_MS = Number(process.env.SIGNIN_WAIT_MS ?? 12 * 60 * 60 * 1000);

/** How often to say it is still waiting. Often enough to be alive, rarely enough to read. */
const REMIND_EVERY_MS = 15 * 60 * 1000;

// The signed-out marketing page is slow — 26 seconds from goto to rendered, in one
// measured run — and the old code gave it no time at all: it asked whether a login
// field was visible the instant the navigation returned, got "no", and told the
// seller to sign in by hand. That happened on every single run in the logs. Waiting
// is the whole fix.
const FORM_WAIT_MS = 45_000;

// Chromium allows only one instance per persistent profile dir, so cache the
// context and reuse it for back-to-back runs.
let _context = null;

/**
 * Open the login panel and hand back its username field.
 *
 * The panel is not a page of its own: seller.flipkart.com serves the marketing site
 * with the form already in the DOM, hidden, and the header's Login button reveals
 * it. Both fields are there from the start — `input[name="username"]` visible with
 * the panel, `input[name="password"]` behind a display:none wrapper until the first
 * step is accepted.
 */
async function openLoginPanel(page, log) {
  const username = page.locator('input[name="username"]').first();
  if (await username.isVisible().catch(() => false)) return username;

  // Exact text, not :has-text. The page carries "Login", "Start Selling",
  // "Register for new account" and nine other buttons, every one of them
  // type="submit" — so a substring match or a type selector is no guide at all.
  const loginBtn = page.locator('button:text-is("Login")').first();
  await loginBtn.waitFor({ state: 'visible', timeout: FORM_WAIT_MS });
  await loginBtn.click();
  await username.waitFor({ state: 'visible', timeout: 30_000 });
  log('Opened the Seller Hub login panel.');
  return username;
}

/**
 * Click the panel's own action button — the one under `fieldName`.
 *
 * Found by position rather than by what it says. Its label changes between the two
 * steps ("Next" while it is asking for the username), every button on the page is a
 * submit, and the header Login button answers to the same text search as the
 * panel's. What does not change is that the button sits directly beneath the field
 * it submits. Marked in the page and then clicked through Playwright, so it is a
 * real click with real waiting rather than a scripted one.
 */
async function submitStep(page, fieldName, log) {
  const label = await page
    .evaluate((name) => {
      const field = document.querySelector(`input[name="${name}"]`);
      if (!field || !field.offsetParent) return null;
      document
        .querySelectorAll('[data-listonce-submit]')
        .forEach((el) => el.removeAttribute('data-listonce-submit'));
      const box = field.getBoundingClientRect();
      const pick = [...document.querySelectorAll('button')]
        .filter((b) => b.offsetParent && !b.disabled)
        // Password reset and sign-up live in the same panel and are the two clicks
        // there is no coming back from.
        .filter((b) => !/forgot|register|sign ?up|otp/i.test(b.innerText || ''))
        .map((b) => [b, b.getBoundingClientRect()])
        .filter(
          ([, r]) =>
            r.top >= box.bottom - 8 && r.top - box.bottom < 240 && Math.abs(r.left - box.left) < 140,
        )
        .sort((a, b) => a[1].top - b[1].top)[0];
      if (!pick) return null;
      pick[0].setAttribute('data-listonce-submit', '1');
      return (pick[0].innerText || 'submit').trim() || 'submit';
    }, fieldName)
    .catch(() => null);

  if (!label) return false;
  await page.locator('button[data-listonce-submit="1"]').first().click({ timeout: 15_000 });
  log(`Submitted the login form (${label}).`);
  return true;
}

/**
 * Fill the Seller Hub login form from the environment and submit.
 *
 * Credentials are read from process.env at call time and are never logged, echoed,
 * or persisted anywhere but the browser profile. Flipkart may follow the password
 * step with an OTP to the registered phone, which cannot be automated — so this is
 * best-effort, and the caller falls back to waiting for the seller to finish by
 * hand. What it no longer does is hand over after one second without having tried.
 */
async function attemptLogin(page, log) {
  const email = process.env.FLIPKART_EMAIL;
  const password = process.env.FLIPKART_PASSWORD;
  if (!email || !password) return false;

  let username;
  try {
    username = await openLoginPanel(page, log);
  } catch {
    log('The login form never appeared — finish signing in manually.');
    return false;
  }

  // By name. The old selector took "the first visible text input on the page",
  // which on this page is the Send Query contact form's Full Name box whenever the
  // panel happens to be shut — so a run could type the seller's email into a
  // marketing enquiry and report that it could not log in.
  await username.fill(email);
  log('Entered the registered email/phone.');

  if (!(await submitStep(page, 'username', log))) {
    log('The login panel offered no button to submit — finish signing in manually.');
    return false;
  }

  const passField = page.locator('input[name="password"]').first();
  const asksForPassword = await passField
    .waitFor({ state: 'visible', timeout: 25_000 })
    .then(() => true)
    .catch(() => false);

  if (!asksForPassword) {
    log('No password step — Flipkart is asking for an OTP. Please complete it in the window.');
    return false;
  }

  await passField.fill(password);
  if (!(await submitStep(page, 'password', log))) {
    log('Could not submit the password step — finish signing in manually.');
    return false;
  }

  // Up to a minute and a half, polled. A flat three-second wait was the other half
  // of the old bug: Seller Hub's post-login redirect and SPA boot together take
  // longer than that on this connection, so a login that worked looked like one
  // that had not.
  const until = Date.now() + 90_000;
  while (Date.now() < until) {
    if (await looksSignedIn(page)) return true;
    await page.waitForTimeout(3000);
  }
  return false;
}

/**
 * Is this browser signed into Seller Hub?
 *
 * WHY it is not a text match: the logged-OUT marketing page is titled "Become an
 * Online Seller in India | Flipkart Seller Hub", so checking for the words "Seller
 * Hub" reports true when signed out. That false positive let a whole run proceed
 * unauthenticated against a blank page and fail four steps later with a confusing
 * selector timeout.
 *
 * The reliable signal is the redirect: an unauthenticated request for a dashboard
 * route bounces to `/?referral_url=...`. So we ask for a dashboard route and check
 * we were allowed to stay on it, then confirm the authenticated left-nav rendered.
 */
async function isLoggedIn(page, log = () => {}, stop) {
  // Three goes, because the answer is worthless if the page did not load. Told
  // "not signed in" by a dead connection, the caller goes on to demand a manual
  // login — and that is a night's run lost to a two-minute outage.
  for (let attempt = 1; attempt <= 3; attempt++) {
    let failure = null;
    await page.goto(HUB_URL, { waitUntil: 'domcontentloaded' }).catch((err) => {
      failure = err;
    });
    await page.waitForTimeout(4000);

    if (!failure && !(await pageIsBlank(page))) return looksSignedIn(page);

    if (attempt === 3) {
      log('Seller Hub would not load. Treating the browser as signed out.');
      return false;
    }
    if (failure && !looksOffline(failure)) {
      log(`Seller Hub would not load (${failure.message.split('\n')[0]}) — trying again.`);
      continue;
    }
    log('Seller Hub came up blank — the connection looks down.');
    await waitForNetwork({ log, stop });
  }
  return false;
}

/**
 * Passive version — inspects whatever is on screen without navigating.
 *
 * The polling loop must not re-navigate: reloading every couple of seconds while
 * the seller is typing credentials or an OTP would wipe the form out from under
 * them.
 */
async function looksSignedIn(page) {
  const url = page.url();
  if (/referral_url|\/login|\/signin|\/auth/i.test(url)) return false;
  if (!/index\.html#dashboard/i.test(url)) return false;

  // Must POSITIVELY see the authenticated shell. Earlier versions only ruled out
  // the logged-out URL, which passed mid-redirect and let three whole runs drive a
  // signed-out browser against a blank page.
  return page
    .evaluate(() => {
      const body = (document.body?.innerText || '').trim();
      if (!body) return false; // blank SPA shell — not signed in, just not rendered
      // The public marketing page is the tell-tale of being signed out.
      if (/Become an Online Seller|Start Selling/i.test(document.title + ' ' + body)) return false;
      if ([...document.querySelectorAll('button')].some((b) => /^\s*Login\s*$/i.test(b.innerText || ''))) {
        return false;
      }
      // Dashboard-only navigation.
      return Boolean(document.querySelector('a[href*="#dashboard/listings-management"]'));
    })
    .catch(() => false);
}

/**
 * Launch headed Chromium and make sure we are signed into Seller Hub.
 *
 * Login is attempted from .env first and left to the seller only when Flipkart asks
 * for something that cannot be automated — an OTP or a captcha. After either, the
 * profile keeps the session alive.
 */
export async function getSession(log = console.log, { stop } = {}) {
  if (_context) {
    // A tab that will not answer used to send this straight to a relaunch, which is
    // the wrong cure for the commonest cause: a renderer that ran out of memory
    // takes the tab with it and leaves the browser, the window and the signed-in
    // profile standing. Relaunching then failed on the profile directory the live
    // browser still had locked, and the run ended at two in the morning on an error
    // telling the seller to close a window. A new tab in the same window is signed
    // in already.
    const page = await workingTab(_context, log);
    if (page) {
      await page.bringToFront().catch(() => {});
      log('✓ Reusing the open browser session — login skipped.');
      return { context: _context, page };
    }
    // Really gone. Close it properly so the profile lock goes with it.
    await _context.close().catch(() => {});
    _context = null;
  }

  await fs.mkdir(PROFILE_DIR, { recursive: true });
  log('Launching Chromium…');

  let context;
  try {
    context = await chromium.launchPersistentContext(PROFILE_DIR, {
      headless: false,
      viewport: null,
      args: ['--start-maximized', '--disable-blink-features=AutomationControlled'],
    });
  } catch (err) {
    if (/in use|profile|locked|SingletonLock/i.test(String(err.message))) {
      throw new Error(
        'A Chromium window using the saved Flipkart profile is already open. ' +
          'Close it, then run again.',
      );
    }
    throw err;
  }

  _context = context;
  context.on('close', () => { if (_context === context) _context = null; });

  const page = context.pages()[0] || (await context.newPage());
  log('Opening Flipkart Seller Hub…');

  if (await isLoggedIn(page, log, stop)) {
    log('✓ Already signed in (session restored).');
    return { context, page };
  }

  if (process.env.FLIPKART_EMAIL && process.env.FLIPKART_PASSWORD) {
    log('Not signed in — trying the credentials from .env…');
    if (await attemptLogin(page, log)) {
      log('✓ Signed in automatically. The session is saved for future runs.');
      return { context, page };
    }
  } else {
    log('No FLIPKART_EMAIL / FLIPKART_PASSWORD in .env — nothing to sign in with.');
  }

  if (await waitForSignIn(page, log, { stop })) {
    // Land on a known route before handing the page to the executor.
    await page.goto(HUB_URL, { waitUntil: 'domcontentloaded' }).catch(() => {});
    await page.waitForTimeout(3000);
    return { context, page };
  }
  throw new Error(
    'Timed out waiting for Flipkart login. Sign in once in the Chromium window, then run again — ' +
      'the session is saved after that.',
  );
}

/**
 * Hold until somebody signs in.
 *
 * Passive throughout: it watches the page the seller is typing into and never
 * navigates, because reloading mid-OTP throws the step away. Stop-aware, so the
 * seller who would rather abandon the night can.
 */
export async function waitForSignIn(page, log = () => {}, { stop, budgetMs = SIGNIN_WAIT_MS } = {}) {
  const hours = Math.round(budgetMs / 3_600_000);
  log('⚠ NOT SIGNED IN — log into Seller Hub in the Chromium window.');
  log(
    `   The run is holding here and will carry on by itself the moment you are in — ` +
      `for up to ${hours >= 1 ? `${hours} h` : `${Math.round(budgetMs / 60_000)} min`}. ` +
      'Nothing is skipped while it waits.',
  );

  const start = Date.now();
  let reminded = Date.now();
  while (Date.now() - start < budgetMs) {
    stop?.();
    await page.waitForTimeout(2500);
    if (await looksSignedIn(page)) {
      const mins = Math.round((Date.now() - start) / 60_000);
      log(`✓ Signed in${mins ? ` after ${mins} min` : ''} — carrying on where it left off.`);
      return true;
    }
    if (Date.now() - reminded >= REMIND_EVERY_MS) {
      reminded = Date.now();
      log(`   still waiting for the sign-in (${Math.round((Date.now() - start) / 60_000)} min)…`);
    }
  }
  return false;
}

/**
 * Is the browser still signed in? Navigates to find out, so it is the answer
 * rather than a guess — for use after a listing has already failed, where there is
 * no half-built form left to protect.
 */
export const confirmSignedIn = (page, log = () => {}, stop) => isLoggedIn(page, log, stop);

/**
 * The login steps on their own, for the fixture that stands in for the real page.
 *
 * Not the module's API — nothing else should reach in here. It exists because the
 * only honest way to check this code is to drive it against a copy of Seller Hub's
 * actual sign-in markup (tools/seller-hub-fixture), and signing the seller out to test
 * the real one is not a reasonable price.
 */
export const _loginInternals = { openLoginPanel, submitStep, attemptLogin, looksSignedIn };

export async function closeSession() {
  await _context?.close().catch(() => {});
  _context = null;
}
