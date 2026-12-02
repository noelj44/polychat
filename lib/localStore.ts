"use client";

import { useSyncExternalStore } from "react";

/**
 * Tiny localStorage-backed store usable with useSyncExternalStore.
 * - Server snapshot is `undefined` (not hydrated yet) → no hydration mismatch.
 * - Snapshots are cached so references stay stable between renders.
 * - Syncs across tabs via the `storage` event.
 */
export interface LocalStore<T> {
  get(): T;
  set(value: T): void;
  subscribe(listener: () => void): () => void;
}

export function safeGetItem(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

export function safeSetItem(key: string, value: string): boolean {
  try {
    window.localStorage.setItem(key, value);
    return true;
  } catch {
    return false;
  }
}

export function safeRemoveItem(key: string): void {
  try {
    window.localStorage.removeItem(key);
  } catch {
    /* ignore */
  }
}

export function createLocalStore<T>(
  key: string,
  parse: (raw: string | null) => T,
  serialize: (value: T) => string | null = (v) => JSON.stringify(v),
): LocalStore<T> {
  const listeners = new Set<() => void>();
  let cachedRaw: string | null | undefined;
  let cachedValue: T;

  const read = (): T => {
    const raw = safeGetItem(key);
    if (cachedRaw === undefined || raw !== cachedRaw) {
      cachedRaw = raw;
      cachedValue = parse(raw);
    }
    return cachedValue;
  };

  const emit = () => listeners.forEach((l) => l());

  return {
    get: read,
    set(value) {
      const raw = serialize(value);
      if (raw === null) safeRemoveItem(key);
      else safeSetItem(key, raw);
      emit();
    },
    subscribe(listener) {
      listeners.add(listener);
      const onStorage = (e: StorageEvent) => {
        if (e.key === key || e.key === null) listener();
      };
      window.addEventListener("storage", onStorage);
      return () => {
        listeners.delete(listener);
        window.removeEventListener("storage", onStorage);
      };
    },
  };
}

/** Returns `undefined` during SSR / hydration, then the real client value. */
export function useLocalStore<T>(store: LocalStore<T>): T | undefined {
  return useSyncExternalStore<T | undefined>(store.subscribe, store.get, () => undefined);
}
