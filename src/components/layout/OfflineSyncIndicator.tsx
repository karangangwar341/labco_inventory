'use client';

import React, { useEffect, useRef, useState } from 'react';
import { useAuth } from '@/features/auth/auth.store';
import { useOfflineOutbox } from '@/lib/offline/use-offline-sync';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';

export function OfflineSyncIndicator() {
  const { user } = useAuth();
  const { isOnline, items, pendingCount, conflictCount, isSyncing, syncNow, discardItem } =
    useOfflineOutbox(user?.id);
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onOutside = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', onOutside);
    return () => document.removeEventListener('mousedown', onOutside);
  }, []);

  if (!user) return null;

  const totalQueued = pendingCount + conflictCount;
  const pillStyle = !isOnline
    ? 'border-amber-200 bg-amber-50 text-amber-800 hover:bg-amber-100'
    : conflictCount > 0
      ? 'border-rose-200 bg-rose-50 text-rose-800 hover:bg-rose-100'
      : totalQueued > 0
        ? 'border-blue-200 bg-blue-50 text-blue-700 hover:bg-blue-100'
        : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50';

  const dotColor = !isOnline
    ? 'bg-amber-500'
    : conflictCount > 0
      ? 'bg-rose-500'
      : totalQueued > 0
        ? 'bg-blue-500 animate-pulse'
        : 'bg-emerald-500';

  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-[11px] font-semibold transition-colors cursor-pointer ${pillStyle}`}
        title={isOnline ? 'Connection & Offline Sync Queue' : 'Offline Mode Active'}
      >
        <span className={`h-2 w-2 rounded-full ${dotColor}`} />
        <span className="hidden sm:inline">
          {!isOnline
            ? `Offline${totalQueued > 0 ? ` (${totalQueued})` : ''}`
            : isSyncing
              ? 'Syncing…'
              : conflictCount > 0
                ? `${conflictCount} Sync Issue`
                : pendingCount > 0
                  ? `${pendingCount} Pending`
                  : 'Online'}
        </span>
        {totalQueued > 0 && <span className="sm:hidden">{totalQueued}</span>}
      </button>

      {open && (
        <div className="animate-popover absolute right-0 z-50 mt-2 w-[min(22rem,calc(100vw-1rem))] rounded-xl border border-slate-200 bg-white p-3.5 text-xs shadow-xl sm:w-[360px] space-y-3">
          <div className="flex items-center justify-between border-b border-slate-100 pb-2">
            <div>
              <div className="font-semibold text-slate-900">
                {isOnline ? 'Connected · Sync Queue' : 'Offline Mode Active'}
              </div>
              <div className="text-[11px] text-slate-500">
                {isOnline
                  ? 'Queued drafts sync automatically.'
                  : 'Drafts save locally and sync when internet returns.'}
              </div>
            </div>
            {isOnline && totalQueued > 0 && (
              <Button
                variant="primary"
                size="sm"
                disabled={isSyncing}
                onClick={() => void syncNow(true)}
              >
                {isSyncing ? 'Syncing…' : 'Sync Now'}
              </Button>
            )}
          </div>

          {items.length === 0 ? (
            <p className="py-4 text-center text-slate-400">No offline drafts waiting to sync.</p>
          ) : (
            <ul className="divide-y divide-slate-100 max-h-64 overflow-y-auto">
              {items.map((item) => (
                <li key={item.id} className="py-2.5 space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-slate-800 truncate">{item.title}</span>
                    <Badge
                      variant={
                        item.status === 'CONFLICT'
                          ? 'danger'
                          : item.status === 'SYNCING'
                            ? 'primary'
                            : 'warning'
                      }
                      size="sm"
                    >
                      {item.status.toLowerCase()}
                    </Badge>
                  </div>
                  <div className="flex items-center justify-between text-[11px] text-slate-500">
                    <span>{new Date(item.createdAt).toLocaleTimeString()}</span>
                    <button
                      type="button"
                      onClick={() => void discardItem(item.id)}
                      className="text-rose-600 hover:underline cursor-pointer"
                    >
                      Remove
                    </button>
                  </div>
                  {item.lastError && (
                    <p className="text-[11px] text-rose-600 bg-rose-50 px-2 py-1 rounded">
                      {item.lastError}
                    </p>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
