"use client";

import { createLocalStore, safeGetItem, safeSetItem } from "./localStore";
import { isLangCode, type LangCode } from "./languages";
import { ROOM_HASH_RE, randomId } from "./crypto";

export interface ChatSession {
  name: string;
  roomName: string;
  roomHash: string;
  lang: LangCode;
}

function parseSession(raw: string | null): ChatSession | null {
  if (!raw) return null;
  try {
    const v = JSON.parse(raw) as Partial<ChatSession>;
    if (
      typeof v.name === "string" &&
      v.name.trim() &&
      typeof v.roomName === "string" &&
      typeof v.roomHash === "string" &&
      ROOM_HASH_RE.test(v.roomHash) &&
      isLangCode(v.lang)
    ) {
      return { name: v.name, roomName: v.roomName, roomHash: v.roomHash, lang: v.lang };
    }
  } catch {
    /* corrupted → treat as logged out */
  }
  return null;
}

/** Active chat session (PIN is never stored – only the derived hash). */
export const sessionStore = createLocalStore<ChatSession | null>(
  "polyglot_session",
  parseSession,
  (v) => (v ? JSON.stringify(v) : null),
);

export interface Prefs {
  name: string;
  lang: LangCode | null;
}

/** Remembered form values for the next join (survive "Raum verlassen"). */
export const prefsStore = createLocalStore<Prefs>("polyglot_prefs", (raw) => {
  try {
    const v = raw ? (JSON.parse(raw) as Partial<Prefs>) : {};
    return {
      name: typeof v.name === "string" ? v.name : "",
      lang: isLangCode(v.lang) ? v.lang : null,
    };
  } catch {
    return { name: "", lang: null };
  }
});

export const mutedStore = createLocalStore<boolean>(
  "polyglot_muted",
  (raw) => raw === "1",
  (v) => (v ? "1" : "0"),
);

export const installHintStore = createLocalStore<boolean>(
  "polyglot_install_hint_dismissed",
  (raw) => raw === "1",
  (v) => (v ? "1" : "0"),
);

export const pushPromptStore = createLocalStore<boolean>(
  "polyglot_push_prompt_dismissed",
  (raw) => raw === "1",
  (v) => (v ? "1" : "0"),
);

/** Stable random per-device id → reliably detects "my" messages even if names collide. */
export function getDeviceId(): string {
  const key = "polyglot_device_id";
  const existing = safeGetItem(key);
  if (existing && /^[A-Za-z0-9_-]{8,64}$/.test(existing)) return existing;
  const id = randomId(12);
  safeSetItem(key, id);
  return id;
}
