/**
 * The trouble log, over HTTP.
 *
 * Reading is the point of it, so the list is plain JSON and the pictures are
 * served one id at a time. Deliberately not express.static over data/trouble: the
 * same reasoning as the path images, which are served per slot. These are
 * screenshots of a signed-in Seller Hub — SKUs, prices, the seller's own account —
 * and a directory handler serves whatever name it is given.
 */
import express from 'express';
import { entries, setHandled, forget, clear, shotPath } from '../../host/trouble.js';

const router = express.Router();

router.get('/', async (_req, res) => {
  const all = await entries();
  res.json({
    trouble: all,
    open: all.filter((e) => e.outcome === 'given-up' && !e.handled).length,
  });
});

router.get('/:id/shot', async (req, res) => {
  const file = await shotPath(req.params.id);
  if (!file) return res.status(404).json({ error: 'no picture for that one' });
  res.sendFile(file);
});

router.post('/:id/handled', async (req, res) => {
  const entry = await setHandled(req.params.id, req.body?.handled !== false);
  if (!entry) return res.status(404).json({ error: 'no such entry' });
  res.json(entry);
});

router.delete('/:id', async (req, res) => {
  const gone = await forget(req.params.id);
  res.json({ removed: gone ? 1 : 0 });
});

router.delete('/', async (req, res) => {
  const removed = await clear({ handledOnly: req.query.handled === 'true' });
  res.json({ removed });
});

export default router;
