/**
 * Give another profile its own copy of a catalogue.
 *
 * Heena Didi sells the same products as Fabrico Ventures from her own Meesho
 * account, so her profile starts as a copy of all 131 paths rather than as 131
 * evenings of re-entry. Deepa Maasi's products are different and her profile stays
 * empty until she adds them.
 *
 * What a copy is and is not:
 *
 *   • Independent. Config, reused photographs and per-variant overrides are copied
 *     as files, so a price or a photo changed on one profile leaves the other alone.
 *   • Stripped of the other seller's identity. Manufacturer and packer details, and
 *     the Flipkart brand, are deliberately left empty — a listing that named the
 *     wrong manufacturer and address would be both wrong and unpickable afterwards.
 *     Each profile supplies its own; a run is refused until it does.
 *   • Sharing the generated image pool, which is filed under the product's SKU code
 *     rather than the path (data/generated/TC_HN_BGF). It is the same product
 *     whoever sells it, and those images cost real money to make.
 *
 * Dry run unless you pass --write.
 *
 *   node tools/copy-catalogue.mjs --from yatin-fabrico --to heena
 *   node tools/copy-catalogue.mjs --from yatin-fabrico --to heena --write
 */
import { listPaths, copyPath } from '../src/server/store.js';
import { listProfiles } from '../src/server/profiles.js';

const arg = (name, fallback = null) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > -1 && process.argv[i + 1] && !process.argv[i + 1].startsWith('--')
    ? process.argv[i + 1]
    : fallback;
};

const from = arg('from', 'yatin-fabrico');
const to = arg('to');
const write = process.argv.includes('--write');

if (!to) {
  console.error('Which profile to copy into? --to <profileId>');
  process.exit(1);
}

const profiles = await listProfiles();
const source = profiles.find((p) => p.id === from);
const target = profiles.find((p) => p.id === to);
if (!source) throw new Error(`No profile "${from}". Have: ${profiles.map((p) => p.id).join(', ')}`);
if (!target) throw new Error(`No profile "${to}". Have: ${profiles.map((p) => p.id).join(', ')}`);

const mine = await listPaths(from);
const theirs = await listPaths(to);
const existing = new Set(theirs.map((p) => p.id));

console.log(`${source.name} → ${target.name}`);
console.log(`  ${mine.length} path${mine.length === 1 ? '' : 's'} to copy (${
  mine.filter((p) => p.archived).length
} archived, which stay archived)`);
console.log(`  ${target.name} already has ${theirs.length}`);
console.log(`  ${write ? 'WRITING' : 'dry run — nothing will be written'}\n`);

let copied = 0;
let skipped = 0;
const failed = [];

for (const path of mine) {
  const id = `${to}--${path.id}`;
  if (existing.has(id)) {
    skipped += 1;
    continue;
  }
  if (!write) {
    copied += 1;
    if (copied <= 3) console.log(`  would copy  ${path.id}  →  ${id}`);
    continue;
  }
  try {
    await copyPath(path.id, id, { profile: to });
    copied += 1;
    if (copied % 25 === 0) console.log(`  …${copied} copied`);
  } catch (err) {
    failed.push(`${path.id}: ${err.message}`);
  }
}

if (!write && copied > 3) console.log(`  …and ${copied - 3} more`);

console.log(
  `\n${write ? 'Copied' : 'Would copy'} ${copied}` +
    `${skipped ? `, skipped ${skipped} already there` : ''}` +
    `${failed.length ? `, ${failed.length} FAILED` : ''}`,
);
for (const f of failed) console.log(`  ✗ ${f}`);

if (write && copied) {
  console.log(
    `\n${target.name}'s listings will name no manufacturer until the details are on the ` +
      `profile — fill them in on the profile card, or runs are refused.`,
  );
}
process.exit(failed.length ? 1 : 0);
