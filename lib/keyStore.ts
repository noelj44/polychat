import type { AccountKey } from "./accountKeys";

/**
 * Keys kept on this device as non-extractable CryptoKeys in IndexedDB (localStorage can't hold
 * CryptoKey objects):
 * - "<roomHash>": a room's media key (derived from room name + PIN)
 * - "acct:<uid>": the account's private key for 1:1 chats + the public key it belongs to
 * Falls back to memory only (e.g. private browsing without IndexedDB) – then the PIN or
 * password is asked again after a reload.
 */
const DB_NAME = "askimchat";
const STORE = "roomKeys";
const memory = new Map<string, unknown>();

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

async function put(id: string, value: unknown): Promise<void> {
  memory.set(id, value);
  try {
    await withStore("readwrite", (s) => s.put(value, id));
  } catch {
    /* memory-only */
  }
}

async function load<T>(id: string): Promise<T | null> {
  if (memory.has(id)) return memory.get(id) as T;
  try {
    const value = await withStore<T | undefined>("readonly", (s) => s.get(id));
    if (value) memory.set(id, value);
    return value ?? null;
  } catch {
    return null;
  }
}

async function del(id: string): Promise<void> {
  memory.delete(id);
  try {
    await withStore("readwrite", (s) => s.delete(id));
  } catch {
    /* ignore */
  }
}

export const saveRoomKey = (roomHash: string, key: CryptoKey) => put(roomHash, key);
export const loadRoomKey = (roomHash: string) => load<CryptoKey>(roomHash);
export const deleteRoomKey = (roomHash: string) => del(roomHash);

const accountId = (uid: string) => `acct:${uid}`;
export const saveAccountKey = (uid: string, key: AccountKey) => put(accountId(uid), key);
export async function loadAccountKey(uid: string): Promise<AccountKey | null> {
  const v = await load<AccountKey>(accountId(uid));
  return v && v.priv instanceof CryptoKey && typeof v.pub === "string" ? v : null;
}
export const deleteAccountKey = (uid: string) => del(accountId(uid));
