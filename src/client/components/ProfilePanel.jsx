import React, { useEffect, useState } from 'react';

const SELLER_FIELDS = [
  ['manufacturerName', 'Manufacturer name', 'As it should appear on the listing'],
  ['manufacturerAddress', 'Manufacturer address', 'Town or city is what Meesho asks for'],
  ['packerName', 'Packer name', 'Blank = same as manufacturer'],
  ['packerAddress', 'Packer address', 'Blank = same as manufacturer'],
];

/**
 * The details that go on this seller's listings, and whether they are ready to list.
 *
 * Every Meesho listing names a manufacturer and a packer. For the main profile those
 * come from each path, written when the path was built, so these boxes are empty and
 * are an override — filling one changes every listing that profile makes, which is
 * why it says so rather than looking like an ordinary form.
 *
 * For a profile whose paths were copied from someone else's there is nowhere else for
 * the details to come from: the copies deliberately carry none, so that one seller's
 * name and home address can never ride along on another's listing. Until these are
 * filled in, a run is refused — stated here, where it can be fixed, rather than at
 * the moment the run is started.
 */
export default function ProfilePanel({ profile, onSaved }) {
  const [form, setForm] = useState(profile?.seller || {});
  const [name, setName] = useState(profile?.name || '');
  const [business, setBusiness] = useState(profile?.business || '');
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState('');
  const [open, setOpen] = useState(false);

  // A switch of profile has to reload the boxes, or the previous seller's details sit
  // in the form and the next Save would write them to the wrong profile.
  useEffect(() => {
    setForm(profile?.seller || {});
    setName(profile?.name || '');
    setBusiness(profile?.business || '');
    setSaved(false);
    setError('');
    setOpen(false);
  }, [profile?.id]);

  if (!profile) return null;

  const needsSeller = !profile.sellerReady;
  const needsLogin = !profile.credentials?.ready;
  const wanted = needsSeller || needsLogin;

  async function save() {
    setBusy(true);
    setError('');
    try {
      const res = await fetch(`/api/profiles/${profile.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name, business, seller: form }),
      });
      const body = await res.json();
      if (!res.ok) throw new Error(body.error || 'Could not save.');
      setSaved(true);
      onSaved?.();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div
      className={`mb-4 rounded-xl border p-4 ${
        wanted ? 'border-amber-300 bg-amber-50/60' : 'border-slate-200 bg-white'
      }`}
    >
      <div className="flex flex-wrap items-baseline gap-2">
        <h3 className="text-sm font-semibold">{profile.name}</h3>
        <span className="text-[11px] text-slate-500">
          {profile.storefronts.join(' · ')}
          {profile.storefronts.length === 1 && ' only'}
        </span>
        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          className="ml-auto text-[11px] text-slate-500 underline hover:text-slate-700"
        >
          {open ? 'hide' : 'seller details'}
        </button>
      </div>

      {needsLogin && (
        <p className="mt-2 text-[11px] text-amber-800">
          No Meesho login for this profile yet. Put it in <code>.env</code> as{' '}
          <code>{profile.credentials.emailVar}</code> and{' '}
          <code>{profile.credentials.passwordVar}</code>, then restart the app. Without it a run
          opens the browser and waits for you to sign in by hand — five minutes, then it gives up.
        </p>
      )}
      {needsSeller && (
        <p className="mt-2 text-[11px] text-amber-800">
          No manufacturer details yet. Every Meesho listing has to name a manufacturer and a
          packer, and this profile's paths carry none — runs are refused until these are filled
          in.
        </p>
      )}
      {!wanted && !open && (
        <p className="mt-1 text-[11px] text-slate-500">
          Ready to list.{' '}
          {profile.seller?.manufacturerName
            ? `Listings say ${profile.seller.manufacturerName}, ${profile.seller.manufacturerAddress}.`
            : 'Each path carries its own manufacturer and packer details.'}
        </p>
      )}

      {(open || wanted) && (
        <div className="mt-3 space-y-2">
          <div className="grid gap-2 sm:grid-cols-2">
            <label className="block">
              <span className="text-[11px] font-medium text-slate-600">Seller name</span>
              <input
                value={name}
                onChange={(e) => setName(e.target.value)}
                className="mt-0.5 w-full rounded border border-slate-300 px-2 py-1 text-xs"
              />
            </label>
            <label className="block">
              <span className="text-[11px] font-medium text-slate-600">Business name</span>
              <input
                value={business}
                onChange={(e) => setBusiness(e.target.value)}
                placeholder="optional"
                className="mt-0.5 w-full rounded border border-slate-300 px-2 py-1 text-xs"
              />
            </label>
          </div>

          <div className="grid gap-2 sm:grid-cols-2">
            {SELLER_FIELDS.map(([key, label, hint]) => (
              <label key={key} className="block">
                <span className="text-[11px] font-medium text-slate-600">{label}</span>
                <input
                  value={form[key] || ''}
                  onChange={(e) => setForm((f) => ({ ...f, [key]: e.target.value }))}
                  placeholder={hint}
                  className="mt-0.5 w-full rounded border border-slate-300 px-2 py-1 text-xs"
                />
              </label>
            ))}
          </div>

          <p className="text-[10px] leading-relaxed text-slate-500">
            These override whatever a path carries. Leave them empty and each path's own
            manufacturer and packer details are used — which is how the main profile has always
            worked.
          </p>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={save}
              disabled={busy}
              className="rounded-lg bg-fk-blue px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-50"
            >
              {busy ? 'Saving…' : 'Save'}
            </button>
            {saved && <span className="text-[11px] text-emerald-700">Saved.</span>}
            {error && <span className="text-[11px] text-rose-600">{error}</span>}
          </div>
        </div>
      )}
    </div>
  );
}
