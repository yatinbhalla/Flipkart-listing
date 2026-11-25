import React, { useState } from 'react';
import { skuPrefix } from '../pathLabel.js';

/**
 * The paths that are out of stock: shelved, not deleted.
 *
 * A path is months of work — copy for every variant, a pool of 30 wordings each, the
 * reused photographs, the Meesho mapping — so deleting one to stop listing it means
 * rebuilding all of that when the stock comes back. Archiving takes it out of the
 * pickers and out of the By-product arithmetic (a product you do not have is not a
 * product you are failing to list) and leaves everything else exactly where it was.
 *
 * Collapsed by default and silent when there is nothing in it: this is a drawer to
 * open on a restock, not something to read past every day.
 */
export default function ArchivedPaths({ paths, selectedId, onSelect, onRestore }) {
  const [open, setOpen] = useState(false);
  if (!paths.length) return null;

  return (
    <div className="mb-4 rounded-lg border border-slate-200 bg-slate-50">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="flex w-full items-baseline gap-2 px-3 py-1.5 text-left"
      >
        <span className="text-xs font-medium text-slate-600">Archived</span>
        <span className="text-[11px] text-slate-400">
          {paths.length} path{paths.length === 1 ? '' : 's'} · out of stock, not listed
        </span>
        <span className="ml-auto text-[11px] text-slate-500">{open ? 'Hide' : 'Show'}</span>
      </button>

      {open && (
        <ul className="border-t border-slate-200">
          {paths.map((path) => (
            <li key={path.id} className="border-b border-slate-200/60 last:border-0">
              <div
                className={`flex items-center gap-2 px-3 py-1.5 text-xs ${
                  path.id === selectedId ? 'bg-fk-blue/10' : ''
                }`}
              >
                <button
                  type="button"
                  onClick={() => onSelect(path.id)}
                  className="flex min-w-0 flex-1 items-baseline gap-2 text-left"
                >
                  <span className="shrink-0 font-mono text-[11px] text-slate-500">
                    {skuPrefix(path) || '—'}
                  </span>
                  <span className="truncate text-slate-500">{path.name}</span>
                </button>
                {path.archivedAt && (
                  <span className="shrink-0 text-[10px] text-slate-400">
                    {new Date(path.archivedAt).toLocaleDateString()}
                  </span>
                )}
                <button
                  type="button"
                  onClick={() => onRestore(path.id)}
                  className="shrink-0 rounded border border-slate-300 bg-white px-2 py-0.5 text-[11px] font-medium hover:bg-slate-50"
                >
                  Restore
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
