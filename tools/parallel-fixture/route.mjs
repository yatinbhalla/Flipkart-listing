/**
 * The Run panel's button, without a socket or an HTTP server.
 *
 * POST /api/run is where the browsers are reserved and given back, and that is
 * exactly the part the queue can trip over: a run that holds both browsers while
 * one of them finishes early and takes a queued path. Driving run() directly
 * skips the reservation and so skips the bug. This finds the route's own handler
 * on the router and calls it.
 */
import router from '../../src/server/routes/run.js';

const handler = router.stack.find(
  (layer) => layer.route?.path === '/' && layer.route?.methods?.post,
)?.route.stack[0].handle;

export async function routeRun(body) {
  if (!handler) throw new Error('POST / is no longer the first route on the run router');
  const res = {
    code: 200,
    payload: null,
    status(code) {
      this.code = code;
      return this;
    },
    json(payload) {
      this.payload = payload;
      return this;
    },
  };
  await handler({ body }, res, (err) => {
    if (err) throw err;
  });
  return res;
}
