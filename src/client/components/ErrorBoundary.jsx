import React from 'react';

/**
 * Something in the page threw. Say so, instead of going white.
 *
 * React unmounts the whole tree when a render or an effect throws, so one bad line
 * takes the entire page with it — and a page that is merely blank looks like the app
 * failing to start rather than like a bug with a name. That is exactly how a stale
 * `setLastRun(null)`, left behind by a rename, showed itself: the page went blank the
 * moment a run started, every time, while the run itself carried on listing in the
 * background with nothing on screen to say so.
 *
 * The run is on the server and is not affected by any of this. The reload button is
 * safe to press, and the text is the thing worth copying into a bug report.
 */
export default class ErrorBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = { error: null };
  }

  static getDerivedStateFromError(error) {
    return { error };
  }

  componentDidCatch(error, info) {
    // Into the console as well, where the stack is readable.
    console.error('ListOnce crashed:', error, info?.componentStack);
  }

  render() {
    if (!this.state.error) return this.props.children;

    return (
      <div className="mx-auto max-w-2xl p-8">
        <div className="rounded-xl border border-rose-200 bg-rose-50 p-5">
          <h1 className="text-sm font-semibold text-rose-800">The page hit a bug.</h1>
          <p className="mt-1 text-xs text-rose-700">
            Any run that was going is still going — it runs on the server, not in this
            page, and closing or reloading this tab does not touch it.
          </p>
          <pre className="mt-3 overflow-x-auto whitespace-pre-wrap rounded bg-white/70 p-3 text-[11px] text-rose-900">
            {String(this.state.error?.stack || this.state.error)}
          </pre>
          <button
            type="button"
            onClick={() => window.location.reload()}
            className="mt-3 rounded-lg bg-fk-blue px-3 py-1.5 text-xs font-semibold text-white"
          >
            Reload the page
          </button>
        </div>
      </div>
    );
  }
}
