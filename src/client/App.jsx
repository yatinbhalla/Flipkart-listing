import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useWebSocket } from './hooks/useWebSocket.js';
import LiveLog from './components/LiveLog.jsx';
import SharedImages from './components/SharedImages.jsx';
import RunPanel from './components/RunPanel.jsx';
import CopyPanel from './components/CopyPanel.jsx';
import SavedImagesBadge from './components/SavedImagesBadge.jsx';
import PathPicker from './components/PathPicker.jsx';
import ProductPicker from './components/ProductPicker.jsx';
import ArchivedPaths from './components/ArchivedPaths.jsx';
import QueuePanel from './components/QueuePanel.jsx';
import RunReport from './components/RunReport.jsx';
import RunProgress from './components/RunProgress.jsx';
import TroublePanel from './components/TroublePanel.jsx';
import ProfilePicker from './components/ProfilePicker.jsx';
import ProfilePanel from './components/ProfilePanel.jsx';

/**
 * Which seller the page is working for, remembered across reloads.
 *
 * In localStorage rather than in the URL or in memory: the seller works through one
 * relative's catalogue for an evening, and having the page come back to Yatin's 131
 * paths after every refresh would be both annoying and dangerous — the storefront
 * buttons and the Create draft button would quietly be about someone else.
 */
const STORED_PROFILE = 'listonce.profile';

/** A fixed reading order, so the Tab status blocks do not swap places between runs. */
const STOREFRONTS = ['flipkart', 'shopsy', 'meesho'];
const LABEL = { flipkart: 'Flipkart', shopsy: 'Shopsy', meesho: 'Meesho' };

export default function App() {
  const { lines, events, tabs, clear } = useWebSocket();
  const [profiles, setProfiles] = useState([]);
  const [profileId, setProfileId] = useState(
    () => window.localStorage.getItem(STORED_PROFILE) || 'yatin-fabrico',
  );
  const [paths, setPaths] = useState([]);
  // Whose catalogue the page is meant to be showing, readable without waiting for a
  // render. Two fetches can be in the air at once — clicking a seller in the picker
  // also focuses the window, which starts a refresh of its own — and the slower one
  // used to land last and win. The ref is the referee: a reply for a profile that is
  // no longer this one is dropped.
  const wanted = useRef(profileId);
  const [selectedId, setSelectedId] = useState(null);
  const [running, setRunning] = useState(false);
  const [queue, setQueue] = useState([]);
  // Which path the run in progress belongs to. Worth a line of its own after a
  // refresh, when the page has no idea what it walked in on and the selected path
  // is usually not the one listing.
  const [runningPath, setRunningPath] = useState('');
  // What the last stretch of listing did: every run of it, each with its own
  // storefronts. Outlives the runs on purpose — the question it answers is asked
  // once the night is over, and for a queue of five paths the answer is five rows,
  // not the one that happened to go last.
  const [runs, setRuns] = useState([]);
  /**
   * How far each storefront has got, one row per storefront.
   *
   * A run lists on Flipkart and Meesho at the same time, in two browsers, so there
   * is no single "listing 7 of 30" to show: the two batches interleave. Each keeps
   * its own row, and the overall figure below is the sum of them — which is what
   * the panels that were written before any of this still read.
   */
  const [lanes, setLanes] = useState([]);

  useEffect(() => { refresh(); }, []);

  // Path configs change on disk outside the app — a path recorded, a field map
  // added — and the list is otherwise fetched only at mount. A tab left open then
  // shows stale data indefinitely, which reads as the app being wrong about a path
  // rather than merely out of date. Re-fetching on focus costs one request when the
  // seller comes back to the window.
  // Reads the profile from the ref rather than the closure: with an empty dependency
  // list this listener keeps the first render's refresh, whose profile is whichever
  // one the page opened on, and it would quietly re-fetch that seller's catalogue
  // into another seller's page every time the window regained focus.
  useEffect(() => {
    const onFocus = () => refresh(wanted.current);
    window.addEventListener('focus', onFocus);
    return () => window.removeEventListener('focus', onFocus);
  }, []);

  /**
   * Runs that have already reported in.
   *
   * The page hears run-finished and item-done as two separate effects, and when
   * both land in one render React runs them in the order they are written here —
   * so a run's last listing could arrive after its own ending and raise the very
   * bar that ending had just taken down, a ghost reading "starting…" against a
   * total of nothing. A run that has said it is over is not heard from again.
   */
  const finishedRuns = useRef(new Set());

  // The server announces run-finished over the socket so the button re-enables
  // even if the run ended in an error.
  useEffect(() => {
    const end = events['run-finished'];
    if (!end) return;
    if (end.runId) finishedRuns.current.add(end.runId);
    // One run ending no longer means the machine is idle: the other browser may be
    // halfway through a different path. The server counts what is still listing,
    // because only it knows — the page hears the two runs as one stream.
    if (!end.stillRunning) {
      setRunning(false);
      setRunningPath('');
    }
    // This run's bars go; another lane's stay. Dropped here as well as on the
    // server so the page does not keep a finished storefront's bar until its next
    // message arrives.
    if (end.storefronts?.length) {
      setLanes((rows) =>
        rows.filter(
          (r) =>
            !end.storefronts.includes(r.storefront) ||
            // Unless that storefront has already moved on to the next path: the bar
            // on screen is then the new run's, not this one's.
            (end.runId && r.runId && r.runId !== end.runId),
        ),
      );
    }
    // The server stamps the whole chain onto the event, so a queue that is still
    // draining shows every path finished so far and adds to it rather than replacing
    // what is there.
    if (end.batch?.length) setRuns(end.batch);
    else if (end.report?.length) {
      setRuns([{ at: new Date().toISOString(), pathName: end.pathName || '', report: end.report }]);
    }
  }, [events['run-finished']]);

  /**
   * What the server says is going on, sent the moment the socket connects.
   *
   * This is what a refresh needs. The page used to come up believing nothing was
   * running, because running was only ever learnt from events as they happened and
   * a reload hears none of the ones before it — so a batch could be an hour into
   * listing with the page offering a Create draft button the server would refuse,
   * no progress and no way to stop. It fixes a second tab for the same reason.
   */
  useEffect(() => {
    const state = events['run-state'];
    if (!state) return;
    setRunning(state.running);
    setRunningPath(state.running ? state.pathName || '' : '');
    if (state.batch?.length) setRuns(state.batch);
    else if (state.lastRun?.report?.length) setRuns([state.lastRun]);
    // Whole, not merged: the server knows which browsers are listing and the page
    // has just learnt it is behind.
    setLanes(state.lanes || []);
  }, [events['run-state']]);

  // A queued run starts on the server's own initiative, so the page is told rather
  // than knowing: without this the panel would offer a Create draft button during a
  // run nobody here started, and the 409 would be the first anyone heard of it.
  useEffect(() => {
    if (!events['run-started']) return;
    setRunning(true);
    setRunningPath(events['run-started'].pathName || '');
    // The report of the stretch before this one is deliberately left up. It is
    // dated, the server keeps it for exactly as long, and a page opened during the
    // first run of a new chain would otherwise have nothing to show for last night.
    // It is replaced wholesale by this chain's own report when the first run of it
    // finishes.
  }, [events['run-started']]);

  useEffect(() => {
    if (events.queue) setQueue(events.queue.jobs);
  }, [events.queue]);

  useEffect(() => {
    const start = events['batch-start'];
    if (!start) return;
    if (start.runId && finishedRuns.current.has(start.runId)) return;
    const where = start.storefront || 'run';
    const fresh = {
      storefront: where,
      runId: start.runId || '',
      pathName: start.pathName || '',
      total: start.total,
      completed: 0,
      ok: 0,
      failed: 0,
    };
    // In place, not appended: the rows are bars on screen, and a row that jumped to
    // the bottom on every tick would have the two storefronts swapping places all
    // run long.
    setLanes((rows) =>
      rows.some((r) => r.storefront === where)
        ? rows.map((r) => (r.storefront === where ? fresh : r))
        : [...rows, fresh],
    );
  }, [events['batch-start']]);

  // Each item-done tick advances its own storefront's bar; a failed listing does not
  // stop the batch, and neither storefront's trouble shows up in the other's row.
  useEffect(() => {
    const item = events['item-done'];
    if (!item) return;
    if (item.runId && finishedRuns.current.has(item.runId)) return;
    const where = item.storefront || 'run';
    const tick = (row) => ({
      ...row,
      completed: row.completed + 1,
      ok: row.ok + (item.ok ? 1 : 0),
      failed: row.failed + (item.ok ? 0 : 1),
    });
    setLanes((rows) =>
      rows.some((r) => r.storefront === where)
        ? rows.map((r) => (r.storefront === where ? tick(r) : r))
        : // A storefront whose batch-start this page missed still counts its work.
          [
            ...rows,
            tick({
              storefront: where,
              runId: item.runId || '',
              pathName: item.pathName || '',
              total: 0,
              completed: 0,
              ok: 0,
              failed: 0,
            }),
          ],
    );
  }, [events['item-done']]);

  // One run, one overall figure: the lanes added up.
  const progress = useMemo(
    () =>
      lanes.reduce(
        (sum, lane) => ({
          total: sum.total + lane.total,
          completed: sum.completed + lane.completed,
          ok: sum.ok + lane.ok,
          failed: sum.failed + lane.failed,
        }),
        { total: 0, completed: 0, ok: 0, failed: 0 },
      ),
    [lanes],
  );

  async function refresh(forProfile = profileId) {
    // Only this seller's catalogue. The server filters rather than the client, so a
    // path belonging to someone else is never in the page to be picked by accident.
    const res = await fetch(`/api/paths?profile=${encodeURIComponent(forProfile)}`);
    const data = await res.json();
    // Someone else's catalogue arriving late. Dropped rather than merged: showing it
    // would put another seller's paths under this profile's name, next to a Create
    // draft button that lists into this profile's account.
    if (forProfile !== wanted.current) return;
    setPaths(data);
    fetch('/api/profiles')
      .then((r) => r.json())
      .then((list) => setProfiles(Array.isArray(list) ? list : []))
      .catch(() => {});
    // The queue is the server's, so a reloaded page picks up what is already in it.
    fetch('/api/run/queue')
      .then((r) => r.json())
      .then((jobs) => setQueue(Array.isArray(jobs) ? jobs : []))
      .catch(() => {});
    // Belt and braces with the socket's run-state: this answers even if the socket
    // has not come up yet, and re-checks whenever the window is focused again.
    fetch('/api/run/status')
      .then((r) => r.json())
      .then((state) => {
        setRunning(Boolean(state.running));
        setRunningPath(state.running ? state.pathName || '' : '');
        if (state.batch?.length) setRuns(state.batch);
        else if (state.lastRun?.report?.length) setRuns([state.lastRun]);
        setLanes(state.lanes || []);
      })
      .catch(() => {});
    // Functional update, because refresh runs from a listener whose closure holds
    // whatever selectedId was when it was registered. Reading the state variable
    // here would see `null` forever and reset the seller's choice to the first
    // path every time the window regained focus.
    //
    // Kept only if it is one of THESE paths. "Whatever was chosen before, if
    // anything" was enough while there was one catalogue; with three it meant a
    // switch of profile could leave the page holding an id belonging to another
    // seller — which renders as "no paths yet" above a picker listing 131 of them.
    const live = data.filter((p) => !p.archived);
    setSelectedId((current) =>
      live.some((p) => p.id === current) ? current : live.length ? live[0].id : null,
    );
  }

  const profile = profiles.find((p) => p.id === profileId) || null;

  /**
   * Switch seller.
   *
   * The selection is dropped first, not after the fetch: for the moment between the
   * two, `paths` still holds the previous seller's catalogue, and a selected path
   * from it would be rendered under the new profile's name — with a Create draft
   * button that would list it into the wrong account if it were quick enough.
   */
  function switchProfile(id) {
    if (id === profileId) return;
    // Before anything async: this is what makes a reply already in flight for the
    // previous seller recognisable as stale.
    wanted.current = id;
    window.localStorage.setItem(STORED_PROFILE, id);
    setProfileId(id);
    setSelectedId(null);
    setPaths([]);
    refresh(id);
  }

  const selected = paths.find((p) => p.id === selectedId);

  // A path is a "variation" when it carries more than one variant row — that is
  // exactly what makes it list as a multi-variant listing rather than a plain one.
  // Derived rather than flagged in config, so a path that gains or loses variants
  // moves rows on its own.
  // Archived paths are out of stock. They stay in `paths` so the drawer can list
  // them and so a selected one still resolves, but everything that leads to a
  // listing — the three pickers, the By-product arithmetic — sees only the live
  // ones. A product you do not have is not a product you are failing to list.
  const live = paths.filter((p) => !p.archived);
  const archived = paths.filter((p) => p.archived);
  const singlePaths = live.filter((p) => (p.variants?.length ?? 1) <= 1);
  const variationPaths = live.filter((p) => (p.variants?.length ?? 1) > 1);

  async function setArchived(id, value) {
    const res = await fetch(`/api/paths/${id}/archive`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ archived: value }),
    });
    if (!res.ok) return;
    const updated = await res.json();
    setPaths((prev) => prev.map((p) => (p.id === updated.id ? updated : p)));
    // Don't leave the panels sitting on something that can no longer be listed.
    if (value && id === selectedId) {
      const next = live.find((p) => p.id !== id);
      setSelectedId(next ? next.id : null);
    }
  }

  return (
    <div className="mx-auto max-w-5xl px-6 py-8">
      <header className="mb-6 flex flex-wrap items-start gap-3">
        {/* The same mark as the tab icon, inline so the two cannot drift apart. */}
        <svg viewBox="0 0 64 64" className="h-9 w-9 shrink-0" role="img" aria-label="ListOnce">
          <rect width="64" height="64" rx="14" fill="#1E293B" />
          <rect x="6" y="21" width="22" height="22" rx="6" fill="#F59E0B" />
          <g fill="#E2E8F0">
            <rect x="37" y="8" width="21" height="21" rx="6" />
            <rect x="37" y="35" width="21" height="21" rx="6" />
          </g>
        </svg>
        <div>
          <h1 className="text-xl font-bold text-fk-ink">ListOnce</h1>
          <p className="text-xs text-slate-500">
            One set of images and copy, listed across Flipkart, Shopsy and Meesho.
          </p>
        </div>

        {/* Pinned top-right so the selected path's own photos are always in view
            while picking a Front View — the paths differ only by print. */}
        <div className="ml-auto">
          <SavedImagesBadge path={selected} />
        </div>
      </header>

      {/* Two rows rather than one list of 117. A product and its variation path read
          almost identically by name — "Kitchen Apron" and "Kitchen Apron variation" —
          so the split is by what they actually are: one listing, or one listing
          carrying several variants. Searching stays inside the row you type in. */}
      <ProfilePicker profiles={profiles} activeId={profileId} onSelect={switchProfile} />
      <ProfilePanel profile={profile} onSaved={() => refresh()} />

      <ArchivedPaths
        paths={archived}
        selectedId={selectedId}
        onSelect={setSelectedId}
        onRestore={(id) => setArchived(id, false)}
      />

      {live.length > 1 && (
        <div className="mb-4">
          {/* Before "which path", the question is "what am I listing today". This row
              answers that: pick a product and every path that makes it up is there,
              largest first, with the arithmetic that says whether they add up to all
              of it. */}
          <ProductPicker paths={live} selectedId={selectedId} onSelect={setSelectedId} />
          {singlePaths.length > 0 && (
            <PathPicker
              label="Single product"
              hint="paths · one listing each"
              paths={singlePaths}
              selectedId={selectedId}
              onSelect={setSelectedId}
            />
          )}
          {variationPaths.length > 0 && (
            <PathPicker
              label="Variation"
              hint="paths · several variants in one listing"
              paths={variationPaths}
              selectedId={selectedId}
              onSelect={setSelectedId}
            />
          )}
        </div>
      )}

      {!selected && (
        <p className="text-sm text-slate-500">
          {profile
            ? `No paths for ${profile.name} yet. Add one, or copy a product across from another profile.`
            : 'No paths yet.'}
        </p>
      )}

      {selected && (
        <div className="grid gap-5 lg:grid-cols-[1fr_20rem]">
          <div className="space-y-4">
            <div className="rounded-xl border border-slate-200 bg-white p-4">
              <div className="flex items-start gap-3">
                <div className="min-w-0">
                  <h2 className="text-sm font-semibold">{selected.name}</h2>
                  <p className="mt-1 text-xs text-slate-500">
                    {selected.vertical} · {selected.brand} · {selected.variants.length} variant(s)
                  </p>
                </div>
                {/* Archiving is reversible and destroys nothing, so it asks for no
                    confirmation — the Archived drawer above is one click away. */}
                <button
                  type="button"
                  onClick={() => setArchived(selected.id, !selected.archived)}
                  className="ml-auto shrink-0 rounded border border-slate-300 px-2 py-1 text-[11px] font-medium text-slate-600 hover:bg-slate-50"
                  title={
                    selected.archived
                      ? 'Back in stock — put this path back in the pickers'
                      : 'Out of stock — shelve this path without deleting anything'
                  }
                >
                  {selected.archived ? 'Restore' : 'Archive'}
                </button>
              </div>

              {selected.archived && (
                <p className="mt-3 rounded border border-amber-200 bg-amber-50 px-2 py-1.5 text-[11px] text-amber-800">
                  Archived as out of stock
                  {selected.archivedAt
                    ? ` on ${new Date(selected.archivedAt).toLocaleDateString()}`
                    : ''}
                  . The copy, the images and the SKU pattern are all still here — Restore
                  puts it back in the pickers. Runs are refused while it is archived.
                </p>
              )}
            </div>

            <CopyPanel
              path={selected}
              running={running}
              onSaved={(updated) =>
                setPaths((prev) => prev.map((p) => (p.id === updated.id ? updated : p)))
              }
            />

            {!selected.archived && (
              <RunPanel
                path={selected}
                profile={profile}
                running={running}
                runningPath={runningPath}
                progress={progress}
                onStarted={() => setRunning(true)}
              />
            )}
          </div>

          <aside className="space-y-4">
            <RunProgress running={running} pathName={runningPath} progress={progress} lanes={lanes} />
            <RunReport runs={runs} running={running} onDismiss={() => setRuns([])} />
            <QueuePanel
              jobs={queue}
              onRemove={(id) =>
                fetch(`/api/run/queue/${id}`, { method: 'DELETE' }).catch(() => {})
              }
            />
            <SharedImages
              path={selected}
              onSaved={(updated) =>
                setPaths((prev) => prev.map((p) => (p.id === updated.id ? updated : p)))
              }
            />
            {/* Under the log, because it is the log's slow half: the same night, read
                in the morning instead of as it happens. */}
            <TroublePanel nudge={events.trouble?.at || 0} />
            <LiveLog lines={lines} onClear={clear} />
            {/* Only while a run is going. These counts belong to the run that filled
                them, and Meesho runs never send them — so left up afterwards the
                panel reads as live progress of a listing that finished hours ago. */}
            {running && Object.keys(tabs).length > 0 && (
              <div className="rounded-xl border border-slate-200 bg-white p-4 text-xs">
                <h3 className="mb-2 text-sm font-semibold">Tab status</h3>
                {/* One block per storefront, named only when there is more than one:
                    with a single browser filling forms there is nothing to confuse it
                    with, and the panel reads as it always did. */}
                {STOREFRONTS.filter((f) => tabs[f]).map((front, n) => (
                  <div key={front} className={n ? 'mt-3 border-t border-slate-100 pt-2' : ''}>
                    {Object.keys(tabs).length > 1 && (
                      <div className="mb-1 font-semibold text-slate-600">{LABEL[front]}</div>
                    )}
                    {Object.entries(tabs[front].states).map(([name, s]) => (
                      <div key={name} className="flex justify-between py-0.5">
                        <span className="truncate pr-2 text-slate-600">{name}</span>
                        <span className={s.errors ? 'text-rose-600' : 'text-emerald-600'}>
                          {s.filled != null ? `${s.filled}/${s.total}` : '—'}
                          {s.errors ? ` · ${s.errors} err` : ' ✓'}
                        </span>
                      </div>
                    ))}
                  </div>
                ))}
              </div>
            )}
          </aside>
        </div>
      )}
    </div>
  );
}
