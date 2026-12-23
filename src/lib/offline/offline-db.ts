export type OfflineActionKind =
  | 'PROCESS_LOG'
  | 'DEPARTMENT_ISSUE_BATCH'
  | 'STOCK_REQUEST'
  | 'STAFF_WORK_LOG';

export type OfflineOutboxStatus = 'PENDING' | 'SYNCING' | 'CONFLICT' | 'SYNCED';

export interface OfflineOutboxItem<TPayload = Record<string, unknown>> {
  id: string;
  userId: string;
  projectId: string | null;
  kind: OfflineActionKind;
  title: string;
  submitImmediately: boolean;
  payload: TPayload;
  attachment?: {
    blob: Blob;
    name: string;
    mimeType: string;
  } | null;
  status: OfflineOutboxStatus;
  lastError: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface OfflineSnapshot<TData = unknown> {
  key: string; // `${userId}:${name}`
  userId: string;
  name: string;
  updatedAt: string;
  data: TData;
}

const DB_NAME = 'labco_wms_offline_v1';
const DB_VERSION = 1;
const OUTBOX_STORE = 'outbox';
const SNAPSHOT_STORE = 'snapshots';
export const OUTBOX_EVENT = 'labco_offline_outbox_changed';

function isIndexedDbAvailable(): boolean {
  return typeof window !== 'undefined' && typeof window.indexedDB !== 'undefined';
}

export function emitOutboxChanged(): void {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(OUTBOX_EVENT));
  }
}

function openOfflineDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (!isIndexedDbAvailable()) {
      reject(new Error('IndexedDB is not available in this environment'));
      return;
    }
    const req = window.indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(OUTBOX_STORE)) {
        const outbox = db.createObjectStore(OUTBOX_STORE, { keyPath: 'id' });
        outbox.createIndex('userId', 'userId', { unique: false });
        outbox.createIndex('status', 'status', { unique: false });
      }
      if (!db.objectStoreNames.contains(SNAPSHOT_STORE)) {
        const snaps = db.createObjectStore(SNAPSHOT_STORE, { keyPath: 'key' });
        snaps.createIndex('userId', 'userId', { unique: false });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('Failed to open offline database'));
  });
}

function withStore<T>(
  storeName: string,
  mode: IDBTransactionMode,
  fn: (store: IDBObjectStore) => IDBRequest<T>,
): Promise<T> {
  return openOfflineDb().then(
    (db) =>
      new Promise<T>((resolve, reject) => {
        const tx = db.transaction(storeName, mode);
        const store = tx.objectStore(storeName);
        const req = fn(store);
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error ?? new Error('IndexedDB request failed'));
        tx.oncomplete = () => db.close();
        tx.onerror = () => {
          db.close();
          reject(tx.error ?? new Error('IndexedDB transaction failed'));
        };
      }),
  );
}

export async function putOutboxItem(item: OfflineOutboxItem): Promise<void> {
  await withStore(OUTBOX_STORE, 'readwrite', (store) => store.put(item));
  emitOutboxChanged();
}

export async function getOutboxItem(id: string): Promise<OfflineOutboxItem | undefined> {
  return withStore<OfflineOutboxItem | undefined>(OUTBOX_STORE, 'readonly', (store) => store.get(id));
}

export async function listOutboxItems(userId: string): Promise<OfflineOutboxItem[]> {
  if (!isIndexedDbAvailable() || !userId) return [];
  const all = await withStore<OfflineOutboxItem[]>(OUTBOX_STORE, 'readonly', (store) =>
    store.index('userId').getAll(userId),
  );
  return (all ?? []).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}

export async function removeOutboxItem(id: string): Promise<void> {
  await withStore(OUTBOX_STORE, 'readwrite', (store) => store.delete(id));
  emitOutboxChanged();
}

export async function saveOfflineSnapshot<TData>(
  userId: string,
  name: string,
  data: TData,
): Promise<void> {
  if (!isIndexedDbAvailable() || !userId) return;
  const record: OfflineSnapshot<TData> = {
    key: `${userId}:${name}`,
    userId,
    name,
    updatedAt: new Date().toISOString(),
    data,
  };
  await withStore(SNAPSHOT_STORE, 'readwrite', (store) => store.put(record));
}

export async function getOfflineSnapshot<TData>(
  userId: string,
  name: string,
): Promise<OfflineSnapshot<TData> | null> {
  if (!isIndexedDbAvailable() || !userId) return null;
  const res = await withStore<OfflineSnapshot<TData> | undefined>(
    SNAPSHOT_STORE,
    'readonly',
    (store) => store.get(`${userId}:${name}`),
  );
  return res ?? null;
}

export async function clearOfflineSnapshots(userId?: string): Promise<void> {
  if (!isIndexedDbAvailable()) return;
  const db = await openOfflineDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(SNAPSHOT_STORE, 'readwrite');
    const store = tx.objectStore(SNAPSHOT_STORE);
    if (!userId) {
      store.clear();
    } else {
      const req = store.index('userId').getAllKeys(userId);
      req.onsuccess = () => {
        for (const key of req.result) {
          store.delete(key);
        }
      };
    }
    tx.oncomplete = () => {
      db.close();
      resolve();
    };
    tx.onerror = () => {
      db.close();
      reject(tx.error ?? new Error('Failed to clear offline snapshots'));
    };
  });
}
