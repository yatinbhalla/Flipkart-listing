import fs from 'fs/promises';
import path from 'path';
import { vocabulary } from '../ai/compose.js';
import { DEFAULT_PROFILE_ID } from './profiles.js';

const DATA = path.resolve('data');
const PATHS_DIR = path.join(DATA, 'paths');
const SKU_FILE = path.join(DATA, 'used_skus.json');

export const pathDir = (id) => path.join(PATHS_DIR, id);
export const sharedImagesDir = (id) => path.join(pathDir(id), 'shared_images');

/** Image slots 2–5 — the ones reused across every listing on a path. */
export const SHARED_SLOTS = ['img2', 'img3', 'img4', 'img5'];

async function readJson(file, fallback) {
  try {
    return JSON.parse(await fs.readFile(file, 'utf8'));
  } catch {
    return fallback;
  }
}

// ─── Paths ─────────────────────────────────────────────────────────────────────

/**
 * What the path actually sells, as a buyer would name it: "table cover", "wall
 * hanging organizer", "apron".
 *
 * Taken from vocabulary(), which already distinguishes the families the vertical
 * cannot — an aasan from a door mat, a hooded baby towel from an adult one — rather
 * than from the vertical string, where a net table cover and a PVC one read the same
 * and a fridge cover reads as neither. One shelf of a shop, which is how the seller
 * works through the catalogue: everything that is a table cover, then everything
 * that is an organizer.
 */
function productTypeOf(config) {
  try {
    return vocabulary(config, resolveVariant(config, config.variants[0])).noun;
  } catch {
    return '';
  }
}

/**
 * Whose path this is.
 *
 * Written into the config when a path is saved, and assumed to be the default
 * profile when absent — which is every path built before the app had profiles. One
 * flat directory still holds them all, and the id carries the owner for anyone but
 * the default ("heena--apron-black-multi-floral"), so two profiles can hold the same
 * product without their images, variants or SKU folders ever colliding.
 *
 * WHY not a directory per profile: thirty-odd call sites turn a path id into a file
 * path, and every one of them would have had to learn about profiles. One that was
 * missed would read the wrong seller's catalogue — silently, and in the one part of
 * the app where silence is most expensive. Ids that cannot collide make that class
 * of mistake impossible instead of unlikely.
 */
export const profileOf = (config) => config?.profile || DEFAULT_PROFILE_ID;

/** Every path, or only one profile's. */
export async function listPaths(profileId = null) {
  await fs.mkdir(PATHS_DIR, { recursive: true });
  const entries = await fs.readdir(PATHS_DIR, { withFileTypes: true });
  const out = [];
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    const config = await readJson(path.join(pathDir(entry.name), 'config.json'), null);
    if (!config) continue;
    config.profile = profileOf(config);
    if (profileId && config.profile !== profileId) continue;
    config.id = entry.name;
    config._sharedImagesReady = await sharedImagesReady(entry.name);
    config._sharedImageSlots = await sharedImageSlots(entry.name);
    config._variantImages = await variantImageCounts(entry.name);
    config._productType = productTypeOf(config);
    out.push(config);
  }
  return out;
}

/**
 * What reused images each variant would actually receive, which of them are its own
 * rather than inherited, and the slots themselves.
 *
 * The counts make a mismatch visible before a run rather than after it reaches
 * Flipkart. The slot list is what lets the generate panel offer a photo picker per
 * variant: the seller was being asked which photos to work from once, for the main
 * listing, and every variant was then generated from whatever that choice resolved
 * to — which is not a choice at all for a variant with four photographs of its own.
 */
async function variantImageCounts(id) {
  const base = await sharedImagePaths(id);
  const config = await readJson(path.join(pathDir(id), 'config.json'), null);
  const out = {};
  for (const v of config?.variants || []) {
    const resolved = await variantSharedImagePaths(id, v.key, base);
    const slots = [];
    for (let i = 0; i < SHARED_SLOTS.length; i++) {
      const file = resolved[i];
      if (!file) continue;
      // mtime fingerprints the thumbnail so swapping a photo changes the URL.
      const stat = await fs.stat(file).catch(() => null);
      slots.push({
        slot: SHARED_SLOTS[i],
        own: file !== base[i],
        v: stat ? Math.round(stat.mtimeMs) : 0,
      });
    }
    out[v.key] = {
      reused: resolved.filter(Boolean).length,
      own: slots.filter((s) => s.own).length,
      slots,
    };
  }
  return out;
}

export async function getPath(id) {
  const config = await readJson(path.join(pathDir(id), 'config.json'), null);
  if (!config) return null;
  config.id = id;
  config.profile = profileOf(config);
  config._sharedImagesReady = await sharedImagesReady(id);
  config._sharedImageSlots = await sharedImageSlots(id);
  config._variantImages = await variantImageCounts(id);
  config._productType = productTypeOf(config);
  return config;
}

export async function savePath(id, config) {
  await fs.mkdir(pathDir(id), { recursive: true });
  const clean = { ...config };
  delete clean.id;
  delete clean._sharedImagesReady;
  delete clean._sharedImageSlots;
  delete clean._variantImages;
  delete clean._productType;
  clean.updatedAt = new Date().toISOString();
  if (!clean.createdAt) clean.createdAt = clean.updatedAt;
  await fs.writeFile(path.join(pathDir(id), 'config.json'), JSON.stringify(clean, null, 2), 'utf8');
  return getPath(id);
}

export async function deletePath(id) {
  await fs.rm(pathDir(id), { recursive: true, force: true });
}

/**
 * The seller's own identity, which no copy may inherit.
 *
 * A path carries whose product it is twice over: the Meesho manufacturer and packer
 * fields, which are typed onto every listing, and the Flipkart manufacturer/packer
 * details string, which holds a full postal address. Copying a path to another
 * profile and leaving these in place would put one seller's name and home address on
 * another seller's listing — the single most expensive mistake this feature could
 * make, and a silent one, since the form would fill in perfectly.
 *
 * So a copy carries none of them and the new profile must supply its own.
 */
const SELLER_FIELDS = {
  meesho: ['manufacturerName', 'manufacturerAddress', 'packerName', 'packerAddress'],
  shared: ['manufacturerDetails', 'packerDetails'],
};

/**
 * Give another profile its own copy of a path — config, reused images and all.
 *
 * A one-time copy, not a link: editing either afterwards leaves the other alone, so
 * a price or a photo changed for one seller cannot surprise the other. The generated
 * image pool is deliberately NOT copied — it lives under the product's SKU code
 * (data/generated/TC_HN_BGF), which is the same product whoever is selling it, and
 * those images cost real money to make.
 */
export async function copyPath(fromId, toId, { profile, name } = {}) {
  const source = await readJson(path.join(pathDir(fromId), 'config.json'), null);
  if (!source) throw new Error(`No path "${fromId}" to copy.`);
  if (await readJson(path.join(pathDir(toId), 'config.json'), null)) {
    throw new Error(`"${toId}" already exists — refusing to overwrite it.`);
  }

  const copy = JSON.parse(JSON.stringify(source));
  for (const [group, keys] of Object.entries(SELLER_FIELDS)) {
    if (!copy[group]) continue;
    for (const key of keys) delete copy[group][key];
  }
  // Meesho never asks for a brand; Flipkart does, and this profile is not the one
  // that can list there. Left empty rather than claiming someone else's.
  copy.brand = '';
  copy.profile = profile;
  if (name) copy.name = name;
  copy.copiedFrom = fromId;
  copy.createdAt = new Date().toISOString();

  await fs.mkdir(pathDir(toId), { recursive: true });
  await fs.writeFile(
    path.join(pathDir(toId), 'config.json'),
    JSON.stringify({ ...copy, updatedAt: copy.createdAt }, null, 2),
    'utf8',
  );

  // The reused photographs, and any per-variant overrides of them. Both are files
  // on disk rather than references, so each profile ends up able to change its own.
  for (const sub of ['shared_images', 'variants']) {
    const from = path.join(pathDir(fromId), sub);
    if (await fs.stat(from).catch(() => null)) {
      await fs.cp(from, path.join(pathDir(toId), sub), { recursive: true });
    }
  }
  return getPath(toId);
}

/**
 * Put a path out of use without destroying it, or bring it back.
 *
 * A product goes out of stock and its listings must stop going out, but the path is
 * months of work — copy for every variant, a pool of 30 wordings each, the reused
 * photographs, the Meesho mapping. Deleting it to stop listing it means rebuilding
 * all of that on restock, so the only safe move today is to remember not to pick it,
 * which is not a mechanism.
 *
 * Archived is a stored flag rather than a separate folder: the path keeps its id, so
 * its images, its SKUs already in the ledger and anything referring to it by id
 * still resolve, and restoring is one write rather than a move that could half-fail.
 */
export async function setArchived(id, archived) {
  const config = await getPath(id);
  if (!config) return null;
  if (archived) {
    config.archived = true;
    config.archivedAt = new Date().toISOString();
  } else {
    delete config.archived;
    delete config.archivedAt;
  }
  return savePath(id, config);
}

/**
 * Images 2–5 are the same for every listing on a path, so they are uploaded once
 * and reused. Only the Front View changes per listing (and per Colour / Pack-of
 * variant), which is what the user supplies at run time.
 */
/**
 * Which reused slots this path actually holds, with a fingerprint per slot.
 *
 * The fingerprint is the file's mtime and is used to bust the browser cache: swap a
 * slot's image and the thumbnail must change, otherwise the UI would keep showing the
 * old photo — which is precisely the confusion this is meant to prevent.
 */
export async function sharedImageSlots(id) {
  const dir = sharedImagesDir(id);
  const files = await fs.readdir(dir).catch(() => []);
  const out = [];
  for (const slot of SHARED_SLOTS) {
    const hit = files.find((f) => f.startsWith(slot + '.'));
    if (!hit) continue;
    const stat = await fs.stat(path.join(dir, hit)).catch(() => null);
    out.push({ slot, file: hit, v: stat ? Math.round(stat.mtimeMs) : 0 });
  }
  return out;
}

/**
 * Ready means the slots fill from 2 upward with no hole in the middle.
 *
 * WHY not "all four present": not every product has five usable photos. The wall
 * hanging organiser has four — front, close up, edge, brand card — so its Package
 * View slot is deliberately empty and demanding a fifth would mean padding it with
 * a duplicate. `uploadImages` already skips empty slots.
 *
 * A gap in the MIDDLE is still not ready. Slot 3 empty while slot 4 is filled
 * almost always means an upload failed silently rather than that the seller meant
 * it, and shipping that would put the wrong photo under the wrong caption.
 */
export async function sharedImagesReady(id) {
  try {
    const files = await fs.readdir(sharedImagesDir(id));
    const present = SHARED_SLOTS.map((slot) => files.some((f) => f.startsWith(slot + '.')));
    if (!present[0]) return false;
    return !present.some((has, i) => !has && present.slice(i).some(Boolean));
  } catch {
    return false;
  }
}

export async function sharedImagePaths(id) {
  const dir = sharedImagesDir(id);
  const files = await fs.readdir(dir).catch(() => []);
  return ['img2', 'img3', 'img4', 'img5'].map((slot) => {
    const hit = files.find((f) => f.startsWith(slot + '.'));
    return hit ? path.join(dir, hit) : null;
  });
}

export const variantImagesDir = (id, key) => path.join(pathDir(id), 'variants', String(key));

/**
 * Slots 2–5 for one variant: the path's reused images, with any per-variant file
 * swapped in.
 *
 * WHY a variant needs its own reused slot: on the wall hanging organiser, slot 4 is
 * the lifestyle shot that shows HOW MANY panels you get. A pack of 1, 2 and 4 are
 * three different photographs, so serving the parent's two-panel image to the
 * one-pack variant contradicts what that variant sells. Everything else — the
 * infographic, the fabric close-up, the brand card — is genuinely identical, so
 * only the differing slot is overridden and the rest fall through.
 */
export async function variantSharedImagePaths(id, key, fallback) {
  const dir = variantImagesDir(id, key);
  const files = await fs.readdir(dir).catch(() => []);
  return SHARED_SLOTS.map((slot, i) => {
    const hit = files.find((f) => f.startsWith(slot + '.'));
    return hit ? path.join(dir, hit) : fallback[i];
  });
}

/**
 * Flatten a path's shared defaults and one variant's overrides into a single
 * object. Nested groups are merged rather than replaced so a variant can override
 * just the package height without restating the whole group.
 */
export function resolveVariant(path, variant) {
  return {
    ...path.shared,
    ...variant,
    package: { ...(path.shared.package || {}), ...(variant.package || {}) },
    sizeInches: { ...(path.shared.sizeInches || {}), ...(variant.sizeInches || {}) },
  };
}

// ─── SKUs ──────────────────────────────────────────────────────────────────────

/**
 * The SKU code a variant's generated images are filed under — `AP_MC/{X}` becomes
 * `AP_MC`.
 *
 * The code, not an allocated SKU: an allocated SKU is unique per listing and a new
 * one is minted on every run, so filing by it would put every image in a folder of
 * its own. The code is the stable identity of the product, and it is already what
 * the seller matches photographs by — it is printed on the image pickers for exactly
 * that reason.
 *
 * Sanitised because it becomes a directory name and `TC_60*90_BT` is not a legal one
 * on Windows. The `*` becomes an `x`, which is what it means anyway.
 */
export function skuFolder(config, variant) {
  const pattern = String(variant?.skuPattern || config.skuPattern || '');
  const code = pattern.replace(/\/?\{X\}\s*$/, '').trim();
  const safe = code
    .replace(/\*/g, 'x')
    .replace(/[^A-Za-z0-9._-]+/g, '_')
    .replace(/^[^A-Za-z0-9]+/, '');
  return safe.slice(0, 64) || `path_${String(config.id).replace(/[^A-Za-z0-9._-]+/g, '_').slice(0, 58)}`;
}

/**
 * Allocate a SKU from a pattern like `TC_BT/{X}` or `TC_60*90_BT/{X}`, where {X}
 * is a random 5-digit number.
 *
 * The ledger is append-only and consulted before every allocation, so a SKU is
 * never reused across runs — a duplicate SKU is rejected by Flipkart and wastes
 * a whole listing attempt.
 */
export async function allocateSku(pattern) {
  return oneAtATime(() => allocate(pattern));
}

/**
 * One allocation at a time, whoever is asking.
 *
 * allocate() reads the ledger, picks a number the ledger does not have, and writes
 * the ledger back — with awaits in between. That was safe while one storefront
 * listed at a time. Two lanes listing at once interleave those steps: both read the
 * same ledger, both append their own number to the copy they read, and the second
 * write loses the first's. The number that vanished is then free to be handed out
 * again, and a duplicate SKU is refused by Flipkart with a whole listing wasted.
 *
 * The lanes share a process, so a promise chain is the whole lock. Rejections are
 * swallowed from the chain itself (never from the caller) so one failed allocation
 * does not poison every allocation after it.
 */
let turn = Promise.resolve();
function oneAtATime(work) {
  const mine = turn.then(work, work);
  turn = mine.then(
    () => {},
    () => {},
  );
  return mine;
}

async function allocate(pattern) {
  const used = new Set(await readJson(SKU_FILE, []));
  if (!pattern.includes('{X}')) {
    if (used.has(pattern)) throw new Error(`SKU "${pattern}" has already been used.`);
    await commitSku(pattern);
    return pattern;
  }
  for (let attempt = 0; attempt < 200; attempt++) {
    const sku = pattern.replace('{X}', String(Math.floor(10000 + Math.random() * 90000)));
    if (used.has(sku)) continue;
    await commitSku(sku);
    return sku;
  }
  throw new Error(`Could not find an unused SKU for pattern "${pattern}" after 200 tries.`);
}

async function commitSku(sku) {
  await fs.mkdir(DATA, { recursive: true });
  const used = await readJson(SKU_FILE, []);
  used.push(sku);
  await fs.writeFile(SKU_FILE, JSON.stringify(used, null, 2), 'utf8');
}

export async function listSkus() {
  return readJson(SKU_FILE, []);
}
