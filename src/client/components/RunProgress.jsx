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
export default function RunProgress({ running, pathName, progress }) {
  if (!running) return null;

  const { total = 0, completed = 0, ok = 0, failed = 0 } = progress || {};
  const pct = total > 0 ? Math.min(100, Math.round((completed / total) * 100)) : 0;

  return (
    <div className="rounded-xl border border-fk-blue/30 bg-fk-blue/5 p-4">
      <div className="mb-1 flex items-baseline gap-2">
        <h3 className="text-sm font-semibold">Listing now</h3>
        <span className="text-[11px] text-slate-500">
          {total > 0 ? (
            <>
              {Math.min(completed + 1, total)} of {total}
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

      {pathName && <p className="mb-2 truncate text-[11px] text-slate-600">{pathName}</p>}

      <div className="h-1.5 overflow-hidden rounded-full bg-slate-200">
        <div
          className="h-full rounded-full bg-fk-blue transition-all duration-500"
          style={{ width: `${pct}%` }}
        />
      </div>

      {/* A run outlives the tab it was started from, and that is the whole point of
          it running overnight. Said here so a page opened on a path that is not the
          one listing does not read the bar as its own. */}
      <p className="mt-2 text-[10px] text-slate-400">
        Keeps going if this page is closed. Reopen it to see where the run has got to.
      </p>
    </div>
  );
}
