"use client";

import type { LangCode } from "./languages";
import { readCachedTranslation, writeCachedTranslation } from "./translationCache";

export type TranslationState =
  | { status: "pending" }
  | { status: "done"; text: string }
  | { status: "error"; kind: "limit" | "failed" };

interface Job {
  id: string;
  text: string;
  sourceLang: LangCode;
  targetLang: LangCode;
  roomHash: string;
  attempt: number;
}

class HttpError extends Error {
  constructor(
    public status: number,
    public retryAfter: number,
  ) {
    super(`HTTP ${status}`);
  }
}

const CONCURRENCY = 2;
const MAX_AUTO_RETRIES = 2;

/**
 * Translation orchestrator (outside React, consumed via useSyncExternalStore).
 * - localStorage cache first (0 API calls on reload)
 * - small concurrency queue to stay below the server rate limit
 * - short-lived HMAC token from /api/token, refreshed on 401
 */
class Translator {
  private states = new Map<string, TranslationState>();
  private listeners = new Set<() => void>();
  private queue: Job[] = [];
  private active = 0;
  private token: { value: string; exp: number } | null = null;
  private tokenPromise: Promise<string> | null = null;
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

  get(id: string, lang: LangCode): TranslationState | undefined {
    const k = `${id}_${lang}`;
    let s = this.states.get(k);
    if (!s) {
      const cached = readCachedTranslation(id, lang);
      if (cached !== null) {
        s = { status: "done", text: cached };
        this.states.set(k, s);
      }
    }
    return s;
  }

  request(
    msg: { id: string; text: string; sourceLang: LangCode },
    targetLang: LangCode,
    roomHash: string,
    force = false,
  ) {
    if (msg.sourceLang === targetLang) return; // same language → never call the API
    const k = `${msg.id}_${targetLang}`;
    const current = this.get(msg.id, targetLang);
    if (current && !(force && current.status === "error")) return;
    this.states.set(k, { status: "pending" });
    this.emit();
    this.queue.push({
      id: msg.id,
      text: msg.text,
      sourceLang: msg.sourceLang,
      targetLang,
      roomHash,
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
      writeCachedTranslation(job.id, job.targetLang, text);
      this.states.set(k, { status: "done", text });
    } catch (err) {
      const status = err instanceof HttpError ? err.status : 0;
      const retriable = status === 0 || status === 429 || status >= 500;
      if (retriable && job.attempt < MAX_AUTO_RETRIES) {
        const wait =
          err instanceof HttpError && err.retryAfter > 0
            ? Math.min(err.retryAfter, 30) * 1000
            : 1500 * (job.attempt + 1);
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

  private async getToken(forceRefresh = false): Promise<string> {
    if (!forceRefresh && this.token && this.token.exp - 60_000 > Date.now()) return this.token.value;
    if (!this.tokenPromise) {
      this.tokenPromise = (async () => {
        const res = await fetch("/api/token", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: "{}",
          cache: "no-store",
        });
        if (!res.ok) throw new HttpError(res.status, Number(res.headers.get("retry-after") ?? 0));
        const data = (await res.json()) as { token: string; expiresAt: number };
        this.token = { value: data.token, exp: data.expiresAt };
        return data.token;
      })().finally(() => {
        this.tokenPromise = null;
      });
    }
    return this.tokenPromise;
  }

  private async translateRemote(job: Job, isRetry = false): Promise<string> {
    const token = await this.getToken(isRetry);
    this.apiCalls++;
    const res = await fetch("/api/translate", {
      method: "POST",
      headers: { "content-type": "application/json", "x-app-token": token },
      body: JSON.stringify({
        text: job.text,
        sourceLang: job.sourceLang,
        targetLang: job.targetLang,
        roomHash: job.roomHash,
      }),
      cache: "no-store",
    });
    if (res.status === 401 && !isRetry) return this.translateRemote(job, true);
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
