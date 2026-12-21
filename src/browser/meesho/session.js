import { chromium } from 'playwright';
import path from 'path';
import fs from 'fs/promises';
import { pageIsBlank, waitForNetwork } from '../../host/outage.js';
import { workingTab } from '../tab.js';

/**
 * The Meesho supplier panel, signed in and ready.
 *
 * Its own profile directory, separate from the Flipkart one: Chromium allows a
 * single instance per persistent profile, so sharing would mean the two
 * storefronts could never be driven at the same time — and the cookies have
 * nothing to do with each other anyway.
 *
 * One directory and one pair of credentials PER SELLER, for the same reason. The app
 * now lists for three Meesho accounts; a shared cookie jar would mean the second run
 * of an evening silently listing one relative's stock into another's shop, which is
 * the kind of mistake no amount of care at the form level can undo. The account to
 * use is passed in, never assumed — see src/server/profiles.js.
 */
const DEFAULT_ACCOUNT = {
  dir: path.resolve('data/.meesho-profile'),
  emailVar: 'MEESHO_EMAIL',
  passwordVar: 'MEESHO_PASSWORD',
  label: 'Meesho',
};
// supplier.meesho.com/ is a MARKETING page that links to /panel/ — signed in or
// not. Landing there and looking for panel links is how a signed-out browser gets
// mistaken for a signed-in one, so every check below works off the /panel/ path.
// Always enter through the login URL: when the profile still holds a session
// Meesho redirects it straight to the dashboard, and when it does not the form is
// right there. /panel/ on its own is a 404, and the 404 page carries Login links
// whether or not you are signed in — which is precisely the kind of page that
// makes a naive check report success.
const LOGIN_URL = 'https://supplier.meesho.com/panel/v3/new/root/login';
/**
 * How long to wait for a human to sign in — the last resort here, not the first.
 *
 * Unlike the Seller Hub, Meesho's sign-in is an email and a password and nothing
 * else: no OTP, nothing anybody has to be awake for. So a panel that signs out
 * overnight is signed back in from .env on the spot, and this budget only matters
 * when those credentials no longer work — a changed password, a panel asking
 * something new — which is a thing for the seller to look at in the morning.
 */
export const SIGNIN_WAIT_MS = Number(process.env.SIGNIN_WAIT_MS ?? 12 * 60 * 60 * 1000);
const REMIND_EVERY_MS = 15 * 60 * 1000;

let _context = null;
// Which account the open browser belongs to. Switching sellers closes it rather
// than reusing it: the cookies in that directory are the other shop's.
let _account = null;

/**
 * Is this a signed-in supplier panel?
 *
 * Deliberately a positive test. The obvious version — "the URL does not say
 * /login" — is the same mistake that drove three Flipkart runs against a
 * signed-out browser: a marketing page, an interstitial and an error page all
 * pass it. So a real navigation element of the panel has to be on screen before
 * this returns true.
 */
export async function isLoggedIn(page) {
  await page.waitForLoadState('domcontentloaded').catch(() => {});
  const url = page.url();
  // Must be INSIDE the panel. The marketing root passes a bare hostname test while
  // being the page you see when signed out.
  if (!/supplier\.meesho\.com\/panel\//i.test(url)) return false;
  if (/\/(login|auth|signup)/i.test(url)) return false;

  // Combined with .or(), not by comma-joining. A comma is CSS syntax; Playwright
  // cannot parse "text=..., text=..." as one selector, so the joined form silently
  // matches nothing and reports a signed-in panel as signed out.
  const marker = PANEL_MARKERS.map((sel) => page.locator(sel)).reduce((a, b) => a.or(b));
  return marker
    .first()
    .waitFor({ state: 'visible', timeout: 10000 })
    .then(() => true)
    .catch(() => false);
}

/**
 * Sidebar entries that exist only once signed in. Read off the live panel rather
 * than guessed: the nav is not made of <a href> elements, so text is what there is
 * to match on, and these three words appear nowhere on the marketing site.
 */
const PANEL_MARKERS = ['text=/^Catalog Uploads$/i', 'text=/^Manage Orders$/i'];

/**
 * Fill the login form from the environment and submit.
 *
 * Credentials are read from process.env at call time and never logged, echoed or
 * persisted anywhere but the browser profile. Meesho can answer with an OTP or a
 * captcha, neither of which can be automated, so this is best effort and the
 * caller falls back to waiting for the seller to finish by hand.
 */
async function attemptLogin(page, log, account) {
  const email = process.env[account.emailVar];
  const password = process.env[account.passwordVar];
  if (!email || !password) {
    log(
      `No ${account.emailVar} / ${account.passwordVar} in .env — ` +
        `sign in to ${account.label}'s panel by hand in the window.`,
    );
    return false;
  }

  // One form, both fields visible at once — no Continue step to negotiate. Named
  // fields rather than "the first text input", which on this page would be right
  // by luck and on the next redesign wrong by silence.
  //
  // Waited for, not sampled. Asking whether the field was visible the moment the
  // navigation returned is why every run in the logs printed "Could not find the
  // login form" within the same second and handed the seller a password prompt:
  // the panel simply had not painted yet.
  const emailField = page.locator('input[name="emailOrPhone"]').first();
  const formIsUp = await emailField
    .waitFor({ state: 'visible', timeout: 45_000 })
    .then(() => true)
    .catch(() => false);
  if (!formIsUp) {
    log('The login form never appeared — finish signing in manually.');
    return false;
  }
  await emailField.fill(email).catch(() => {});
  await page.locator('input[name="password"]').first().fill(password).catch(() => {});
  log('Entered the registered email and password.');

  await page.locator('button:has-text("Log in")').first().click().catch(() => {});
  log('Submitted the login form.');

  await page.waitForLoadState('networkidle', { timeout: 30000 }).catch(() => {});

  // Polled, because the panel's own boot takes longer than one networkidle on a
  // slow line, and a login that worked should not be reported as one that failed.
  const until = Date.now() + 60_000;
  for (;;) {
    if (await isLoggedIn(page)) return true;
    if (Date.now() > until) return false;
    await page.waitForTimeout(3000);
  }
}

export async function getMeeshoSession(log = console.log, { account } = {}) {
  const want = account || DEFAULT_ACCOUNT;

  // A browser open on another seller's account is worse than no browser at all.
  if (_context && _account && _account.dir !== want.dir) {
    log(`Closing ${_account.label}'s Meesho window — this run is ${want.label}'s.`);
    await _context.close().catch(() => {});
    _context = null;
    _account = null;
  }

  if (_context) {
    // Same as Seller Hub: a tab that stops answering is nearly always a renderer
    // that died, not a browser that did. The window is still open and still signed
    // in, and a new tab in it costs seconds — where a relaunch would fail on the
    // profile directory this very browser is holding.
    const page = await workingTab(_context, log);
    if (page) {
      await page.bringToFront().catch(() => {});
      return { context: _context, page };
    }
    await _context.close().catch(() => {});
    _context = null;
    _account = null;
  }

  await fs.mkdir(want.dir, { recursive: true });
  log(`Launching Chromium for ${want.label}'s Meesho panel…`);
  try {
    _context = await chromium.launchPersistentContext(want.dir, {
      headless: false,
      viewport: null,
      args: ['--start-maximized', '--disable-blink-features=AutomationControlled'],
    });
  } catch (err) {
    if (/in use|profile|locked|SingletonLock/i.test(String(err.message))) {
      throw new Error(
        `A Chromium window is already using ${want.label}'s saved Meesho profile. ` +
          'Close it and try again.',
      );
    }
    throw err;
  }
  _account = want;
  const opened = _context;
  opened.on('close', () => {
    if (_context === opened) {
      _context = null;
      _account = null;
    }
  });

  const page = _context.pages()[0] || (await _context.newPage());

  // Three goes at loading it. A panel that never arrived looks exactly like a
  // signed-out one, and acting on that costs a manual login at best and a whole
  // overnight run at worst.
  for (let attempt = 1; attempt <= 3; attempt++) {
    let failure = null;
    await page.goto(LOGIN_URL, { waitUntil: 'domcontentloaded' }).catch((err) => {
      failure = err;
    });
    await page.waitForTimeout(6000);
    if (!failure && !(await pageIsBlank(page))) break;
    if (attempt === 3) break;
    log('The supplier panel would not load — waiting for the connection.');
    await waitForNetwork({ log });
  }

  if (await isLoggedIn(page)) {
    log(`✓ Already signed in to ${want.label}'s Meesho panel (profile restored).`);
    return { context: _context, page };
  }

  log('Not signed in — attempting automatic login…');
  if (await attemptLogin(page, log, want)) {
    log(`✓ Signed in to ${want.label}'s Meesho panel.`);
    return { context: _context, page };
  }

  if (await waitForMeeshoSignIn(page, log, { label: want.label })) {
    return { context: _context, page };
  }
  throw new Error(`Meesho login timed out for ${want.label}.`);
}

/**
 * Get back in, mid-run, after the panel has signed itself out.
 *
 * In order of what it costs: already in, then the credentials in .env, and only
 * then a person. The middle step is the point of this — Meesho needs no OTP, so a
 * session that expires at 1am is a twenty-second interruption rather than a night
 * spent waiting for someone to wake up.
 *
 * `login` and `check` are injectable so the escalation can be driven in a check
 * without a browser or an account; nothing else should pass them.
 */
export async function signInAgain(
  page,
  log = () => {},
  { account, stop, onHold, budgetMs, login = attemptLogin, check = isLoggedIn } = {},
) {
  const want = account || DEFAULT_ACCOUNT;
  if (await check(page)) return true;

  log(`${want.label}'s Meesho panel has signed out — signing back in from .env…`);
  await page.goto?.(LOGIN_URL, { waitUntil: 'domcontentloaded' }).catch(() => {});
  await page.waitForTimeout?.(3000);
  if (await login(page, log, want)) {
    log(`✓ Signed back in to ${want.label}'s Meesho panel — carrying on where it left off.`);
    return true;
  }

  // The credentials did not get back in. Now, and only now, is this a thing for a
  // person: the password has changed, or Meesho is asking something new.
  log('The saved credentials did not get back in.');
  onHold?.();
  return waitForMeeshoSignIn(page, log, { stop, budgetMs, label: want.label });
}

/**
 * Hold until somebody signs in to the supplier panel.
 *
 * No re-navigation while polling: reloading the page mid-login throws away a
 * half-completed OTP step, which is exactly when the seller needs it left alone.
 */
export async function waitForMeeshoSignIn(
  page,
  log = () => {},
  { stop, budgetMs, label = 'the' } = {},
) {
  const budget = budgetMs ?? SIGNIN_WAIT_MS;
  const hours = Math.round(budget / 3_600_000);
  log(
    `⚠ NOT SIGNED IN — log in to ${label}'s Meesho panel in the Chromium window. The run ` +
      `is holding here and carries on by itself the moment you are in, for up to ` +
      `${hours >= 1 ? `${hours} h` : `${Math.round(budget / 60_000)} min`}. Nothing is ` +
      'skipped while it waits.',
  );
  const start = Date.now();
  let reminded = Date.now();
  while (Date.now() - start < budget) {
    stop?.();
    if (await isLoggedIn(page)) {
      const mins = Math.round((Date.now() - start) / 60_000);
      log(`✓ Signed in to ${label}'s Meesho panel${mins ? ` after ${mins} min` : ''}.`);
      return true;
    }
    await page.waitForTimeout(2000);
    if (Date.now() - reminded >= REMIND_EVERY_MS) {
      reminded = Date.now();
      log(`   still waiting for the sign-in (${Math.round((Date.now() - start) / 60_000)} min)…`);
    }
  }
  return false;
}

export async function closeMeeshoSession() {
  await _context?.close().catch(() => {});
  _context = null;
  _account = null;
}
