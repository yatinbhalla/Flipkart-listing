import React, { useLayoutEffect, useRef } from 'react';

const TONE = {
  info: 'text-slate-600',
  success: 'text-emerald-600 font-medium',
  error: 'text-rose-600 font-medium',
};

/**
 * Which storefront said it, when two are listing at once.
 *
 * Only set while a run has more than one lane going, so an ordinary run's log reads
 * exactly as it did. Without it two batches share one column of "listing 7/30" and
 * neither line means anything.
 */
const TAG = { flipkart: 'FK', shopsy: 'SH', meesho: 'MS' };
const NAME = { flipkart: 'Flipkart', shopsy: 'Shopsy', meesho: 'Meesho' };
// A fixed reading order, so the boxes do not swap places between runs depending on
// which browser happened to say something first.
const ORDER = ['flipkart', 'shopsy', 'meesho'];

/**
 * Follow the end of the log, without stealing the page.
 *
 * Three things this is careful about. It scrolls the box, not the window: the old
 * scrollIntoView dragged the whole page down to the log on every line, which with
 * one box was merely rude and with three would be unusable. It only follows while
 * the box is already at the bottom, so scrolling up to read what went wrong at 2am
 * is not undone by the next line. And it works out where the box was by reading it
 * DURING the render, while the DOM still holds the previous lines — not from a
 * scroll event afterwards.
 *
 * That last one is the whole trick. Asking a scroll event where the box is races
 * the lines arriving: the pin fires, the browser queues the event, two more lines
 * land before it is delivered, and the handler sees a box a long way from the
 * bottom and concludes the seller scrolled away. The Flipkart column stopped
 * following after a few seconds and sat a thousand pixels behind its own newest
 * line for the rest of the run. Measuring before the update cannot race it.
 */
function useFollow() {
  const box = useRef(null);
  const el = box.current;
  const wasAtEnd = !el || el.scrollHeight - el.scrollTop - el.clientHeight < 24;

  useLayoutEffect(() => {
    if (box.current && wasAtEnd) box.current.scrollTop = box.current.scrollHeight;
  });

  return box;
}

/** One scrolling column of lines. `tagged` draws the FK/MS chip; a named box has no use for it. */
function Lines({ lines, tagged, height }) {
  const box = useFollow();

  return (
    <div
      ref={box}
      className={`${height} overflow-y-auto px-4 py-3 font-mono text-xs leading-relaxed`}
    >
      {lines.length === 0 && <p className="text-slate-400">Nothing yet.</p>}
      {lines.map((line, i) => (
        <div key={i} className={TONE[line.type] || TONE.info}>
          <span className="mr-2 text-slate-300">
            {line.at.toLocaleTimeString([], { hour12: false })}
          </span>
          {tagged && line.tag && (
            <span className="mr-1.5 rounded bg-slate-100 px-1 text-[10px] font-semibold text-slate-500">
              {TAG[line.tag] || line.tag}
            </span>
          )}
          {line.text}
        </div>
      ))}
    </div>
  );
}

/**
 * What the run is saying, as it says it.
 *
 * One column while one browser is listing. Two browsers filled that column with
 * two interleaved batches — "listing 7/30" twice over, four lines apart, each
 * belonging to a different storefront and a different path — and a two-letter tag
 * was never going to be enough to read a night of that. So each storefront gets a
 * box of its own, scrolling on its own, the moment there is more than one.
 *
 * Lines nobody owns — the queue, the keep-awake hold, a connection coming back —
 * keep a box at the bottom rather than being dropped or repeated in each.
 */
export default function LiveLog({ lines, onClear }) {
  const tags = [...new Set(lines.map((l) => l.tag).filter(Boolean))];
  const split = tags.length > 1;

  const header = (
    <div className="flex items-center justify-between border-b border-slate-100 px-4 py-2">
      <h3 className="text-sm font-semibold">Activity</h3>
      <button onClick={onClear} className="text-xs text-slate-400 hover:text-slate-700">
        clear
      </button>
    </div>
  );

  if (!split) {
    return (
      <div className="rounded-xl border border-slate-200 bg-white">
        {header}
        <Lines lines={lines} tagged height="h-72" />
      </div>
    );
  }

  const boxes = ORDER.filter((t) => tags.includes(t)).map((t) => ({
    key: t,
    title: NAME[t] || t,
    lines: lines.filter((l) => l.tag === t),
    height: 'h-44',
  }));
  const loose = lines.filter((l) => !l.tag);
  if (loose.length) {
    boxes.push({ key: 'rest', title: 'Everything else', lines: loose, height: 'h-24' });
  }

  return (
    <div className="rounded-xl border border-slate-200 bg-white">
      {header}
      {boxes.map((b, i) => (
        <div key={b.key} className={i ? 'border-t border-slate-100' : ''}>
          <div className="flex items-baseline gap-2 bg-slate-50/70 px-4 py-1">
            <span className="text-xs font-semibold text-slate-600">{b.title}</span>
            <span className="text-[10px] text-slate-400">{b.lines.length}</span>
          </div>
          <Lines lines={b.lines} height={b.height} />
        </div>
      ))}
    </div>
  );
}
