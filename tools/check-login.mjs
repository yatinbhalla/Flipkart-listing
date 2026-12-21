/**
 * Does the Flipkart auto-login actually work?
 *
 * It did not, for every run in the logs: "Could not find the login form — finish
 * signing in manually", printed within a second of looking, on a page that had not
 * finished painting. The credentials were in .env the whole time.
 *
 * This drives the real code in src/browser/session.js against tools/seller-hub-fixture,
 * a copy of Seller Hub's signed-out markup, with obviously fake credentials. No
 * network, no real account, nothing signed out.
 *
 *   node tools/check-login.mjs
 */
import { chromium } from 'playwright';
import path from 'path';
import { pathToFileURL } from 'url';
import { _loginInternals } from '../src/browser/session.js';

const FIXTURE = pathToFileURL(path.resolve('tools/seller-hub-fixture/index.html')).href;
const EMAIL = 'fixture-seller@example.invalid';
const PASSWORD = 'not-a-real-password';

let pass = true;
const check = (label, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) pass = false;
  console.log(
    `${ok ? 'ok  ' : 'FAIL'}  ${label}` +
      (ok ? '' : `\n        got  ${JSON.stringify(got)}\n        want ${JSON.stringify(want)}`),
  );
};

const browser = await chromium.launch({ headless: true });
const lines = [];
const log = (m) => lines.push(String(m));

try {
  const page = await browser.newPage();

  // The header is three seconds late, as the real one is tens of seconds late.
  await page.addInitScript(() => { window.__delay = 3000; });
  await page.goto(FIXTURE, { waitUntil: 'domcontentloaded' });

  process.env.FLIPKART_EMAIL = EMAIL;
  process.env.FLIPKART_PASSWORD = PASSWORD;

  const started = Date.now();
  const signedIn = await _loginInternals.attemptLogin(page, log);
  const took = Date.now() - started;

  const events = await page.evaluate(() => window.__events);

  check('signs in without being asked to', signedIn, true);
  check('waited for the late-painting page instead of giving up', took > 2500, true);
  check('opened the panel, submitted the username, then the password', events, [
    'panel-opened',
    `username-submitted:${EMAIL}`,
    `password-submitted:${PASSWORD.length} chars`,
  ]);
  check(
    'never touched Forgot Password, Register or Start Selling',
    events.filter((e) => /FORGOT|REGISTER|START/.test(e)),
    [],
  );
  check(
    'typed the email into the login field, not the enquiry form',
    await page.evaluate(() => document.querySelector('input[name="fullName"]')?.value ?? 'gone'),
    'gone', // the dashboard replaced the page, which is the proof it got through
  );
  check(
    'said what it did, and never the password',
    lines.some((l) => /Submitted the login form \(Log in\)/.test(l)) &&
      !lines.some((l) => l.includes(PASSWORD)),
    true,
  );

  // ── and the hand-over still happens when Flipkart wants an OTP ──
  const otpPage = await browser.newPage();
  await otpPage.addInitScript(() => { window.__delay = 0; });
  await otpPage.goto(FIXTURE, { waitUntil: 'domcontentloaded' });
  // Make the password step never open: an OTP challenge, from this code's point of
  // view. The panel accepts the username and then asks for something else.
  await otpPage.evaluate(() => {
    const action = document.getElementById('action');
    action.onclick = () => {
      window.__events.push('username-submitted:otp-path');
      action.textContent = 'Verify OTP';
    };
  });
  const otpLines = [];
  const otpResult = await _loginInternals.attemptLogin(otpPage, (m) => otpLines.push(String(m)));
  check('an OTP challenge is handed back to the seller', otpResult, false);
  check(
    '…and says so, rather than claiming the form was missing',
    otpLines.some((l) => /OTP/.test(l)),
    true,
  );

  // ── the fixture is only worth anything if it reproduces the bug ──
  // What the old code did, verbatim: ask once whether a login field is visible, and
  // if the page has not painted, take "the first visible text input" — which is the
  // Send Query form's Full Name box.
  const old = await browser.newPage();
  await old.addInitScript(() => { window.__delay = 3000; });
  await old.goto(FIXTURE, { waitUntil: 'domcontentloaded' });
  const oldBtn = old.locator('button:has-text("Login"), a:has-text("Login")').first();
  if (await oldBtn.isVisible().catch(() => false)) {
    await oldBtn.click().catch(() => {});
    await old.waitForTimeout(4000);
  }
  const oldField = old
    .locator('input[type="text"]:visible, input[type="email"]:visible, input[type="tel"]:visible')
    .first();
  const oldFoundForm = await oldField.isVisible().catch(() => false);
  check('the old code found no form on this page — the reported bug', oldFoundForm, false);

  // And had the page been painted, it would have filled the wrong box.
  await old.waitForTimeout(3500);
  await oldField.fill(EMAIL).catch(() => {});
  check(
    'the old selector resolves to the enquiry form, not the login panel',
    await old.evaluate(() => document.querySelector('input[name="fullName"]')?.value),
    EMAIL,
  );
} finally {
  await browser.close();
}

// ── and getting back in overnight, which is a different question ─────────
// The two storefronts need opposite things here. Flipkart's sign-in ends in an OTP
// to the seller's phone, so a session that expires at 1am can only be waited out.
// Meesho's is an email and a password in .env and nothing else — so waiting for a
// person would be a night thrown away for a twenty-second job.
{
  const calls = [];
  const say = (m) => calls.push(String(m));
  const account = { label: 'Fixture Seller', emailVar: 'X_EMAIL', passwordVar: 'X_PASSWORD' };
  // Enough of a page for the escalation; the login itself is injected. The URL is
  // one the real signed-in test rejects out of hand, so the last-resort wait does
  // its real work and simply never sees anybody arrive.
  const page = {
    goto: async () => {},
    waitForTimeout: async () => {},
    waitForLoadState: async () => {},
    url: () => 'https://supplier.example.invalid/login',
  };

  let logins = 0;
  const signedIn = async (how) =>
    (await import('../src/browser/meesho/session.js')).signInAgain(page, say, {
      account,
      check: async () => how.inAlready,
      login: async () => {
        logins += 1;
        return how.credentialsWork;
      },
      onHold: () => calls.push('HELD'),
      // The real budget is twelve hours, read when the module loads. A check cannot
      // sit through that, and should not be setting environment variables to say so.
      budgetMs: 200,
    });

  check(
    'a panel that is still signed in is left alone',
    await signedIn({ inAlready: true }),
    true,
  );
  check('and nothing was typed at it', logins, 0);

  check(
    'one that has signed out is signed back in from .env',
    await signedIn({ inAlready: false, credentialsWork: true }),
    true,
  );
  check('without waiting for anybody', calls.includes('HELD'), false);
  check('having actually used the credentials', logins, 1);

  // Only when those stop working is this a thing for a person.
  check(
    'credentials that no longer work fall back to a person',
    await signedIn({ inAlready: false, credentialsWork: false }),
    false,
  );
  check('and the page is told to say so', calls.includes('HELD'), true);
}

console.log(pass ? '\nall checks passed' : '\nFAILURES above');
process.exit(pass ? 0 : 1);
