import React, { useState } from 'react';

const STORE_LABEL = { flipkart: 'Flipkart', shopsy: 'Shopsy', meesho: 'Meesho' };
// A fixed reading order. The rows arrive in the order the browsers finished, which
// differs from path to path now that each one works at its own pace — so the same
// three storefronts came out in a different order under every path.
const STORE_ORDER = ['flipkart', 'shopsy', 'meesho'];
const inOrder = (rows = []) =>
  [...rows].sort((a, b) => STORE_ORDER.indexOf(a.storefront) - STORE_ORDER.indexOf(b.storefront));

const totals = (runs) =>
  runs.reduce(
    (t, run) => {
      for (const r of run.report || []) {
        t.listed += r.listed;
        t.failed += r.failed;
      }
      if (run.error) t.refused += 1;
      return t;
    },
    { listed: 0, failed: 0, refused: 0 },
  );

/**
 * What the last stretch of listing actually did — every path, on every storefront.
 *
 * It began as one run's report, because a run was something you pressed a button for
 * and watched. Two things broke that. A run can list the same images on Flipkart,
 * then Shopsy, then Meesho, and each storefront counts from one, so the live progress
 * at the end described whichever went last — thirty listings on Flipkart and the
 * panel said five, because Shopsy had just done five. Then the queue made a night's
 * work several runs long, and the same panel answered for the last path only while
 * the four before it had scrolled out of the log.
 *
 * So this is the whole chain: each path that ran, what each storefront listed, what
 * it could not, and the paths that never started at all. It stays after the last run
 * ends and survives a reload, because the question it answers — did last night do
 * what I asked — is asked in the morning.
 */
export default function RunReport({ runs, running, onDismiss }) {
  // Which storefront of which run is expanded, keyed by both: two paths in one batch
  // both have a Meesho row, and keying by storefront alone opened them together.
  const [open, setOpen] = useState(null);
  const list = (Array.isArray(runs) ? runs : runs ? [runs] : []).filter(
    (run) => run?.report?.length || run?.error,
  );
  if (!list.length) return null;

  const { listed, failed, refused } = totals(list);
  const many = list.length > 1;

  return (
    <div className="rounded-xl border border-slate-200 bg-white p-4">
      <div className="mb-2 flex items-baseline gap-2">
        {/* "Last" is wrong while a browser is still working: with a queue, paths
            finish and land here all night, and the seller looking at 2am is
            reading tonight's list, not yesterday's. */}
        <h3 className="text-sm font-semibold">
          {running ? (many ? 'This batch' : 'This run') : many ? 'Last batch' : 'Last run'}
        </h3>
        <span
          className={`text-[11px] font-medium ${
            failed || refused ? 'text-amber-700' : 'text-emerald-700'
          }`}
        >
          {many && `${list.length} paths · `}
          {listed} listed
          {failed > 0 && ` · ${failed} failed`}
          {refused > 0 && ` · ${refused} never started`}
          {running && ' · still listing'}
        </span>
        <button
          type="button"
          onClick={onDismiss}
          className="ml-auto text-[11px] text-slate-400 underline hover:text-slate-600"
        >
          dismiss
        </button>
      </div>

      <ul className={many ? 'space-y-2' : 'space-y-1'}>
        {list.map((run, runIndex) => {
          const rows = inOrder(run.report);
          const body = (
            <ul className="space-y-1">
              {rows.map((r) => {
                const key = `${runIndex}:${r.storefront}`;
                return (
                  <li key={key} className="rounded border border-slate-100">
                    <button
                      type="button"
                      onClick={() => setOpen((cur) => (cur === key ? null : key))}
                      className="flex w-full items-baseline gap-2 px-2 py-1.5 text-left"
                    >
                      <span className="text-xs font-medium text-slate-700">
                        {STORE_LABEL[r.storefront] || r.storefront}
                      </span>
                      <span className="text-[11px] text-slate-500">
                        {r.listed} listed
                        {r.failed > 0 && <span className="text-rose-600"> · {r.failed} failed</span>}
                      </span>
                      {(r.items.length > 0 || r.errors.length > 0) && (
                        <span className="ml-auto text-[10px] text-slate-400">
                          {open === key ? 'hide' : 'show'}
                        </span>
                      )}
                    </button>

                    {open === key && (
                      <div className="border-t border-slate-100 px-2 py-1.5">
                        {r.items.map((text, i) => (
                          <div key={`i${i}`} className="text-[10px] leading-relaxed text-slate-500">
                            {text}
                          </div>
                        ))}
                        {r.errors.map((text, i) => (
                          <div key={`e${i}`} className="text-[10px] leading-relaxed text-rose-600">
                            {text}
                          </div>
                        ))}
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          );

          // One run reads as it always did — a path name and its storefronts. Several
          // are grouped, each path a block of its own, so the night reads top to
          // bottom in the order it happened.
          return (
            <li key={`${run.at || runIndex}-${run.pathName}`}>
              {(run.pathName || run.profileName) && (
                <div className="mb-1 flex items-baseline gap-2">
                  <span
                    className={`truncate ${
                      many ? 'text-xs font-medium text-slate-700' : 'text-[11px] text-slate-500'
                    }`}
                  >
                    {run.pathName}
                  </span>
                  {run.profileName && (
                    <span className="shrink-0 text-[10px] uppercase tracking-wide text-slate-400">
                      {run.profileName}
                    </span>
                  )}
                </div>
              )}

              {/* A path that never started. Shown in the report rather than left out
                  of it: a path missing from the morning's list reads as one that went
                  fine, and this is the single most useful line when it did not. */}
              {run.error && !rows.length ? (
                <p className="rounded border border-rose-100 bg-rose-50/60 px-2 py-1.5 text-[11px] text-rose-700">
                  did not run — {run.error}
                </p>
              ) : (
                body
              )}
            </li>
          );
        })}
      </ul>

      {/* A run can end part-way through its storefronts — stopped, or thrown out of.
          Saying which ones it reached is the difference between a short report and a
          wrong one. */}
      {list[list.length - 1]?.at && (
        <p className="mt-2 text-[10px] text-slate-400">
          {/* While a browser is still listing, nothing is finished: this is when
              the path above it landed here. */}
          {running ? 'last one in at ' : 'finished '}
          {new Date(list[list.length - 1].at).toLocaleString()}
          {!many &&
            list[0].report?.length > 0 &&
            ` · ${list[0].report.length} storefront${list[0].report.length === 1 ? '' : 's'}`}
        </p>
      )}
    </div>
  );
}
