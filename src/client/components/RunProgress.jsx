import React from 'react';

/**
 * How far the run that is going has got — on the page, not only in the log.
 *
 * The numbers existed before this: the Run panel carried a bar, below the path's own
 * controls. But that panel is only on screen when a path is selected and not
 * archived, and it is the selected path's panel, not the running one's — so a run
 * started and then left alone, or a page opened on a different path, showed nothing
 * moving anywhere while an hour of listing went by. The only sign of life was the
 * Activity log, which says what just happened and not how much is left.
 *
 * Beside the Activity log instead, where someone watching a run is already looking,
 * and fed by the same numbers the server keeps: a page that reloads mid-run is told
 * them on connect, so this comes back with the run still in it rather than empty.
 */
const LABEL = { flipkart: 'Flipkart', shopsy: 'Shopsy', meesho: 'Meesho', run: 'Listing' };

export default function RunProgress({ running, pathName, progress, lanes = [] }) {
  if (!running) return null;

  const { total = 0, completed = 0, ok = 0, failed = 0 } = progress || {};
  const pct = total > 0 ? Math.min(100, Math.round((completed / total) * 100)) : 0;
  // One bar is right for one storefront; two storefronts listing at once need their
  // own, or the figure above is the only thing on screen and it says nothing about
  // which of them is behind.
  const perLane = lanes.length > 1 ? lanes : [];
  // The two browsers can be on different paths now: Meesho takes the next one from
  // the queue the moment it is free, while Flipkart is still on the one before it.
  // One name above both bars would then be the wrong name for one of them.
  const names = [...new Set(perLane.map((l) => l.pathName).filter(Boolean))];
  const together = names.length < 2;
  // Held for something only a person can do. Said at the top whether there is one
  // browser or two: with one, there are no per-lane rows to say it in, and this is
  // the thing the seller most needs to see on walking up to the machine.
  const held = lanes.filter((l) => l.waiting);

  return (
    <div className="rounded-xl border border-fk-blue/30 bg-fk-blue/5 p-4">
      <div className="mb-1 flex items-baseline gap-2">
        <h3 className="text-sm font-semibold">Listing now</h3>
        <span className="text-[11px] text-slate-500">
          {total > 0 ? (
            <>
              {/* The one in hand counts while a single storefront is listing. With
                  two there is one in hand on each, so the figure is what is done. */}
              {perLane.length ? completed : Math.min(completed + 1, total)} of {total}
            </>
          ) : (
            'starting…'
          )}
        </span>
        {(ok > 0 || failed > 0) && (
          <span className="ml-auto text-[11px] text-slate-500">
            {ok} ok
            {failed > 0 && <span className="text-rose-600"> · {failed} failed</span>}
          </span>
        )}
      </div>

      {together && (pathName || names[0]) && (
        <p className="mb-2 truncate text-[11px] text-slate-600">{names[0] || pathName}</p>
      )}

      {held.length > 0 && (
        <p className="mb-2 rounded-lg bg-amber-50 px-2 py-1.5 text-[11px] text-amber-800 ring-1 ring-amber-200">
          <strong>Waiting for you to sign in</strong>
          {held.length < lanes.length || lanes.length > 1
            ? ` — ${held.map((l) => LABEL[l.storefront] || l.storefront).join(' and ')}`
            : ''}
          . The browser window is open and waiting; nothing is being skipped, and the run
          carries on by itself the moment you are in.
        </p>
      )}

      <div className="h-1.5 overflow-hidden rounded-full bg-slate-200">
        <div
          className="h-full rounded-full bg-fk-blue transition-all duration-500"
          style={{ width: `${pct}%` }}
        />
      </div>

      {perLane.map((lane) => {
        const done = lane.total > 0 ? Math.min(100, Math.round((lane.completed / lane.total) * 100)) : 0;
        return (
          <div key={lane.storefront} className="mt-2">
            <div className="flex items-baseline gap-2 text-[11px] text-slate-600">
              <span className="font-medium">{LABEL[lane.storefront] || lane.storefront}</span>
              <span className="text-slate-500">
                {lane.total > 0 ? `${lane.completed} of ${lane.total}` : 'starting…'}
              </span>
              {lane.waiting && <span className="text-amber-700">· waiting for a sign-in</span>}
              {lane.failed > 0 && <span className="ml-auto text-rose-600">{lane.failed} failed</span>}
            </div>
            {!together && lane.pathName && (
              <div className="truncate text-[10px] text-slate-500">{lane.pathName}</div>
            )}
            <div className="mt-1 h-1 overflow-hidden rounded-full bg-slate-200">
              <div
                className="h-full rounded-full bg-fk-blue/70 transition-all duration-500"
                style={{ width: `${done}%` }}
              />
            </div>
          </div>
        );
      })}

      {perLane.length > 1 && (
        <p className="mt-2 text-[10px] text-slate-400">
          {together
            ? 'Both at once, in their own browser windows.'
            : 'Each browser is on its own path — whichever finishes first takes the next one.'}
        </p>
      )}

      {/* A run outlives the tab it was started from, and that is the whole point of
          it running overnight. Said here so a page opened on a path that is not the
          one listing does not read the bar as its own. */}
      <p className="mt-2 text-[10px] text-slate-400">
        Keeps going if this page is closed. Reopen it to see where the run has got to.
      </p>
    </div>
  );
}
