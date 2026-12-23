import { beforeEach, describe, expect, it, vi } from 'vitest';
import { apiClient } from '@/lib/api/client';
import * as offlineDb from './offline-db';
import { flushOfflineOutbox, isOfflineNetworkError } from './sync-engine';

vi.mock('@/lib/api/client', () => ({
  apiClient: {
    post: vi.fn(),
    put: vi.fn(),
  },
}));

describe('offline sync-engine', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    vi.stubGlobal('navigator', { onLine: true });
  });

  it('detects offline network errors accurately', () => {
    expect(isOfflineNetworkError(new TypeError('Failed to fetch'))).toBe(true);
    expect(isOfflineNetworkError(new Error('Validation error'))).toBe(false);

    vi.stubGlobal('navigator', { onLine: false });
    expect(isOfflineNetworkError(new Error('Any'))).toBe(true);
  });

  it('skips flush when browser is offline', async () => {
    vi.stubGlobal('navigator', { onLine: false });
    const listSpy = vi.spyOn(offlineDb, 'listOutboxItems');

    const result = await flushOfflineOutbox('user-1');
    expect(result).toEqual({ synced: 0, conflicts: 0 });
    expect(listSpy).not.toHaveBeenCalled();
  });

  it('replays PROCESS_LOG and removes synced item from outbox', async () => {
    const item: offlineDb.OfflineOutboxItem = {
      id: 'offline-uuid-1',
      userId: 'user-1',
      projectId: 'proj-1',
      kind: 'PROCESS_LOG',
      title: 'Plasma Cycle 117',
      submitImmediately: true,
      payload: { processDefinitionId: 'def-1', logDate: '2026-12-24', items: [] },
      status: 'PENDING',
      lastError: null,
      createdAt: '2026-12-24T00:00:00.000Z',
      updatedAt: '2026-12-24T00:00:00.000Z',
    };

    vi.spyOn(offlineDb, 'listOutboxItems').mockResolvedValue([item]);
    const putSpy = vi.spyOn(offlineDb, 'putOutboxItem').mockResolvedValue(undefined);
    const removeSpy = vi.spyOn(offlineDb, 'removeOutboxItem').mockResolvedValue(undefined);

    (apiClient.post as any)
      .mockResolvedValueOnce({ id: 'srv-log-1' })
      .mockResolvedValueOnce({ id: 'srv-log-1', status: 'PENDING_APPROVAL' });

    const res = await flushOfflineOutbox('user-1');

    expect(res).toEqual({ synced: 1, conflicts: 0 });
    expect(putSpy).toHaveBeenCalledWith(expect.objectContaining({ status: 'SYNCING' }));
    expect(apiClient.post).toHaveBeenNthCalledWith(1, '/processes/logs', item.payload);
    expect(apiClient.post).toHaveBeenNthCalledWith(
      2,
      '/processes/logs/srv-log-1/submit',
      {},
      { idempotencyKey: 'offline-uuid-1' },
    );
    expect(removeSpy).toHaveBeenCalledWith('offline-uuid-1');
  });

  it('marks item as CONFLICT with server error when stock validation fails without dropping it', async () => {
    const item: offlineDb.OfflineOutboxItem = {
      id: 'offline-uuid-2',
      userId: 'user-1',
      projectId: 'proj-1',
      kind: 'STOCK_REQUEST',
      title: 'STOCK_OUT (1 line)',
      submitImmediately: true,
      payload: { requestType: 'STOCK_OUT', lines: [] },
      status: 'PENDING',
      lastError: null,
      createdAt: '2026-12-24T00:00:00.000Z',
      updatedAt: '2026-12-24T00:00:00.000Z',
    };

    vi.spyOn(offlineDb, 'listOutboxItems').mockResolvedValue([item]);
    const putSpy = vi.spyOn(offlineDb, 'putOutboxItem').mockResolvedValue(undefined);
    const removeSpy = vi.spyOn(offlineDb, 'removeOutboxItem').mockResolvedValue(undefined);

    (apiClient.post as any)
      .mockResolvedValueOnce({ id: 'req-1' })
      .mockRejectedValueOnce(new Error('Insufficient stock for product'));

    const res = await flushOfflineOutbox('user-1');

    expect(res).toEqual({ synced: 0, conflicts: 1 });
    expect(removeSpy).not.toHaveBeenCalled();
    expect(putSpy).toHaveBeenLastCalledWith(
      expect.objectContaining({
        id: 'offline-uuid-2',
        status: 'CONFLICT',
        lastError: 'Insufficient stock for product',
      }),
    );
  });
});
