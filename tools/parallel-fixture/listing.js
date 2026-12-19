/**
 * Stands in for src/browser/listing.js: the Seller Hub steps, timed but inert.
 *
 * Each step costs a little wall-clock so the check can tell a run that overlaps its
 * storefronts from one that does not — which is the whole point of the change under
 * test. Nothing here touches a browser, a page or an account.
 */
export * from '../../src/browser/listing.js?real';

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
// Each Seller Hub step costs a little wall-clock. HUB_FIXTURE_PACE scales it, for
// watching a run on the page rather than in a check.
const PACE = Number(process.env.HUB_FIXTURE_PACE ?? 1);

/** Raised by whatever the harness sets, so a lane can be made to fail on cue. */
export const fault = { on: null };

async function step(name, page, log, ms = 12) {
  if (fault.on === `${page.storefront}:${name}`) throw new Error(`${name} failed on purpose`);
  await wait(ms * PACE);
  page.steps.push(name);
  log?.(`  ${name} (${page.storefront})`);
}

export const selectVertical = async (page, vertical, log, { partner } = {}) => {
  // The real one switches the partner inside the same signed-in Seller Hub, which
  // is exactly why Flipkart and Shopsy cannot be listed at the same time.
  if (partner) page.storefront = partner;
  return step('selectVertical', page, log, 20);
};
export const selectBrand = async (page, brand, log) => step('selectBrand', page, log);
export const assertStorefront = (page, storefront) => {
  if (page.storefront !== storefront) {
    throw new Error(`the form is on ${page.storefront}, not ${storefront}`);
  }
};
export const uploadImages = async (page, files, log) => step('uploadImages', page, log, 25);
export const fillTabs = async (page, cfg, parent, log) => step('fillTabs', page, log, 30);
export const fillVariants = async (page, variants, log) => step('fillVariants', page, log);
export const verifyReady = async (page) => ({
  states: { Primary: { filled: 9, total: 9, errors: 0 } },
  problems: [],
  ready: true,
});
export const sendToQc = async (page, log) => step('sendToQc', page, log, 15);
