/** Stands in for src/server/index.js: records what a run says instead of sending it. */
export const events = [];
export const broadcast = (message) => {
  events.push({ ...message, at: Date.now() });
};

let active = null;
let stopping = false;
export const getActiveRun = () => active;
export const setActiveRun = (v) => {
  active = v;
  stopping = false;
};
export const clearActiveRun = () => {
  active = null;
  stopping = false;
};
export const requestStop = () => {
  stopping = true;
};
export const isStopRequested = () => stopping;
export class RunStopped extends Error {
  constructor() {
    super('Run stopped.');
    this.name = 'RunStopped';
  }
}
export function throwIfStopped() {
  if (stopping) throw new RunStopped();
}
export const runStatus = () => ({ running: Boolean(active) });
