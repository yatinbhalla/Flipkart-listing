import express from 'express';
import { listProfiles, getProfile, updateProfile, meeshoAccount } from '../profiles.js';
import { listPaths } from '../store.js';

const router = express.Router();

/**
 * The profiles, with enough about each for the picker to be honest.
 *
 * `credentials` says whether the Meesho login for this profile is actually in .env.
 * It reports only presence — never the email, never the password — because the one
 * question the seller needs answered before starting an overnight run is "will this
 * one be able to sign in", and the only alternative is finding out at midnight.
 */
router.get('/', async (_req, res) => {
  const profiles = await listProfiles();
  const all = await listPaths();
  res.json(
    profiles.map((p) => {
      const account = meeshoAccount(p);
      const mine = all.filter((c) => c.profile === p.id);
      return {
        ...p,
        paths: mine.length,
        archived: mine.filter((c) => c.archived).length,
        credentials: {
          emailVar: account.emailVar,
          passwordVar: account.passwordVar,
          ready: Boolean(process.env[account.emailVar] && process.env[account.passwordVar]),
        },
        /**
         * Can this profile actually list?
         *
         * Not simply "has the profile got seller details". The main profile has
         * none and never needed any: each of its 131 paths carries Yatin's
         * manufacturer and packer details from the day it was built, and the
         * profile field is only an override. A copied path carries none, so for
         * those profiles the details have to be on the profile itself.
         *
         * So the question is whether every path of theirs can name a manufacturer
         * from somewhere — which is the same question a run asks before it starts.
         */
        sellerReady:
          Boolean(p.seller?.manufacturerName && p.seller?.manufacturerAddress) ||
          (mine.length > 0 &&
            mine.every((c) => c.meesho?.manufacturerName && c.meesho?.manufacturerAddress)),
      };
    }),
  );
});

router.patch('/:id', async (req, res) => {
  const updated = await updateProfile(req.params.id, req.body || {});
  if (!updated) return res.status(404).json({ error: 'No such profile.' });
  res.json(updated);
});

router.get('/:id', async (req, res) => {
  const profile = await getProfile(req.params.id);
  if (!profile) return res.status(404).json({ error: 'No such profile.' });
  res.json(profile);
});

export default router;
