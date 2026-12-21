import React, { useEffect, useState } from 'react';

const STORE_LABEL = { flipkart: 'Flipkart', shopsy: 'Shopsy', meesho: 'Meesho' };

/** What each kind of trouble is, in the seller's words rather than the code's. */
const KIND = {
  crash: { word: 'Tab crashed', tone: 'bg-rose-50 text-rose-700 ring-rose-200' },
  stall: { word: 'Nothing happening', tone: 'bg-amber-50 text-amber-700 ring-amber-200' },
  house: { word: 'The machine', tone: 'bg-sky-50 text-sky-700 ring-sky-200' },
  refused: { word: 'Refused', tone: 'bg-rose-50 text-rose-700 ring-rose-200' },
  browser: { word: 'Could not start', tone: 'bg-rose-50 text-rose-700 ring-rose-200' },
  login: { word: 'Needed a sign-in', tone: 'bg-amber-50 text-amber-700 ring-amber-200' },
  listing: { word: 'This listing', tone: 'bg-slate-100 text-slate-700 ring-slate-200' },
  trouble: { word: 'Trouble', tone: 'bg-slate-100 text-slate-700 ring-slate-200' },
};

const OUTCOME = {
  fixed: { word: 'fixed itself', tone: 'text-emerald-600' },
  'given-up': { word: 'gave up', tone: 'text-rose-600' },
  open: { word: 'unfinished', tone: 'text-amber-600' },
};

const when = (iso) => {
  const d = new Date(iso);
  const day = d.toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
  const time = d.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
  return `${day}, ${time}`;
};

/**
 * Everything that went wrong, including what the app put right by itself.
 *
 * The run log says all of this already, which is exactly the trouble: a night is
 * four thousand lines and the one that matters is somewhere in the middle. By
 * morning the seller knew only that listings were missing — a crashed tab at 1am
 * that the app recovered from left a ⚠ nobody would ever scroll back to, and the
 * same crash happening every night for a week looked like nothing at all.
 *
 * So two questions get answered here, and they are different questions. What is
 * still broken — the entries that say "gave up", which are a job to do. And what
 * the app is coping with — the ones that say "fixed itself", which are a count to
 * watch. A picture comes with each where one could be taken, because "Length is
 * required" means nothing six hours later and a photograph of the form means
 * everything.
 */
export default function TroublePanel({ nudge = 0 }) {
  const [list, setList] = useState([]);
  const [all, setAll] = useState(false);
  const [shown, setShown] = useState(null);

  const read = () =>
    fetch('/api/trouble')
      .then((r) => (r.ok ? r.json() : { trouble: [] }))
      .then((d) => setList(Array.isArray(d.trouble) ? d.trouble : []))
      .catch(() => {});

  // At mount, and whenever the server says something was written down.
  useEffect(() => {
    read();
  }, [nudge]);

  if (!list.length) return null;

  const unfixed = list.filter((e) => e.outcome !== 'fixed' && !e.handled);
  const rows = all ? list : list.slice(0, 5);

  const act = async (id, path, method = 'POST', body) => {
    await fetch(`/api/trouble/${id}${path}`, {
      method,
      headers: body ? { 'Content-Type': 'application/json' } : undefined,
      body: body ? JSON.stringify(body) : undefined,
    }).catch(() => {});
    read();
  };

  return (
    <div className="rounded-xl border border-slate-200 bg-white p-4">
      <div className="mb-2 flex items-baseline gap-2">
        <h3 className="text-sm font-semibold">Trouble log</h3>
        <span className="text-xs text-slate-500">
          {unfixed.length
            ? `${unfixed.length} still to look at · ${list.length} in all`
            : `${list.length} noted, all handled`}
        </span>
        <button
          type="button"
          onClick={async () => {
            await fetch('/api/trouble', { method: 'DELETE' }).catch(() => {});
            read();
          }}
          className="ml-auto text-xs text-slate-400 hover:text-slate-600"
        >
          Clear
        </button>
      </div>

      <ul className="space-y-2">
        {rows.map((e) => {
          const kind = KIND[e.kind] || KIND.trouble;
          const outcome = OUTCOME[e.outcome] || OUTCOME.open;
          return (
            <li
              key={e.id}
              className={`rounded-lg border p-2 text-xs ${
                e.handled ? 'border-slate-100 bg-slate-50 opacity-70' : 'border-slate-200'
              }`}
            >
              <div className="flex flex-wrap items-center gap-1.5">
                <span className={`rounded px-1.5 py-0.5 text-[11px] ring-1 ${kind.tone}`}>
                  {kind.word}
                </span>
                <span className="text-slate-500">{when(e.at)}</span>
                {e.storefront && (
                  <span className="text-slate-600">
                    · {STORE_LABEL[e.storefront] || e.storefront}
                  </span>
                )}
                <span className={`ml-auto font-medium ${outcome.tone}`}>
                  {outcome.word}
                  {e.tries > 1 ? ` after ${e.tries} tries` : ''}
                </span>
              </div>

              <p className="mt-1 text-slate-700">
                {e.where ? `${e.where} — ` : ''}
                {e.what}
              </p>
              {e.pathName && <p className="text-slate-500">{e.pathName}</p>}
              {e.detail && (
                <p className="mt-1 truncate font-mono text-[11px] text-slate-500" title={e.detail}>
                  {e.detail.split('\n')[0]}
                </p>
              )}

              <div className="mt-1.5 flex items-center gap-3">
                {e.shot ? (
                  <button
                    type="button"
                    onClick={() => setShown(shown === e.id ? null : e.id)}
                    className="text-fk-blue hover:underline"
                  >
                    {shown === e.id ? 'Hide the screen' : 'See the screen'}
                  </button>
                ) : (
                  <span className="text-slate-400" title={e.shotNote}>
                    no picture
                  </span>
                )}
                {!e.handled && (
                  <button
                    type="button"
                    onClick={() => act(e.id, '/handled', 'POST', { handled: true })}
                    className="text-slate-500 hover:text-slate-700"
                  >
                    Looked at it
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => act(e.id, '', 'DELETE')}
                  className="ml-auto text-slate-400 hover:text-rose-600"
                >
                  Forget
                </button>
              </div>

              {shown === e.id && (
                <div className="mt-2">
                  {/* The full picture opens in its own tab: on the panel it is a
                      thumbnail of a 1280-wide form and nothing is legible. */}
                  <a href={`/api/trouble/${e.id}/shot`} target="_blank" rel="noreferrer">
                    <img
                      src={`/api/trouble/${e.id}/shot`}
                      alt={`The screen when ${e.what}`}
                      // Capped: a full-height form shot would push the rest of the
                      // column off the screen, and this is a thumbnail — the link
                      // opens the picture at its own size.
                      className="max-h-64 w-full rounded border border-slate-200 object-contain object-top"
                    />
                  </a>
                  {e.lines?.length > 0 && (
                    <pre className="mt-1 max-h-40 overflow-auto rounded bg-slate-900 p-2 text-[10px] leading-relaxed text-slate-200">
                      {e.lines.join('\n')}
                    </pre>
                  )}
                </div>
              )}
            </li>
          );
        })}
      </ul>

      {list.length > 5 && (
        <button
          type="button"
          onClick={() => setAll(!all)}
          className="mt-2 text-xs text-fk-blue hover:underline"
        >
          {all ? 'Show fewer' : `Show all ${list.length}`}
        </button>
      )}
    </div>
  );
}
