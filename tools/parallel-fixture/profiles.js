/** Stands in for src/server/profiles.js: one seller, nothing to look up on disk. */
export * from '../../src/server/profiles.js?real';

export const DEFAULT_PROFILE_ID = 'test-profile';
const PROFILE = {
  id: 'test-profile',
  name: 'Test Seller',
  brand: 'Test Brand',
  storefronts: ['flipkart', 'shopsy', 'meesho'],
  seller: { manufacturerName: 'Test', manufacturerAddress: 'Nowhere' },
};
export const resolveProfile = async () => PROFILE;
export const getProfile = async () => PROFILE;
export const listProfiles = async () => [PROFILE];
export const meeshoAccount = () => ({ dir: '', emailVar: 'X', passwordVar: 'Y', label: 'test' });
export const profileBlocker = () => null;
export const sellerBlocker = () => null;
export const applySeller = (_p, m) => m;
export const canList = () => true;
