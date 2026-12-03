"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  endBefore,
  get,
  limitToLast,
  onValue,
  orderByKey,
  push,
  query,
  ref,
  serverTimestamp,
  set,
} from "firebase/database";
import { getDb } from "./firebase";
import { isLangCode, MAX_MESSAGE_LENGTH, MAX_NAME_LENGTH, type LangCode } from "./languages";
import { notifyPush } from "./push";
import { getDeviceId, mutedStore } from "./session";
import { playIncomingSound } from "./sound";

/** Quoted message of a reply. `text` is the start of the original text (rules enforce the match). */
export interface ReplyRef {
  id: string;
  senderId: string;
  sender: string;
  text: string;
  sourceLang: LangCode;
  mine: boolean;
}

export interface ChatMessage {
  id: string;
  sender: string;
  senderId: string;
  text: string;
  sourceLang: LangCode;
  timestamp: number;
  mine: boolean;
  replyTo?: ReplyRef;
}

/** Characters of the quoted text stored with a reply (whole code points → always a prefix). */
const REPLY_SNIPPET_CHARS = 120;
const PUSH_ID_RE = /^[A-Za-z0-9_-]{20}$/;

function parseReply(v: unknown, deviceId: string): ReplyRef | undefined {
  if (!v || typeof v !== "object") return undefined;
  const r = v as Record<string, unknown>;
  if (
    typeof r.id !== "string" ||
    !PUSH_ID_RE.test(r.id) ||
    typeof r.senderId !== "string" ||
    typeof r.sender !== "string" ||
    typeof r.text !== "string" ||
    !isLangCode(r.sourceLang)
  ) {
    return undefined;
  }
  return {
    id: r.id,
    senderId: r.senderId,
    sender: r.sender.slice(0, MAX_NAME_LENGTH),
    text: r.text.slice(0, 300),
    sourceLang: r.sourceLang,
    mine: r.senderId === deviceId,
  };
}

export type RoomStatus = "loading" | "ready" | "error";

/** Newest messages kept live; older ones are fetched page by page on scroll-up. */
const LIVE_LIMIT = 200;
const PAGE_SIZE = 200;
const BASE_TITLE = "AşkımChat";

let hiddenUnread = 0;
function bumpTitle() {
  hiddenUnread++;
  document.title = `(${hiddenUnread}) ${BASE_TITLE}`;
}

function parseMessage(id: string, v: unknown, deviceId: string): ChatMessage | null {
  if (!v || typeof v !== "object") return null;
  const m = v as Record<string, unknown>;
  if (
    typeof m.sender !== "string" ||
    typeof m.text !== "string" ||
    typeof m.senderId !== "string" ||
    typeof m.timestamp !== "number" ||
    !isLangCode(m.sourceLang)
  ) {
    return null; // defensive: ignore anything that doesn't match the schema
  }
  return {
    id,
    sender: m.sender.slice(0, MAX_NAME_LENGTH),
    senderId: m.senderId,
    text: m.text.slice(0, MAX_MESSAGE_LENGTH),
    sourceLang: m.sourceLang,
    timestamp: m.timestamp,
    mine: m.senderId === deviceId,
    replyTo: parseReply(m.replyTo, deviceId),
  };
}

function sortedValues(map: Map<string, ChatMessage>): ChatMessage[] {
  // Push IDs sort chronologically as plain strings (same order as orderByKey()).
  return [...map.values()].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

export function useRoom(roomHash: string) {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [status, setStatus] = useState<RoomStatus>("loading");
  const [connected, setConnected] = useState(true);
  const [pendingIds, setPendingIds] = useState<ReadonlySet<string>>(() => new Set());
  const [hasMore, setHasMore] = useState(false);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const deviceIdRef = useRef<string>("");
  // Messages are append-only (rules forbid edits/deletes), so everything received is kept:
  // the live window can slide forward without opening gaps to pages loaded earlier.
  const allRef = useRef<Map<string, ChatMessage>>(new Map());
  const loadingOlderRef = useRef(false);
  const hasMoreRef = useRef(false);

  useEffect(() => {
    const db = getDb();
    const deviceId = getDeviceId();
    deviceIdRef.current = deviceId;
    const all = new Map<string, ChatMessage>();
    allRef.current = all;
    let initial = true;

    const q = query(ref(db, `rooms/${roomHash}/messages`), orderByKey(), limitToLast(LIVE_LIMIT));
    const unsubMessages = onValue(
      q,
      (snap) => {
        let incoming = 0;
        let count = 0;
        snap.forEach((child) => {
          count++;
          const msg = child.key ? parseMessage(child.key, child.val(), deviceId) : null;
          if (msg && !all.has(msg.id)) {
            all.set(msg.id, msg);
            if (!initial && !msg.mine) incoming++;
          }
        });
        if (incoming > 0) {
          if (!mutedStore.get()) playIncomingSound();
          if (document.hidden) bumpTitle();
        }
        if (initial) {
          hasMoreRef.current = count >= LIVE_LIMIT;
          setHasMore(hasMoreRef.current);
        }
        initial = false;
        setMessages(sortedValues(all));
        setStatus("ready");
      },
      () => setStatus("error"),
    );

    let wasConnected = false;
    let graceTimer: ReturnType<typeof setTimeout> | null = setTimeout(() => {
      graceTimer = null;
      if (!wasConnected) setConnected(false);
    }, 4000);
    const unsubConn = onValue(ref(db, ".info/connected"), (snap) => {
      const isUp = snap.val() === true;
      if (isUp) wasConnected = true;
      // Ignore the initial "false" while the first connection is being established.
      if (isUp || !graceTimer) setConnected(isUp);
    });

    const onVisible = () => {
      if (!document.hidden) {
        hiddenUnread = 0;
        document.title = BASE_TITLE;
      }
    };
    document.addEventListener("visibilitychange", onVisible);

    return () => {
      unsubMessages();
      unsubConn();
      if (graceTimer) clearTimeout(graceTimer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [roomHash]);

  /** Fetches the page of messages before the oldest one loaded so far. */
  const loadOlder = useCallback(async () => {
    const all = allRef.current;
    if (loadingOlderRef.current || !hasMoreRef.current || all.size === 0) return;
    loadingOlderRef.current = true;
    setLoadingOlder(true);
    try {
      let oldest: string | null = null;
      for (const id of all.keys()) if (oldest === null || id < oldest) oldest = id;
      const snap = await get(
        query(ref(getDb(), `rooms/${roomHash}/messages`), orderByKey(), endBefore(oldest), limitToLast(PAGE_SIZE)),
      );
      if (allRef.current !== all) return; // room changed meanwhile
      let count = 0;
      snap.forEach((child) => {
        count++;
        const msg = child.key ? parseMessage(child.key, child.val(), deviceIdRef.current) : null;
        if (msg) all.set(msg.id, msg);
      });
      hasMoreRef.current = count >= PAGE_SIZE;
      setHasMore(hasMoreRef.current);
      setMessages(sortedValues(all));
    } catch {
      // Keep what we have; the user can scroll up again to retry.
    } finally {
      loadingOlderRef.current = false;
      setLoadingOlder(false);
    }
  }, [roomHash]);

  const send = useCallback(
    async (sender: string, text: string, sourceLang: LangCode, replyTo?: ChatMessage | null) => {
      const db = getDb();
      const msgRef = push(ref(db, `rooms/${roomHash}/messages`));
      const id = msgRef.key!;
      setPendingIds((prev) => new Set(prev).add(id));
      try {
        await set(msgRef, {
          sender: sender.trim().slice(0, MAX_NAME_LENGTH),
          senderId: deviceIdRef.current || getDeviceId(),
          text: text.slice(0, MAX_MESSAGE_LENGTH),
          sourceLang,
          timestamp: serverTimestamp(),
          ...(replyTo
            ? {
                replyTo: {
                  id: replyTo.id,
                  senderId: replyTo.senderId,
                  sender: replyTo.sender,
                  text: Array.from(replyTo.text).slice(0, REPLY_SNIPPET_CHARS).join(""),
                  sourceLang: replyTo.sourceLang,
                },
              }
            : {}),
        });
        notifyPush(roomHash, id); // stored → let the other devices know
      } finally {
        setPendingIds((prev) => {
          const next = new Set(prev);
          next.delete(id);
          return next;
        });
      }
    },
    [roomHash],
  );

  return { messages, status, connected, pendingIds, send, hasMore, loadingOlder, loadOlder };
}
