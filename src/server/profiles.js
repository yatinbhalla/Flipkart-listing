import fs from 'fs/promises';
import path from 'path';

/**
 * Whose shop is being listed.
 *
 * The app was built for one seller. It now lists for three: Yatin's own Fabrico
 * Ventures, and two relatives who sell their own stock through their own Meesho
 * accounts. What changes between them is small but it is exactly the part that must
 * never be wrong — whose manufacturer and packer details go on the listing, which
 * Meesho login the browser signs in with, and which catalogue of paths is theirs.
 *
 * Flipkart allows one seller account per machine, so only the default profile may
 * list there. The other two are Meesho-only, and the server refuses rather than
 * quietly listing someone's stock under the wrong account.
 */
const FILE = path.resolve('data/profiles.json');

/** The profile every existing path belongs to — the app before it had profiles. */
export const DEFAULT_PROFILE_ID = 'yatin-fabrico';

/**
 * The three to start with.
 *
 * The default profile's seller details are deliberately EMPTY, and that is not an
 * omission. Its 131 paths each carry Yatin's manufacturer and packer details
 * already, written when the path was built; a profile field is an override, so
 * leaving it blank means those paths keep listing exactly as they did. It also
 * keeps a home address out of the source tree.
 *
 * For the other two the opposite holds: their paths carry no seller details at all
 * (the copies are stripped of Yatin's), so the profile is the only place the details
 * can come from, and a run is refused until they are filled in.
 */
const SEED = [
  {
    id: DEFAULT_PROFILE_ID,
    name: 'Yatin Bhalla',
    business: 'Fabrico Ventures',
    storefronts: ['flipkart', 'shopsy', 'meesho'],
    // Unset: the Flipkart brand comes from each path, as it always has.
    brand: '',
    credentialKey: '', // plain MEESHO_EMAIL / MEESHO_PASSWORD
    meeshoProfileDir: 'data/.meesho-profile',
    seller: { manufacturerName: '', manufacturerAddress: '', packerName: '', packerAddress: '' },
  },
  {
    id: 'deepa',
    name: 'Deepa Maasi',
    business: '',
    storefronts: ['meesho'],
    brand: '',
    credentialKey: 'DEEPA',
    meeshoProfileDir: 'data/.meesho-profile-deepa',
    seller: { manufacturerName: '', manufacturerAddress: '', packerName: '', packerAddress: '' },
  },
  {
    id: 'heena',
    name: 'Heena Didi',
    business: '',
    storefronts: ['meesho'],
    brand: '',
    credentialKey: 'HEENA',
    meeshoProfileDir: 'data/.meesho-profile-heena',
    seller: { manufacturerName: '', manufacturerAddress: '', packerName: '', packerAddress: '' },
  },
];

/** Only these may be edited from the UI. Ids, storefronts and logins are not. */
const EDITABLE = ['name', 'business', 'brand'];
const EDITABLE_SELLER = ['manufacturerName', 'manufacturerAddress', 'packerName', 'packerAddress'];

let cache = null;

async function read() {
  try {
    const parsed = JSON.parse(await fs.readFile(FILE, 'utf8'));
    if (Array.isArray(parsed) && parsed.length) return parsed;
  } catch {
    /* first run */
  }
  return null;
}

async function write(list) {
  await fs.mkdir(path.dirname(FILE), { recursive: true });
  await fs.writeFile(FILE, JSON.stringify(list, null, 2), 'utf8');
  cache = list;
}

/** Every profile, seeded on first use. */
export async function listProfiles() {
  if (cache) return cache;
  const stored = await read();
  if (stored) {
    // A profile added to SEED in a later version should appear without the seller
    // having to delete the file.
    const missing = SEED.filter((s) => !stored.some((p) => p.id === s.id));
    const list = missing.length ? [...stored, ...missing] : stored;
    if (missing.length) await write(list);
    cache = list;
    return list;
  }
  await write(SEED.map((p) => ({ ...p, seller: { ...p.seller } })));
  return cache;
}

export async function getProfile(id) {
  const list = await listProfiles();
  return list.find((p) => p.id === (id || DEFAULT_PROFILE_ID)) || null;
}

/** The profile a request is for, falling back to the default so old callers work. */
export async function resolveProfile(id) {
  return (await getProfile(id)) || (await getProfile(DEFAULT_PROFILE_ID));
}

export async function updateProfile(id, patch) {
  const list = await listProfiles();
  const found = list.find((p) => p.id === id);
  if (!found) return null;
  for (const key of EDITABLE) {
    if (patch[key] !== undefined) found[key] = String(patch[key]).trim();
  }
  if (patch.seller) {
    found.seller = found.seller || {};
    for (const key of EDITABLE_SELLER) {
      if (patch.seller[key] !== undefined) found.seller[key] = String(patch.seller[key]).trim();
    }
  }
  await write(list);
  return found;
}

/** Where this profile's Meesho session lives, and what it signs in with. */
export function meeshoAccount(profile) {
  const suffix = profile?.credentialKey ? `_${profile.credentialKey}` : '';
  return {
    dir: path.resolve(profile?.meeshoProfileDir || 'data/.meesho-profile'),
    emailVar: `MEESHO_EMAIL${suffix}`,
    passwordVar: `MEESHO_PASSWORD${suffix}`,
    label: profile?.name || 'Meesho',
  };
}

export const canList = (profile, storefront) =>
  Array.isArray(profile?.storefronts) && profile.storefronts.includes(storefront);

/**
 * Why this profile cannot run, or null.
 *
 * Both checks exist because getting either wrong is worse than not listing at all:
 * one would put a relative's stock into Yatin's Flipkart account, the other would
 * put Yatin's name and address on a relative's Meesho listing.
 */
export function profileBlocker(profile, storefronts = []) {
  if (!profile) return 'No such profile.';

  const refused = storefronts.filter((s) => !canList(profile, s));
  if (refused.length) {
    return (
      `${profile.name} cannot list on ${refused.join(' or ')} — ` +
      `that profile is ${profile.storefronts.join(' / ')} only. ` +
      `Flipkart allows one seller account per machine, which is ${
        profile.id === DEFAULT_PROFILE_ID ? 'this one' : 'already in use by another profile'
      }.`
    );
  }
  return null;
}

/**
 * Why this profile cannot list THIS path, or null.
 *
 * The seller details have to come from somewhere. A path built for Yatin carries
 * his; a copied one carries none, and then the profile must supply them.
 */
export function sellerBlocker(profile, config) {
  if (!profile) return 'No such profile.';
  const m = config?.meesho || {};
  const have = (key) => Boolean(profile.seller?.[key] || m[key]);
  const missing = ['manufacturerName', 'manufacturerAddress'].filter((k) => !have(k));
  if (!missing.length) return null;
  return (
    `${profile.name}'s profile has no manufacturer details yet, and "${
      config?.name || 'this path'
    }" carries none either. Fill them in on the profile before listing — every Meesho ` +
    `listing has to name its manufacturer and packer.`
  );
}

/**
 * The seller identity for one listing: the profile's details where it has them, the
 * path's where it does not.
 *
 * Packer falls back to manufacturer, which is what the Meesho form itself does and
 * what every path of Yatin's already says.
 */
export function applySeller(profile, meesho = {}) {
  const s = profile?.seller || {};
  const manufacturerName = s.manufacturerName || meesho.manufacturerName || '';
  const manufacturerAddress = s.manufacturerAddress || meesho.manufacturerAddress || '';
  return {
    ...meesho,
    manufacturerName,
    manufacturerAddress,
    packerName: s.packerName || meesho.packerName || manufacturerName,
    packerAddress: s.packerAddress || meesho.packerAddress || manufacturerAddress,
  };
}

/** Test seam: forget what was read, so a changed file is picked up. */
export function forgetProfiles() {
  cache = null;
}
