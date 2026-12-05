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

  return { lines, events, clear: () => setLines([]) };
}
