/**
 * Per-room photo keys, stored as non-extractable CryptoKeys in IndexedDB
 * (localStorage can't hold CryptoKey objects). Falls back to memory only
 * (e.g. private browsing without IndexedDB) – then the PIN is asked again after a reload.
 */
const DB_NAME = "askimchat";
const STORE = "roomKeys";
const memory = new Map<string, CryptoKey>();

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function withStore<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await openDb();
  try {
    return await new Promise<T>((resolve, reject) => {
      const req = fn(db.transaction(STORE, mode).objectStore(STORE));
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  } finally {
    db.close();
  }
}

export async function saveRoomKey(roomHash: string, key: CryptoKey): Promise<void> {
  memory.set(roomHash, key);
  try {
    await withStore("readwrite", (s) => s.put(key, roomHash));
  } catch {
    /* memory-only */
  }
}

export async function loadRoomKey(roomHash: string): Promise<CryptoKey | null> {
  const cached = memory.get(roomHash);
  if (cached) return cached;
  try {
    const key = await withStore<CryptoKey | undefined>("readonly", (s) => s.get(roomHash));
    if (key) memory.set(roomHash, key);
    return key ?? null;
  } catch {
    return null;
  }
}

export async function deleteRoomKey(roomHash: string): Promise<void> {
  memory.delete(roomHash);
  try {
    await withStore("readwrite", (s) => s.delete(roomHash));
  } catch {
    /* ignore */
  }
}
