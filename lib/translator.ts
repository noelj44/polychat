"use client";

import type { LangCode } from "./languages";
import { HttpError, postWithToken } from "./appToken";
import { readCachedTranslation, writeCachedTranslation } from "./translationCache";
import { takeSwTranslation } from "./swTranslations";
import { dmIdOf, isDmKey } from "./chatKey";

/** The API rate-limits per chat: rooms by hash, 1:1 chats by id. */
const chatRef = (key: string) => (isDmKey(key) ? { dmId: dmIdOf(key) } : { roomHash: key });

export type TranslationState =
  | { status: "pending" }
  | { status: "done"; text: string }
  | { status: "error"; kind: "limit" | "failed" };

interface Job {
  id: string;
  text: string;
  sourceLang: LangCode;
  targetLang: LangCode;
  chatKey: string;
  attempt: number;
}

const CONCURRENCY = 2;
/** Waits before automatic retries. Gemini overload (503) often lasts tens of seconds, so the app
 *  keeps trying for ~1 min before it shows "translation failed" with a manual retry button. */
const RETRY_DELAYS_MS = [2_000, 6_000, 15_000, 30_000];

/**
 * Translation orchestrator (outside React, consumed via useSyncExternalStore).
 * - localStorage cache first (0 API calls on reload)
 * - small concurrency queue to stay below the server rate limit
 * - short-lived HMAC token from /api/token, refreshed on 401 (lib/appToken.ts)
 * - translations that arrived with a push notification are reused (no second API call)
 */
class Translator {
  private states = new Map<string, TranslationState>();
  private listeners = new Set<() => void>();
  private queue: Job[] = [];
  private active = 0;
  /** Keys whose translation really is identical to the original (confirmed by the API this session). */
  private sameAsOriginal = new Set<string>();
  /** Number of network requests made to /api/translate (useful for tests/diagnostics). */
  apiCalls = 0;

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  private emit() {
    this.listeners.forEach((l) => l());
  }

  /**
   * `original`: the untranslated text, if known. A cached "translation" identical to it may be the
   * untranslated fallback of a failed push translation (stored as translation by older versions)
   * → it is ignored once per session, so the message is translated again.
   */
  get(id: string, lang: LangCode, original?: string): TranslationState | undefined {
    const k = `${id}_${lang}`;
    let s = this.states.get(k);
    if (!s) {
      const cached = readCachedTranslation(id, lang);
      const suspicious = cached !== null && original !== undefined && cached === original && !this.sameAsOriginal.has(k);
      if (cached !== null && !suspicious) {
        s = { status: "done", text: cached };
        this.states.set(k, s);
      }
    }
    return s;
  }

  request(
    msg: { id: string; text: string; sourceLang: LangCode },
    targetLang: LangCode,
    chatKey: string,
    force = false,
  ) {
    if (msg.sourceLang === targetLang) return; // same language → never call the API
    const k = `${msg.id}_${targetLang}`;
    const current = this.get(msg.id, targetLang, msg.text);
    if (current && !(force && current.status === "error")) return;
    this.states.set(k, { status: "pending" });
    this.emit();
    this.queue.push({
      id: msg.id,
      text: msg.text,
      sourceLang: msg.sourceLang,
      targetLang,
      chatKey,
      attempt: 0,
    });
    this.pump();
  }

  private pump() {
    while (this.active < CONCURRENCY && this.queue.length > 0) {
      const job = this.queue.shift()!;
      this.active++;
      void this.run(job).finally(() => {
        this.active--;
        this.pump();
      });
    }
  }

  private async run(job: Job) {
    const k = `${job.id}_${job.targetLang}`;
    try {
      const text = await this.translateRemote(job);
      if (text === job.text) this.sameAsOriginal.add(k);
      writeCachedTranslation(job.id, job.targetLang, text);
      this.states.set(k, { status: "done", text });
    } catch (err) {
      const status = err instanceof HttpError ? err.status : 0;
      const retriable = status === 0 || status === 429 || status >= 500;
      if (retriable && job.attempt < RETRY_DELAYS_MS.length) {
        const wait =
          err instanceof HttpError && err.retryAfter > 0
            ? Math.min(err.retryAfter, 30) * 1000
            : RETRY_DELAYS_MS[job.attempt];
        setTimeout(() => {
          this.queue.push({ ...job, attempt: job.attempt + 1 });
          this.pump();
        }, wait);
        return;
      }
      this.states.set(k, { status: "error", kind: status === 429 ? "limit" : "failed" });
    }
    this.emit();
  }

  private async translateRemote(job: Job): Promise<string> {
    // Translation already delivered with a push notification → no API call needed.
    const fromPush = await takeSwTranslation(job.id, job.targetLang);
    if (fromPush && fromPush !== job.text) return fromPush; // identical = untranslated fallback
    this.apiCalls++;
    const res = await postWithToken("/api/translate", {
      text: job.text,
      sourceLang: job.sourceLang,
      targetLang: job.targetLang,
      ...chatRef(job.chatKey),
    });
    if (!res.ok) throw new HttpError(res.status, Number(res.headers.get("retry-after") ?? 0));
    const data = (await res.json()) as { translation?: unknown };
    if (typeof data.translation !== "string" || !data.translation.trim()) throw new HttpError(502, 0);
    return data.translation;
  }
}

export const translator = new Translator();

if (typeof window !== "undefined") {
  // Exposed read-only for diagnostics / automated E2E checks (no secrets involved).
  (window as unknown as { __polyglot?: { apiCalls: () => number } }).__polyglot = {
    apiCalls: () => translator.apiCalls,
  };
}
