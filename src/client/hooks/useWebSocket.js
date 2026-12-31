import { useEffect, useRef, useState } from 'react';

/** Lines carry the server's own time; one that does not is being heard live. */
const stamp = (line) => ({ ...line, at: line.at ? new Date(line.at) : new Date() });

/**
 * Live log feed from the server. Reconnects on drop so a server restart during a
 * long Playwright run doesn't leave the UI silently dead, and asks for what it
 * missed on every connect so a refresh is not an amnesia.
 */
export function useWebSocket() {
  const [lines, setLines] = useState([]);
  const [events, setEvents] = useState({});
  // Form-tab counts, a set per storefront. Kept apart from `events`, which holds one
  // message per event name: Flipkart fills its tabs, then Shopsy fills its own in the
  // same browser, and in a single slot the second simply replaced the first — leaving
  // counts on screen with nothing to say whose they were or that they had changed.
  const [tabs, setTabs] = useState({});
  const ref = useRef(null);

  useEffect(() => {
    let closed = false;

    function connect() {
      const proto = location.protocol === 'https:' ? 'wss' : 'ws';
      const ws = new WebSocket(`${proto}://${location.host}/ws`);
      ref.current = ws;

      ws.onmessage = (msg) => {
        const data = JSON.parse(msg.data);
        if (data.type === 'event') {
          setEvents((prev) => ({ ...prev, [data.event]: data }));
          if (data.event === 'tabs') {
            setTabs((prev) => {
              // Only this run's. A queued path picks up where the last left off, and
              // its predecessor's counts are not this path's progress.
              const mine = data.runId
                ? Object.fromEntries(
                    Object.entries(prev).filter(([, t]) => t.runId === data.runId),
                  )
                : prev;
              return {
                ...mine,
                [data.storefront || 'run']: { states: data.states, runId: data.runId },
              };
            });
          }
          // A new run starts from nothing, so last night's counts do not greet it.
          if (data.event === 'run-started') setTabs({});
          return;
        }
        // What the server said before this page was listening. Sent once, on
        // connect, so a refresh mid-run comes up with the run's own words in it
        // rather than "Nothing yet." — and a reconnect to a server that has
        // forgotten (it was restarted) leaves what is on screen alone.
        if (data.type === 'history') {
          setLines((prev) => (data.lines?.length ? data.lines.map(stamp) : prev));
          return;
        }
        setLines((prev) => [...prev.slice(-400), stamp(data)]);
      };

      ws.onclose = () => {
        if (!closed) setTimeout(connect, 1500);
      };
    }

    connect();
    return () => {
      closed = true;
      ref.current?.close();
    };
  }, []);

  return { lines, events, tabs, clear: () => setLines([]) };
}
