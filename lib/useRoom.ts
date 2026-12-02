"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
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
import { getDeviceId, mutedStore } from "./session";
import { playIncomingSound } from "./sound";

export interface ChatMessage {
  id: string;
  sender: string;
  senderId: string;
  text: string;
  sourceLang: LangCode;
  timestamp: number;
  mine: boolean;
}

export type RoomStatus = "loading" | "ready" | "error";

const HISTORY_LIMIT = 200;
const BASE_TITLE = "Polyglot Chat";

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
  };
}

export function useRoom(roomHash: string) {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [status, setStatus] = useState<RoomStatus>("loading");
  const [connected, setConnected] = useState(true);
  const [pendingIds, setPendingIds] = useState<ReadonlySet<string>>(() => new Set());
  const deviceIdRef = useRef<string>("");

  useEffect(() => {
    const db = getDb();
    const deviceId = getDeviceId();
    deviceIdRef.current = deviceId;
    const known = new Set<string>();
    let initial = true;

    const q = query(ref(db, `rooms/${roomHash}/messages`), orderByKey(), limitToLast(HISTORY_LIMIT));
    const unsubMessages = onValue(
      q,
      (snap) => {
        const list: ChatMessage[] = [];
        snap.forEach((child) => {
          const msg = child.key ? parseMessage(child.key, child.val(), deviceId) : null;
          if (msg) list.push(msg);
        });
        let incoming = 0;
        for (const m of list) {
          if (!known.has(m.id)) {
            known.add(m.id);
            if (!initial && !m.mine) incoming++;
          }
        }
        if (incoming > 0) {
          if (!mutedStore.get()) playIncomingSound();
          if (document.hidden) bumpTitle();
        }
        initial = false;
        setMessages(list);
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

  const send = useCallback(
    async (sender: string, text: string, sourceLang: LangCode) => {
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
        });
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

  return { messages, status, connected, pendingIds, send };
}
