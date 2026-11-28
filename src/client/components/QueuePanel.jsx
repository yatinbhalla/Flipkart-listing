import React from 'react';

/**
 * Runs waiting for the browser.
 *
 * Shown only when something is waiting: an empty panel every day to say nothing is
 * queued is a panel you stop reading. What each row has to answer is "is this the
 * job I set up?" — the path, how many listings, where they go, and whether they go
 * to QC, because that last one cannot be undone and is the one worth catching before
 * it starts rather than after.
 */
export default function QueuePanel({ jobs, onRemove }) {
  if (!jobs.length) return null;

  return (
    <div className="rounded-xl border border-slate-200 bg-white p-4">
      <div className="mb-2 flex items-baseline gap-2">
        <h3 className="text-sm font-semibold">Queue</h3>
        <span className="text-[11px] text-slate-400">
          {jobs.length} waiting · starts when the browser is free
        </span>
      </div>

      <ol className="space-y-1.5">
        {jobs.map((job, i) => (
          <li key={job.id} className="flex items-start gap-2 rounded border border-slate-100 p-2">
            <span className="mt-0.5 shrink-0 rounded bg-slate-100 px-1.5 text-[10px] font-medium text-slate-500">
              {i + 1}
            </span>
            <div className="min-w-0 flex-1">
              <div className="truncate text-xs text-slate-700">{job.pathName}</div>
              <div className="mt-0.5 text-[10px] text-slate-400">
                {job.listings} listing{job.listings === 1 ? '' : 's'} ·{' '}
                {job.storefronts.join(' + ')}
                {job.sendToQc && <span className="font-medium text-amber-700"> · to QC</span>}
              </div>
            </div>
            <button
              type="button"
              onClick={() => onRemove(job.id)}
              className="shrink-0 text-[11px] text-slate-400 underline hover:text-rose-600"
            >
              remove
            </button>
          </li>
        ))}
      </ol>

      <p className="mt-2 text-[10px] leading-relaxed text-slate-400">
        Held by the app, not the page — reloading keeps them. Restarting the server
        does not.
      </p>
    </div>
  );
}
