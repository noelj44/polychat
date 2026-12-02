"use client";

import type { LangCode } from "./languages";

/** Cache Storage bucket the service worker fills with translations from push messages (see public/sw.js). */
export const SW_TRANSLATION_CACHE = "polyglot-tr";

export function swTranslationKey(id: string, lang: LangCode): string {
  return `/__push-tr/${encodeURIComponent(id)}/${lang}`;
}

/** Returns (and consumes) a translation that arrived with a push notification, if any. */
export async function takeSwTranslation(id: string, lang: LangCode): Promise<string | null> {
  try {
    if (typeof caches === "undefined") return null;
    const cache = await caches.open(SW_TRANSLATION_CACHE);
    const key = swTranslationKey(id, lang);
    const hit = await cache.match(key);
    if (!hit) return null;
    const text = (await hit.text()).trim();
    void cache.delete(key);
    return text || null;
  } catch {
    return null;
  }
}
