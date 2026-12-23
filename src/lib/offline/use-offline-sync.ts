'use client';

import { useCallback, useEffect, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import {
  listOutboxItems,
  OUTBOX_EVENT,
  removeOutboxItem,
  type OfflineOutboxItem,
} from './offline-db';
import { flushOfflineOutbox } from './sync-engine';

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

  const syncNow = useCallback(
    async (includeConflicts = true) => {
      if (!userId || !isOnline) return { synced: 0, conflicts: 0 };
      setIsSyncing(true);
      try {
        return await flushOfflineOutbox(userId, queryClient, includeConflicts);
      } finally {
        setIsSyncing(false);
        await refresh();
      }
    },
    [userId, isOnline, queryClient, refresh],
  );

  // Auto-flush pending items whenever browser transitions back online
  useEffect(() => {
    if (isOnline && userId && items.some((i) => i.status === 'PENDING')) {
      void syncNow(false);
    }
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
    syncNow,
    discardItem,
    refresh,
  };
}
