import type { QueryClient } from '@tanstack/react-query';
import { apiClient } from '@/lib/api/client';
import { endpoints } from '@/lib/api/endpoints';
import { queryKeys } from '@/lib/query/query-keys';
import {
  listOutboxItems,
  putOutboxItem,
  removeOutboxItem,
  type OfflineActionKind,
  type OfflineOutboxItem,
} from './offline-db';

export function isNavigatorOnline(): boolean {
  if (typeof navigator === 'undefined') return true;
  return navigator.onLine !== false;
}

export function isOfflineNetworkError(error: unknown): boolean {
  if (!isNavigatorOnline()) return true;
  if (error instanceof TypeError && /fetch|network/i.test(error.message)) {
    return true;
  }
  return false;
}

export async function enqueueOfflineAction<TPayload extends Record<string, unknown>>(params: {
  userId: string;
  projectId?: string | null;
  kind: OfflineActionKind;
  title: string;
  submitImmediately: boolean;
  payload: TPayload;
  attachment?: File | null;
}): Promise<OfflineOutboxItem<TPayload>> {
  const id =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? `offline-${crypto.randomUUID()}`
      : `offline-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

  const now = new Date().toISOString();
  const item: OfflineOutboxItem<TPayload> = {
    id,
    userId: params.userId,
    projectId: params.projectId ?? null,
    kind: params.kind,
    title: params.title,
    submitImmediately: params.submitImmediately,
    payload: params.payload,
    attachment: params.attachment
      ? {
          blob: params.attachment,
          name: params.attachment.name || 'indicator.jpg',
          mimeType: params.attachment.type || 'image/jpeg',
        }
      : null,
    status: 'PENDING',
    lastError: null,
    createdAt: now,
    updatedAt: now,
  };

  await putOutboxItem(item);
  return item;
}

async function replayOutboxItem(item: OfflineOutboxItem): Promise<void> {
  if (item.kind === 'PROCESS_LOG') {
    const created = await apiClient.post<{ id: string }>(endpoints.processes.logs(), item.payload);
    if (item.attachment) {
      const formData = new FormData();
      formData.append(
        'file',
        new File([item.attachment.blob], item.attachment.name, { type: item.attachment.mimeType }),
      );
      const res = await fetch(`/api/v1${endpoints.processes.logAttachment(created.id)}`, {
        method: 'POST',
        credentials: 'include',
        body: formData,
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({ message: 'Attachment upload failed' }));
        throw new Error(err?.message || 'Failed to upload indicator sticker photo');
      }
    }
    if (item.submitImmediately) {
      await apiClient.post(endpoints.processes.submitLog(created.id), {}, { idempotencyKey: item.id });
    }
    return;
  }

  if (item.kind === 'DEPARTMENT_ISSUE_BATCH') {
    const draft = await apiClient.post<{ id: string }>(endpoints.departments.issueDraft(), {});
    const lines = Array.isArray((item.payload as { lines?: unknown[] }).lines)
      ? (item.payload as { lines: unknown[] }).lines
      : [];
    await apiClient.put(endpoints.departments.issueBatchLines(draft.id), { lines });
    if (item.submitImmediately) {
      await apiClient.post(
        endpoints.departments.submitIssueBatch(draft.id),
        {},
        { idempotencyKey: item.id },
      );
    }
    return;
  }

  if (item.kind === 'STOCK_REQUEST') {
    const created = await apiClient.post<{ id: string }>(
      endpoints.stockRequests.create(),
      item.payload,
      { idempotencyKey: item.id },
    );
    if (item.submitImmediately) {
      await apiClient.post(
        endpoints.stockRequests.submit(created.id),
        {},
        { idempotencyKey: `${item.id}:submit` },
      );
    }
    return;
  }

  if (item.kind === 'STAFF_WORK_LOG') {
    const staffId = String((item.payload as { staffId?: string }).staffId || '');
    const { staffId: _omitted, ...body } = item.payload as Record<string, unknown>;
    await apiClient.post(endpoints.staff.createWorkLog(staffId), body, { idempotencyKey: item.id });
  }
}

let activeSyncPromise: Promise<{ synced: number; conflicts: number }> | null = null;

export async function flushOfflineOutbox(
  userId: string,
  queryClient?: QueryClient,
  includeConflicts = false,
): Promise<{ synced: number; conflicts: number }> {
  if (!userId || !isNavigatorOnline()) {
    return { synced: 0, conflicts: 0 };
  }
  if (activeSyncPromise) return activeSyncPromise;

  activeSyncPromise = (async () => {
    const items = await listOutboxItems(userId);
    const targets = items.filter(
      (item) => item.status === 'PENDING' || (includeConflicts && item.status === 'CONFLICT'),
    );
    let synced = 0;
    let conflicts = 0;

    for (const item of targets) {
      if (!isNavigatorOnline()) break;

      await putOutboxItem({
        ...item,
        status: 'SYNCING',
        updatedAt: new Date().toISOString(),
      });

      try {
        await replayOutboxItem(item);
        await removeOutboxItem(item.id);
        synced += 1;
      } catch (err) {
        if (isOfflineNetworkError(err)) {
          await putOutboxItem({
            ...item,
            status: 'PENDING',
            lastError: 'Connection lost during sync; will retry automatically.',
            updatedAt: new Date().toISOString(),
          });
          break;
        }
        conflicts += 1;
        await putOutboxItem({
          ...item,
          status: 'CONFLICT',
          lastError: err instanceof Error ? err.message : 'Sync rejected by server validation',
          updatedAt: new Date().toISOString(),
        });
      }
    }

    if (synced > 0 && queryClient) {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: queryKeys.processes.all }),
        queryClient.invalidateQueries({ queryKey: queryKeys.departments.all }),
        queryClient.invalidateQueries({ queryKey: queryKeys.requests.all }),
        queryClient.invalidateQueries({ queryKey: queryKeys.staff.all }),
        queryClient.invalidateQueries({ queryKey: queryKeys.inventory.all }),
        queryClient.invalidateQueries({ queryKey: queryKeys.approvals.all }),
      ]);
    }

    return { synced, conflicts };
  })().finally(() => {
    activeSyncPromise = null;
  });

  return activeSyncPromise;
}
