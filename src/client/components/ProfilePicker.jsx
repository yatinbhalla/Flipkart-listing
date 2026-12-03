import React from 'react';

/**
 * Whose shop is being listed.
 *
 * Deliberately the first thing on the page and never a dropdown. Every other
 * control below it — the paths, the images, the Create draft button — belongs to
 * whichever profile is lit here, and a listing that goes into the wrong seller's
 * account cannot be taken back out of it. So all three are on screen at once, with
 * the active one unmistakable rather than collapsed behind a click.
 *
 * The dot is the one thing worth knowing before an overnight run: amber means this
 * profile is not ready — no Meesho login in .env, or no manufacturer details to put
 * on the listing — and the run would stop and wait for someone who has gone to bed.
 */
export default function ProfilePicker({ profiles, activeId, onSelect }) {
  if (!profiles?.length) return null;

  return (
    <div className="mb-4">
      <div className="mb-1 flex items-baseline gap-2">
        <h3 className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
          Listing for
        </h3>
        <span className="text-[11px] text-slate-400">
          {profiles.length} seller{profiles.length === 1 ? '' : 's'} · each with its own account and
          catalogue
        </span>
      </div>

      <div className="flex flex-wrap gap-2">
        {profiles.map((p) => {
          const active = p.id === activeId;
          const ready = p.sellerReady && p.credentials?.ready;
          return (
            <button
              key={p.id}
              type="button"
              onClick={() => onSelect(p.id)}
              className={`rounded-lg border px-3 py-2 text-left ${
                active
                  ? 'border-fk-blue bg-fk-blue/10 shadow-sm'
                  : 'border-slate-300 bg-white hover:bg-slate-50'
              }`}
            >
              <div className="flex items-center gap-1.5">
                {!ready && (
                  <span
                    className="h-1.5 w-1.5 shrink-0 rounded-full bg-amber-500"
                    title="Not ready to list — see the profile card below"
                  />
                )}
                <span
                  className={`text-sm ${active ? 'font-semibold text-fk-ink' : 'text-slate-700'}`}
                >
                  {p.name}
                </span>
              </div>
              <div className="mt-0.5 text-[11px] text-slate-500">
                {p.business ? `${p.business} · ` : ''}
                {p.paths} path{p.paths === 1 ? '' : 's'}
                {p.archived ? ` · ${p.archived} archived` : ''}
              </div>
              <div className="text-[10px] uppercase tracking-wide text-slate-400">
                {p.storefronts.join(' · ')}
              </div>
            </button>
          );
        })}
      </div>
    </div>
  );
}
