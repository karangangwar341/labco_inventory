'use client';

import React, { useEffect, useRef, useState } from 'react';
import { useAuth } from '@/features/auth/auth.store';
import { useOfflineOutbox } from '@/lib/offline/use-offline-sync';
import type { OfflineActionKind } from '@/lib/offline/offline-db';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { AnimatedCheckmark } from '@/components/feedback/StepCompleteBanner';

const KIND_LABELS: Record<OfflineActionKind, string> = {
  PROCESS_LOG: 'Daily Process Log',
  DEPARTMENT_ISSUE_BATCH: 'Department Issue',
  STOCK_REQUEST: 'Stock Request',
  STAFF_WORK_LOG: 'Daily Work Log',
};

export function OfflineSyncIndicator() {
  const { user } = useAuth();
  const {
    isOnline,
    items,
    pendingCount,
    conflictCount,
    isSyncing,
    justSynced,
    lastSyncedAt,
    syncNow,
    discardItem,
  } = useOfflineOutbox(user?.id);
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onOutside = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onOutside);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onOutside);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, []);

  if (!user) return null;

  const totalQueued = pendingCount + conflictCount;

  const pillStyle = !isOnline
    ? 'border-amber-200 bg-amber-50 text-amber-800 hover:bg-amber-100'
    : conflictCount > 0
      ? 'border-rose-200 bg-rose-50 text-rose-800 hover:bg-rose-100'
      : justSynced
        ? 'border-emerald-200 bg-emerald-50 text-emerald-800 hover:bg-emerald-100'
        : totalQueued > 0
          ? 'border-blue-200 bg-blue-50 text-blue-700 hover:bg-blue-100'
          : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50';

  const dotColor = !isOnline
    ? 'bg-amber-500'
    : conflictCount > 0
      ? 'bg-rose-500'
      : justSynced
        ? 'bg-emerald-500'
        : totalQueued > 0
          ? 'bg-blue-500 animate-pulse'
          : 'bg-emerald-500';

  const statusLabel = !isOnline
    ? `Offline${totalQueued > 0 ? ` (${totalQueued})` : ''}`
    : isSyncing
      ? 'Syncing…'
      : justSynced
        ? 'Synced'
        : conflictCount > 0
          ? `${conflictCount} Issue${conflictCount === 1 ? '' : 's'}`
          : pendingCount > 0
            ? `${pendingCount} Pending`
            : 'Online';

  return (
    <div ref={ref} className="relative flex items-center gap-1">
      <button
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        aria-expanded={open}
        aria-haspopup="true"
        aria-label={`Sync status: ${statusLabel}`}
        className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-[11px] font-semibold transition-all duration-150 active:scale-[0.97] cursor-pointer ${pillStyle}`}
        title={isOnline ? 'Connection and offline sync status' : 'Offline — entries save on this device'}
      >
        {isSyncing ? (
          <svg
            className="h-3.5 w-3.5 animate-spin shrink-0 text-blue-600"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth={2.2}
            aria-hidden="true"
          >
            <path strokeLinecap="round" strokeLinejoin="round" d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" />
          </svg>
        ) : justSynced ? (
          <AnimatedCheckmark className="h-3.5 w-3.5 text-emerald-600" />
        ) : (
          <span className={`h-2 w-2 rounded-full shrink-0 ${dotColor}`} />
        )}
        <span className="hidden sm:inline">{statusLabel}</span>
        {totalQueued > 0 && <span className="sm:hidden">{totalQueued}</span>}
      </button>

      {/* Always-accessible one-click Sync button when online */}
      {isOnline && (totalQueued > 0 || open) && (
        <button
          type="button"
          onClick={() => void syncNow(true)}
          disabled={isSyncing}
          title="Sync saved items now"
          aria-label="Sync saved items now"
          className="inline-flex items-center justify-center rounded-lg border border-slate-200 bg-white p-1.5 text-slate-600 hover:bg-slate-50 hover:text-blue-600 active:scale-[0.95] transition-all cursor-pointer disabled:opacity-50"
        >
          <svg
            className={`h-3.5 w-3.5 ${isSyncing ? 'animate-spin text-blue-600' : ''}`}
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth={2}
            aria-hidden="true"
          >
            <path strokeLinecap="round" strokeLinejoin="round" d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" />
          </svg>
        </button>
      )}

      {open && (
        <div
          role="region"
          aria-label="Offline sync queue"
          className="animate-popover absolute right-0 top-full z-50 mt-2 w-[min(23rem,calc(100vw-1rem))] origin-top-right rounded-xl border border-slate-200 bg-white p-3.5 text-xs shadow-xl sm:w-[370px] space-y-3"
        >
          <div className="flex items-start justify-between gap-3 border-b border-slate-100 pb-2.5">
            <div className="space-y-0.5">
              <div className="font-semibold text-slate-900">
                {isOnline ? 'Connected' : 'You are offline'}
              </div>
              <div className="text-[11px] text-slate-500">
                {isOnline
                  ? 'Saved items upload automatically.'
                  : 'New entries save on this device and upload when you reconnect.'}
              </div>
              {lastSyncedAt && (
                <div className="text-[10px] text-slate-400">
                  Last synced: {new Date(lastSyncedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                </div>
              )}
            </div>
            {isOnline && (
              <Button
                variant={totalQueued > 0 ? 'primary' : 'secondary'}
                size="sm"
                isLoading={isSyncing}
                loadingText="Syncing..."
                isSuccess={justSynced}
                successText="Synced"
                disabled={isSyncing}
                onClick={() => void syncNow(true)}
                className="shrink-0"
              >
                Sync Now
              </Button>
            )}
          </div>

          {items.length === 0 ? (
            <p className="py-3 text-center text-slate-400">
              All changes are synced with the server.
            </p>
          ) : (
            <ul className="divide-y divide-slate-100 max-h-64 overflow-y-auto">
              {items.map((item) => (
                <li key={item.id} className="py-2.5 space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <span className="font-semibold text-slate-800 block truncate">{item.title}</span>
                      <span className="text-[10px] text-slate-400">
                        {KIND_LABELS[item.kind] ?? 'Saved entry'}
                      </span>
                    </div>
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
                      {item.status === 'CONFLICT'
                        ? 'Needs review'
                        : item.status === 'SYNCING'
                          ? 'Syncing'
                          : 'Waiting'}
                    </Badge>
                  </div>
                  <div className="flex items-center justify-between text-[11px] text-slate-500">
                    <span>{new Date(item.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span>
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
