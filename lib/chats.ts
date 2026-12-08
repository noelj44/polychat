"use client";

import { isChatKey } from "./chatKey";
import { ROOM_HASH_RE } from "./crypto";
import { createLocalStore } from "./localStore";
import { isLangCode, MAX_NAME_LENGTH } from "./languages";
import { sessionStore, type ChatSession } from "./session";

/**
 * Device-local chat state (localStorage):
 * - rooms this device has joined (room name + own name + language; the PIN is never stored)
 * - the chat that is open (reopened after a reload, e.g. when iOS restarts the web app)
 * - per chat: timestamp of the newest message seen → unread markers in the chat list
 * 1:1 chats need no local list: they come from the account (users/<uid>/chats).
 */
export interface RoomEntry extends ChatSession {
  joinedAt: number;
}

const MAX_ROOMS = 50;

function parseRooms(raw: string | null): RoomEntry[] {
  if (!raw) return [];
  try {
    const list = JSON.parse(raw) as unknown;
    if (!Array.isArray(list)) return [];
    const out: RoomEntry[] = [];
    for (const v of list as Array<Partial<RoomEntry>>) {
      if (
        v &&
        typeof v.name === "string" &&
        v.name.trim() &&
        typeof v.roomName === "string" &&
        typeof v.roomHash === "string" &&
        ROOM_HASH_RE.test(v.roomHash) &&
        isLangCode(v.lang) &&
        !out.some((r) => r.roomHash === v.roomHash)
      ) {
        out.push({
          name: v.name.slice(0, MAX_NAME_LENGTH),
          roomName: v.roomName,
          roomHash: v.roomHash,
          lang: v.lang,
          joinedAt: typeof v.joinedAt === "number" ? v.joinedAt : 0,
        });
      }
    }
    return out.slice(0, MAX_ROOMS);
  } catch {
    return [];
  }
}

export const roomsStore = createLocalStore<RoomEntry[]>("polyglot_rooms", parseRooms);

export const activeChatStore = createLocalStore<string | null>(
  "polyglot_active",
  (raw) => (isChatKey(raw) ? raw : null),
  (v) => v,
);

export const readStore = createLocalStore<Record<string, number>>("polyglot_read", (raw) => {
  try {
    const v = raw ? (JSON.parse(raw) as unknown) : {};
    if (!v || typeof v !== "object" || Array.isArray(v)) return {};
    return Object.fromEntries(Object.entries(v).filter(([k, ts]) => isChatKey(k) && typeof ts === "number"));
  } catch {
    return {};
  }
});

/** Remembers that the chat was seen up to `ts` (server time of its newest message). */
export function markRead(chatKey: string, ts: number): void {
  const current = readStore.get();
  if ((current[chatKey] ?? 0) >= ts) return;
  readStore.set({ ...current, [chatKey]: ts });
}

export function addRoom(room: ChatSession): void {
  const rest = roomsStore.get().filter((r) => r.roomHash !== room.roomHash);
  roomsStore.set([{ ...room, joinedAt: Date.now() }, ...rest].slice(0, MAX_ROOMS));
}

export function updateRoom(roomHash: string, patch: Partial<Pick<RoomEntry, "lang" | "name">>): void {
  roomsStore.set(roomsStore.get().map((r) => (r.roomHash === roomHash ? { ...r, ...patch } : r)));
}

export function removeRoom(roomHash: string): void {
  roomsStore.set(roomsStore.get().filter((r) => r.roomHash !== roomHash));
  const read = readStore.get();
  if (roomHash in read) {
    const rest = { ...read };
    delete rest[roomHash];
    readStore.set(rest);
  }
}

/** Earlier versions kept exactly one room in "polyglot_session" → move it into the list once. */
export function migrateLegacySession(): void {
  const legacy = sessionStore.get();
  if (!legacy) return;
  if (!roomsStore.get().some((r) => r.roomHash === legacy.roomHash)) addRoom(legacy);
  if (activeChatStore.get() === null) activeChatStore.set(legacy.roomHash);
  sessionStore.set(null);
}
