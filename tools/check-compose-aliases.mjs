/**
 * Does the copy find the colour and the material, whatever the vertical calls them?
 *
 * Verticals name the same thing differently. A Table Cover's `material` and
 * `colorText` are a Blanket's `outerMaterial` and `brandColor`, and `buildSpecs`
 * in src/ai/content.js has always fallen through those aliases. The composer did
 * not, and the baby muslin dohars pay for it: twenty-four variants carry
 * `outerMaterial: "Muslin"` and no `material`, so their opening line read
 *
 *     This white  baby dohar measures 35x35 inch and keeps a baby lightly covered
 *
 * with the material missing and its two spaces left behind. It now says "white
 * muslin baby dohar".
 *
 * The colour half of the same helper changes nothing today \u2014 every live variant
 * already resolves a colour through `shared` \u2014 and is here so that a path which
 * ever carries only `brandColor` gets a word rather than a hole. Its order is the
 * point, and it is deliberately NOT the order buildSpecs uses:
 *
 *   \u2022 the spec table prefers `brandColor`, because a row labelled Brand Color is
 *     exactly where "Pink Black Furry Check" belongs;
 *   \u2022 a sentence prefers the plain colour words, because "a pink black furry
 *     check fridge top cover" is not a phrase anybody searches for.
 *
 * So brandColor is the last resort here and the first choice there. Reorder these
 * and the fridge top cover's copy silently grows a four-word colour.
 *
 * Reads the seller's own paths where it can, because the shape that matters is
 * the one resolveVariant hands the composer \u2014 `shared` merged in \u2014 and not the
 * variant as it sits in config.json.
 *
 *   node tools/check-compose-aliases.mjs
 */
import fs from 'fs';
import { colourWord, composeCopyPool } from '../src/ai/compose.js';
import { resolveVariant } from '../src/server/store.js';

let pass = true;
const check = (label, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) pass = false;
  console.log(
    `  ${ok ? '\u2713' : '\u2717'} ${label}` +
      (ok ? '' : `\n      got ${JSON.stringify(got)}, wanted ${JSON.stringify(want)}`),
  );
};

console.log('\nThe colour word, whatever the field is called');
check(
  'a variant carrying only brandColor gets a word, not a hole',
  colourWord({ brandColor: ['White', 'Blue'] }),
  'white',
);
check(
  'but the plain colour wins over a Brand Color phrase',
  colourWord({ brandColor: ['Pink Black Furry Check'], color: ['Pink'] }),
  'pink',
);
check(
  'and colorText still wins over everything, as it always did',
  colourWord({ colorText: ['Maroon'], colorRefiner: ['Deep Maroon'], brandColor: ['Deep Maroon Floral'] }),
  'maroon',
);
check('colorRefiner alone still works', colourWord({ colorRefiner: ['Grey'] }), 'grey');
check('an empty array is not a colour', colourWord({ colorText: [], color: ['Black'] }), 'black');
check('a variant with no colour at all stays empty', colourWord({}), '');

console.log('\nThe material, on the seller\u2019s own baby dohar');
const PATH = 'data/paths/baby-muslin-dohar/config.json';
if (!fs.existsSync(PATH)) {
  console.log('  \u2013 skipped: this checkout has no baby-muslin-dohar path');
} else {
  const cfg = JSON.parse(fs.readFileSync(PATH, 'utf8'));
  const resolved = resolveVariant(cfg, cfg.variants[0]);
  check('the path still carries outerMaterial and no material', {
    material: resolved.material,
    outerMaterial: resolved.outerMaterial,
  }, { material: undefined, outerMaterial: 'Muslin' });

  const opener = (v) => composeCopyPool(cfg, v, 1)[0].description.split('\n')[0];
  const now = opener(resolved);
  check('its opening line names the muslin', /\bmuslin\b/i.test(now), true);
  check('with no gap left where the material goes', / {2}/.test(now), false);

  // The old reading, reproduced by hiding the alias: this is what the seller had.
  const before = opener({ ...resolved, outerMaterial: undefined });
  check('and without the alias it is the hole this fixes', / {2}/.test(before), true);
}

console.log(pass ? '\nall checks passed' : '\nSOMETHING FAILED');
process.exit(pass ? 0 : 1);
