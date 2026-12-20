/** Stands in for src/server/index.js: records what a run says instead of sending it. */
export const events = [];
export const broadcast = (message) => {
  events.push({ ...message, at: Date.now() });
};

/** One run per browser, as in the real index.js: keyed by lane. */
const active = new Map();
export const getActiveRun = (lane) =>
  lane ? active.get(lane) || null : active.size ? [...active.values()][0] : null;
export const activeCount = () => active.size;
export const activeRuns = () => [...active.entries()].map(([lane, run]) => ({ lane, ...run }));
export const setActiveRun = (lane, v) => {
  active.set(lane, typeof v === 'string' ? { pathId: v } : v || {});
};
export const clearActiveRun = (lane, token) => {
  if (lane && token && active.get(lane)?.token !== token) return;
  if (lane) active.delete(lane);
  else active.clear();
};

let stoppedAt = 0;
export const requestStop = () => {
  stoppedAt = Date.now();
};
export const isStopRequested = (since = 0) => stoppedAt > since;
export const stopperFor = (since) => () => throwIfStopped(since);
export class RunStopped extends Error {
  constructor() {
    super('Run stopped.');
    this.name = 'RunStopped';
  }
}
export function throwIfStopped(since = 0) {
  if (stoppedAt > since) throw new RunStopped();
}
export const runStatus = () => ({ running: active.size > 0 });
/** The tail of the log, which the trouble log copies into each entry. */
export const recentLines = () => events.filter((e) => e.text).slice(-400);
/** Harnesses reset between scenarios; the real server never does. */
export const reset = () => {
  active.clear();
  stoppedAt = 0;
  events.length = 0;
};
