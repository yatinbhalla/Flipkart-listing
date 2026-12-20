/**
 * The trouble log: what went wrong overnight, and whether the app got over it.
 *
 * The run log already says everything, which is the problem — a night is four
 * thousand lines and the one that matters is somewhere in the middle. By morning
 * the seller knows only that some listings are missing, and the app has usually
 * fixed whatever it was and left no mark beyond a ⚠ three thousand lines up.
 *
 * So every interruption is written down here as well: what it was, which listing
 * and storefront it hit, the handful of log lines around it, a picture of the
 * screen where one can still be taken, and — filled in afterwards — whether the
 * run recovered or gave up on that listing.
 *
 * Two things follow from that, both of which the seller asked for. The errors
 * still worth fixing are the ones that say "given up". And an error the app
 * handles by itself is still visible, so "this keeps happening" becomes a count
 * rather than a feeling.
 *
 * Kept as one small JSON file rather than a database: it is read once at boot and
 * rewritten on change, a few hundred entries at most, and a file the seller can
 * open and read is worth more here than anything clever.
 */
import fs from 'node:fs/promises';
import path from 'node:path';

const DIR = 'data/trouble';
const FILE = path.join(DIR, 'journal.json');

/** Entries kept. Older ones fall off the end. */
const KEEP = 200;

/**
 * Entries that keep their picture.
 *
 * A screenshot of the Seller Hub form is a few hundred KB, and the pictures stop
 * being worth their disk long before the lines do: "this failed six weeks ago"
 * is a useful count, while the form it failed on is not.
 */
const KEEP_SHOTS = 60;

/** How long to allow for a screenshot. A stuck page must not hold up the run. */
const SHOT_TIMEOUT_MS = 15_000;

let journal = null;
let seq = 0;
let saving = Promise.resolve();

/**
 * Told whenever the journal changes, so the page can re-read it.
 *
 * A listener rather than an import: this module writes files and knows nothing
 * about sockets, and the alternative — reaching into the server from here — would
 * tie the trouble log to the one process that happens to have a page attached.
 */
let listener = null;
export const onChange = (fn) => {
  listener = fn;
};
const changed = () => {
  try {
    listener?.();
  } catch {
    // A page that is not listening is not a reason to lose the entry.
  }
};

/** Read the journal from disk. Safe to call repeatedly; only the first reads. */
async function open() {
  if (journal) return journal;
  try {
    const raw = await fs.readFile(FILE, 'utf8');
    const parsed = JSON.parse(raw);
    journal = Array.isArray(parsed) ? parsed : [];
  } catch {
    // Missing or unreadable: a fresh journal rather than a run that will not start.
    journal = [];
  }
  return journal;
}

/** Write it back, one write at a time, and never half a file. */
function save() {
  const snapshot = JSON.stringify(journal, null, 2);
  saving = saving
    .then(async () => {
      await fs.mkdir(DIR, { recursive: true });
      const tmp = `${FILE}.tmp`;
      await fs.writeFile(tmp, snapshot, 'utf8');
      await fs.rename(tmp, FILE);
    })
    .catch(() => {});
  return saving;
}

/** Drop what is past keeping, and the pictures that are past being useful. */
async function prune() {
  const dropped = journal.length > KEEP ? journal.splice(0, journal.length - KEEP) : [];
  const stale = journal.slice(0, Math.max(0, journal.length - KEEP_SHOTS)).filter((e) => e.shot);
  for (const entry of [...dropped, ...stale]) {
    if (!entry.shot) continue;
    entry.shot = false;
    entry.shotNote = 'the picture was cleared to save space';
    await fs.rm(path.join(DIR, `${entry.id}.png`), { force: true }).catch(() => {});
  }
}

/**
 * Take a picture of what the run is looking at.
 *
 * Best-effort by nature. A crashed tab cannot be photographed at all — which is
 * the one case the seller has a photo of already, because Chromium's own error
 * page was still on screen when they came down in the morning — and a page stuck
 * mid-navigation may not answer in time. Either way the entry is still written;
 * it just says why there is no picture.
 */
async function capture(page, id) {
  if (!page?.screenshot) return { shot: false, shotNote: 'there was no page to photograph' };
  try {
    await fs.mkdir(DIR, { recursive: true });
    await page.screenshot({
      path: path.join(DIR, `${id}.png`),
      timeout: SHOT_TIMEOUT_MS,
      fullPage: false,
    });
    return { shot: true, shotNote: '' };
  } catch (err) {
    const why = /crash/i.test(String(err?.message))
      ? 'the tab had already died, so there was nothing left to photograph'
      : 'the page would not answer in time';
    return { shot: false, shotNote: why };
  }
}

/**
 * Write something down. Returns the entry's id, for settling it later.
 *
 * `page` is optional and is photographed if it is there. `lines` is the tail of
 * the run log, which is what makes an entry readable six weeks later.
 */
export async function note({
  kind = 'trouble',
  what = '',
  detail = '',
  storefront = '',
  profile = '',
  pathName = '',
  where = '',
  tries = 0,
  outcome = 'open',
  page = null,
  lines = [],
} = {}) {
  await open();
  const id = `${Date.now().toString(36)}${(seq++).toString(36)}`;
  const { shot, shotNote } = await capture(page, id);
  journal.push({
    id,
    at: new Date().toISOString(),
    kind,
    what,
    detail: String(detail || '').slice(0, 2000),
    storefront,
    profile,
    pathName,
    where,
    tries,
    outcome,
    shot,
    shotNote,
    lines: lines.slice(-12),
    handled: false,
  });
  await prune();
  await save();
  changed();
  return id;
}

/**
 * How it turned out.
 *
 * 'fixed' for an interruption the run got past by itself, 'given-up' for one that
 * cost the listing. The distinction is the whole point of the log: one is a count
 * to watch, the other is a job to do.
 */
export async function settle(id, outcome, { detail = '', tries } = {}) {
  if (!id) return;
  await open();
  const entry = journal.find((e) => e.id === id);
  if (!entry) return;
  entry.outcome = outcome;
  entry.settledAt = new Date().toISOString();
  if (detail) entry.detail = `${entry.detail}\n${detail}`.trim().slice(0, 2000);
  if (tries != null) entry.tries = tries;
  await save();
  changed();
}

/** Newest first, which is the order anyone reads this in. */
export async function entries() {
  await open();
  return [...journal].reverse();
}

/** The seller ticking one off: "I know about this one". */
export async function setHandled(id, handled = true) {
  await open();
  const entry = journal.find((e) => e.id === id);
  if (!entry) return null;
  entry.handled = Boolean(handled);
  await save();
  changed();
  return entry;
}

/** Forget one entry, picture and all. */
export async function forget(id) {
  await open();
  const at = journal.findIndex((e) => e.id === id);
  if (at < 0) return false;
  const [entry] = journal.splice(at, 1);
  if (entry.shot) await fs.rm(path.join(DIR, `${entry.id}.png`), { force: true }).catch(() => {});
  await save();
  changed();
  return true;
}

/** Forget the lot, or just the ones already ticked off. */
export async function clear({ handledOnly = false } = {}) {
  await open();
  const going = handledOnly ? journal.filter((e) => e.handled) : [...journal];
  for (const entry of going) {
    if (entry.shot) await fs.rm(path.join(DIR, `${entry.id}.png`), { force: true }).catch(() => {});
  }
  journal = handledOnly ? journal.filter((e) => !e.handled) : [];
  await save();
  changed();
  return going.length;
}

/** Where an entry's picture lives, if it has one. Ids are checked, not trusted. */
export async function shotPath(id) {
  await open();
  const entry = journal.find((e) => e.id === id);
  if (!entry?.shot || !/^[a-z0-9]+$/.test(id)) return null;
  return path.resolve(DIR, `${id}.png`);
}

/** For checks: start again from nothing. */
export function forgetEverything() {
  journal = [];
  seq = 0;
}
