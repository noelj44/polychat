"use client";

import { safeGetItem, safeRemoveItem, safeSetItem } from "./localStore";
import type { LangCode } from "./languages";

/**
 * Client-side translation cache in localStorage.
 * Key format: cache_{messageId}_{targetLang} → a reload costs 0 API calls.
 */
const PREFIX = "cache_";

export function cacheKey(messageId: string, targetLang: LangCode): string {
  return `${PREFIX}${messageId}_${targetLang}`;
}

export function readCachedTranslation(messageId: string, targetLang: LangCode): string | null {
  return safeGetItem(cacheKey(messageId, targetLang));
}

export function writeCachedTranslation(messageId: string, targetLang: LangCode, text: string): void {
  const key = cacheKey(messageId, targetLang);
  if (safeSetItem(key, text)) return;
  // Quota exceeded → drop all cached translations and try once more.
  purgeTranslationCache();
  safeSetItem(key, text);
}

export function purgeTranslationCache(): void {
  try {
    const keys: string[] = [];
    for (let i = 0; i < window.localStorage.length; i++) {
      const k = window.localStorage.key(i);
      if (k?.startsWith(PREFIX)) keys.push(k);
    }
    keys.forEach(safeRemoveItem);
  } catch {
    /* ignore */
  }
}
