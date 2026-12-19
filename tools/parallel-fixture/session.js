/**
 * Stands in for src/browser/session.js: a page object with a URL and a memory.
 *
 * It also records when the Seller Hub browser was in use, which is what proves the
 * two lanes are in different browsers rather than taking turns in one.
 */
export * from '../../src/browser/session.js?real';

export const opened = [];

/** Set by the harness to make the Seller Hub browser refuse to open. */
export const fault = { on: false };

let page = null;
export async function getSession() {
  if (fault.on) throw new Error('the browser would not open');
  if (!page) {
    page = {
      storefront: 'flipkart',
      steps: [],
      url: () => 'https://seller.example.invalid/draft/1',
    };
    opened.push({ at: Date.now() });
  }
  return { page };
}

/** The partner switch the real session makes inside one signed-in Seller Hub. */
export function setStorefront(storefront) {
  if (page) page.storefront = storefront;
}
export const closeSession = async () => {
  page = null;
};
