/**
 * Stands in for src/browser/session.js: a page object with a URL and a memory.
 *
 * It also records when the Seller Hub browser was in use, which is what proves the
 * two lanes are in different browsers rather than taking turns in one.
 *
 * And it can die the way the real one does. Chromium kills a tab that runs out of
 * memory and leaves the browser standing, so the fixture models a browser with tabs
 * rather than a single page: `crashTab()` makes the current tab refuse to answer,
 * exactly as a dead renderer does, and the run is expected to open another one in
 * the same browser rather than relaunch.
 */
export * from '../../src/browser/session.js?real';

export const opened = [];

/** Set by the harness to make the Seller Hub browser refuse to open. */
export const fault = { on: false };

/** What a dead renderer says to everything it is asked. */
export const CRASH_MESSAGE = 'page.evaluate: Target crashed';

let tabs = [];
let context = null;

const newTab = () => {
  const tab = {
    storefront: 'flipkart',
    steps: [],
    dead: false,
    signedOut: false,
    closed: false,
    heap: 0.1,
    url: () => 'https://seller.example.invalid/draft/1',
    isClosed: () => tab.closed,
    close: async () => {
      tab.closed = true;
      tabs = tabs.filter((t) => t !== tab);
    },
    evaluate: async (fn) => {
      if (tab.dead || tab.closed) throw new Error(CRASH_MESSAGE);
      // The only two things the app evaluates: a liveness ping, and the memory
      // reading that decides whether to swap the tab out. The second one reads
      // performance.memory, which a browser has and Node does not — so it is lent
      // one for the length of the call, with this tab's figures in it.
      const perf = globalThis.performance;
      Object.defineProperty(perf, 'memory', {
        value: { usedJSHeapSize: tab.heap * 1e9, jsHeapSizeLimit: 1e9 },
        configurable: true,
      });
      try {
        return typeof fn === 'function' ? fn() : null;
      } finally {
        delete perf.memory;
      }
    },
    bringToFront: async () => {},
    // A real picture, so the trouble log's photographing half is exercised rather
    // than skipped: the smallest valid PNG there is.
    screenshot: async ({ path: file }) => {
      if (tab.dead || tab.closed) throw new Error(CRASH_MESSAGE);
      const { writeFile } = await import('node:fs/promises');
      await writeFile(
        file,
        Buffer.from(
          'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
          'base64',
        ),
      );
    },
  };
  tabs.push(tab);
  return tab;
};

/** How many tabs this browser has opened in all — a relaunch would reset it. */
export const tabsOpened = () => opened.reduce((n, o) => n + o.tabs, 0);

export async function getSession() {
  if (fault.on) throw new Error('the browser would not open');
  if (!context) {
    context = {
      pages: () => [...tabs],
      newPage: async () => {
        opened[opened.length - 1].tabs += 1;
        return newTab();
      },
      close: async () => {
        tabs = [];
        context = null;
      },
    };
    opened.push({ at: Date.now(), tabs: 1 });
    newTab();
  }
  // The real one hands back a tab that works, opening a fresh one when the old tab
  // has died — which is the behaviour under test, so the fixture goes through the
  // very same helper rather than imitating it.
  const { workingTab } = await import('../../src/browser/tab.js');
  const page = await workingTab(context);
  return { page, context };
}

/**
 * The session expires, as it does overnight.
 *
 * Everything the run tries then fails in whatever way the step it interrupted
 * fails — which is why the run checks the session rather than reading the error.
 */
export const signOut = () => {
  for (const tab of tabs) tab.signedOut = true;
};

/** And the seller comes down in the morning and signs in. */
export const signIn = () => {
  for (const tab of tabs) tab.signedOut = false;
};

/** Navigates in the real one; here it is simply the answer. */
export const confirmSignedIn = async () => tabs.every((t) => !t.signedOut);

/** Holds until somebody signs in, or the budget runs out. */
export async function waitForSignIn(page, log = () => {}, { stop, budgetMs } = {}) {
  const budget = Number(budgetMs ?? process.env.SIGNIN_WAIT_MS ?? 10_000);
  log('⚠ NOT SIGNED IN — holding here; nothing is skipped while it waits.');
  const start = Date.now();
  while (Date.now() - start < budget) {
    stop?.();
    if (!page.signedOut) {
      log('✓ Signed in — carrying on where it left off.');
      return true;
    }
    await new Promise((r) => setTimeout(r, 20));
  }
  return false;
}

/** Kill the tab the run is using, as running out of memory does. */
export const crashTab = () => {
  for (const tab of tabs) tab.dead = true;
};

/** Fill the tab's memory, so the run should replace it before the next listing. */
export const fillHeap = (fraction = 0.95) => {
  for (const tab of tabs) tab.heap = fraction;
};

/** The partner switch the real session makes inside one signed-in Seller Hub. */
export function setStorefront(storefront) {
  for (const tab of tabs) tab.storefront = storefront;
}
export const closeSession = async () => {
  tabs = [];
  context = null;
};

/** Back to a cold machine: no browser, no tabs, and nothing counted yet. */
export const reset = async () => {
  await closeSession();
  opened.length = 0;
  fault.on = false;
};
