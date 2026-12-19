/**
 * Stands in for src/server/store.js: one path, held in memory.
 *
 * The SKUs are a counter rather than the real ledger's, so a check run takes no
 * numbers the seller will later want. The real allocator's own safety under two
 * lanes is checked directly in check-parallel.mjs, against the real module.
 */
import path from 'path';

// Everything the app's other routes import, unchanged — they read and write the
// working directory, which for a fixture run is a scratch folder. Only what a run
// itself leans on is replaced below; a local export wins over the star.
export * from '../../src/server/store.js?real';

export const SHARED_SLOTS = ['img2', 'img3', 'img4', 'img5'];
const IMAGES = process.env.FIXTURE_IMAGES || '.';
const slot = (name) => path.join(IMAGES, `${name}.png`);

let n = 0;
export const allocateSku = async (pattern) =>
  String(pattern || 'TEST/{X}').replace('{X}', String(10000 + ++n));

export const CONFIG = {
  id: 'test-path',
  name: 'Fixture Path (parallel lanes)',
  profile: 'test-profile',
  archived: false,
  brand: 'Test Brand',
  vertical: 'Table Cover',
  verticalPath: 'Home / Table Cover',
  shopsyVerticalPath: 'Shopsy / Table Cover',
  skuPattern: 'TST/{X}',
  variantColumns: [],
  // Enough of a field map for the Shopsy guard, which refuses a path it cannot
  // translate before any browser opens. 'Table Cover' is a vertical Shopsy knows.
  fields: {
    Primary: [
      { label: 'Items Included', value: 'Pack of 1', type: 'pick' },
      { label: 'Color', value: 'Maroon', type: 'pick' },
    ],
  },
  meesho: { category: 'Home > Test', manufacturerName: 'Test', manufacturerAddress: 'Nowhere' },
  variants: [
    {
      key: 'main',
      label: 'Main',
      skuPattern: 'TST/{X}',
      sellingPrice: 300,
      mrp: 999,
      stock: 100,
      sizeInches: { width: '40', length: '60' },
      weightGrams: 200,
      // Shaped like real stored copy — the Copy panel renders every field of it.
      copy: {
        title: 'Fixture listing',
        description: 'Nothing is listed by this.',
        keyFeatures: ['Nothing is listed', 'Nothing is uploaded'],
        searchKeywords: ['fixture', 'nothing'],
        specs: [{ label: 'Material', value: 'None' }],
      },
    },
  ],
};

/**
 * Any id beginning `test-path` is a path, named after itself.
 *
 * The queue checks need two different paths to tell "Meesho has moved on to the
 * next one" from "Meesho is still on the first", and what tells them apart is the
 * name each run announces — which comes from here, not from the job.
 */
export const getPath = async (id) =>
  String(id).startsWith(CONFIG.id)
    ? { ...JSON.parse(JSON.stringify(CONFIG)), id, name: `Fixture Path (${id})` }
    : null;
export const sharedImagePaths = async () => SHARED_SLOTS.map(slot);
export const variantSharedImagePaths = async (_id, _key, shared) => shared;
export const resolveVariant = (_cfg, variant) => ({ ...variant });
export const listPaths = async () => [CONFIG];
export const savePath = async () => CONFIG;
export const profileOf = () => 'test-profile';
