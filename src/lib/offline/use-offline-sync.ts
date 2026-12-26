'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import {
  listOutboxItems,
  OUTBOX_EVENT,
  removeOutboxItem,
  type OfflineOutboxItem,
} from './offline-db';
import { flushOfflineOutbox } from './sync-engine';

const LAST_SYNCED_KEY = 'labco_offline_last_synced_at';

export function useOnlineStatus(): boolean {
  const [online, setOnline] = useState<boolean>(() =>
    typeof navigator === 'undefined' ? true : navigator.onLine !== false,
  );

  useEffect(() => {
    const handleOnline = () => setOnline(true);
    const handleOffline = () => setOnline(false);
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);

  return online;
}

export function useOfflineOutbox(userId?: string) {
  const queryClient = useQueryClient();
  const isOnline = useOnlineStatus();
  const [items, setItems] = useState<OfflineOutboxItem[]>([]);
  const [isSyncing, setIsSyncing] = useState(false);
  const [justSynced, setJustSynced] = useState(false);
  const [lastSyncedAt, setLastSyncedAt] = useState<string | null>(() => {
    if (typeof window === 'undefined') return null;
    try {
      return window.localStorage.getItem(LAST_SYNCED_KEY);
    } catch {
      return null;
    }
  });
  const justSyncedTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const refresh = useCallback(async () => {
    if (!userId) {
      setItems([]);
      return;
    }
    try {
      const list = await listOutboxItems(userId);
      setItems(list);
    } catch {
      setItems([]);
    }
  }, [userId]);

  useEffect(() => {
    void refresh();
    const handler = () => void refresh();
    window.addEventListener(OUTBOX_EVENT, handler);
    return () => window.removeEventListener(OUTBOX_EVENT, handler);
  }, [refresh]);

  useEffect(() => {
    return () => {
      if (justSyncedTimerRef.current) clearTimeout(justSyncedTimerRef.current);
    };
  }, []);

  const syncNow = useCallback(
    async (includeConflicts = true) => {
      if (!userId || !isOnline) return { synced: 0, conflicts: 0 };
      setIsSyncing(true);
      try {
        const result = await flushOfflineOutbox(userId, queryClient, includeConflicts);
        if (result.synced > 0) {
          const nowIso = new Date().toISOString();
          setLastSyncedAt(nowIso);
          try {
            window.localStorage.setItem(LAST_SYNCED_KEY, nowIso);
          } catch {
            // Ignore storage errors
          }
          setJustSynced(true);
          if (justSyncedTimerRef.current) clearTimeout(justSyncedTimerRef.current);
          justSyncedTimerRef.current = setTimeout(() => setJustSynced(false), 3000);
        }
        return result;
      } finally {
        setIsSyncing(false);
        await refresh();
      }
    },
    [userId, isOnline, queryClient, refresh],
  );

  // Auto-flush pending items on reconnect, when tab regains focus, and every 30s while pending
  useEffect(() => {
    const hasPending = items.some((i) => i.status === 'PENDING');
    if (!isOnline || !userId || !hasPending) return;

    void syncNow(false);

    const handleVisibility = () => {
      if (!document.hidden && navigator.onLine !== false) {
        void syncNow(false);
      }
    };
    const intervalId = window.setInterval(() => {
      if (!document.hidden && navigator.onLine !== false) {
        void syncNow(false);
      }
    }, 30_000);

    document.addEventListener('visibilitychange', handleVisibility);
    return () => {
      document.removeEventListener('visibilitychange', handleVisibility);
      window.clearInterval(intervalId);
    };
  }, [isOnline, userId, items, syncNow]);

  const discardItem = useCallback(
    async (id: string) => {
      await removeOutboxItem(id);
      await refresh();
    },
    [refresh],
  );

  return {
    isOnline,
    items,
    pendingCount: items.filter((i) => i.status === 'PENDING' || i.status === 'SYNCING').length,
    conflictCount: items.filter((i) => i.status === 'CONFLICT').length,
    isSyncing,
    justSynced,
    lastSyncedAt,
    syncNow,
    discardItem,
    refresh,
  };
}
