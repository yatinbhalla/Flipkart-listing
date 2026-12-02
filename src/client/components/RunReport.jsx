import React, { useState } from 'react';

const STORE_LABEL = { flipkart: 'Flipkart', shopsy: 'Shopsy', meesho: 'Meesho' };

/**
 * What the run that just ended actually did, storefront by storefront.
 *
 * One run can list the same images on Flipkart, then Shopsy, then Meesho, and each
 * storefront counts its own listings from one — so the live progress at the end
 * describes whichever one went last. Thirty listings on Flipkart and the panel said
 * five, because Shopsy had just done five. This is the whole run: every storefront
 * it visited, what each one listed, and what each one could not.
 *
 * It stays after the run ends and survives a reload, because the question it answers
 * — did that hour do what I asked — is asked after the run, not during it.
 */
export default function RunReport({ run, onDismiss }) {
  const [open, setOpen] = useState(null); // storefront whose listings are expanded
  if (!run?.report?.length) return null;

  const listed = run.report.reduce((n, r) => n + r.listed, 0);
  const failed = run.report.reduce((n, r) => n + r.failed, 0);

  return (
    <div className="rounded-xl border border-slate-200 bg-white p-4">
      <div className="mb-2 flex items-baseline gap-2">
        <h3 className="text-sm font-semibold">Last run</h3>
        <span className={`text-[11px] font-medium ${failed ? 'text-amber-700' : 'text-emerald-700'}`}>
          {listed} listed{failed > 0 && ` · ${failed} failed`}
        </span>
        <button
          type="button"
          onClick={onDismiss}
          className="ml-auto text-[11px] text-slate-400 underline hover:text-slate-600"
        >
          dismiss
        </button>
      </div>

      {run.pathName && <p className="mb-2 truncate text-[11px] text-slate-500">{run.pathName}</p>}

      <ul className="space-y-1">
        {run.report.map((r) => (
          <li key={r.storefront} className="rounded border border-slate-100">
            <button
              type="button"
              onClick={() => setOpen((cur) => (cur === r.storefront ? null : r.storefront))}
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
                  {open === r.storefront ? 'hide' : 'show'}
                </span>
              )}
            </button>

            {open === r.storefront && (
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
        ))}
      </ul>

      {/* A run can end part-way through its storefronts — stopped, or thrown out of.
          Saying which ones it reached is the difference between a short report and a
          wrong one. */}
      {run.at && (
        <p className="mt-2 text-[10px] text-slate-400">
          finished {new Date(run.at).toLocaleString()} · {run.report.length} storefront
          {run.report.length === 1 ? '' : 's'}
        </p>
      )}
    </div>
  );
}
