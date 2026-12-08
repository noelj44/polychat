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
import { expireViewOnce, uploadMedia, type MediaKind } from "./media";
import { isLangCode, MAX_MESSAGE_LENGTH, MAX_NAME_LENGTH, type LangCode } from "./languages";
import { notifyPush } from "./push";
import { getDeviceId, mutedStore } from "./session";
import { playIncomingSound } from "./sound";

/**
 * Quoted message of a reply. For text: `text` is the start of the original text (rules
 * enforce the match). For photos/videos: `kind` instead, `text` is "".
 */
export interface ReplyRef {
  id: string;
  senderId: string;
  sender: string;
  text: string;
  kind?: MediaKind;
  sourceLang: LangCode;
  mine: boolean;
}

/** End-to-end encrypted photo or video (see lib/media.ts). */
export interface ChatMedia {
  id: string;
  kind: MediaKind;
  w: number;
  h: number;
  viewOnce: boolean;
  /** Seconds (videos only). */
  dur?: number;
  /** Front-camera video: shown mirrored, like the live preview (videos only). */
  mirror?: boolean;
  /** Picked from the device gallery instead of captured live (set by the sender's app; a hint, not proof). */
  gallery?: boolean;
}

export interface ChatMessage {
  id: string;
  sender: string;
  senderId: string;
  /** "" for photo/video messages. */
  text: string;
  media?: ChatMedia;
  sourceLang: LangCode;
  timestamp: number;
  mine: boolean;
  replyTo?: ReplyRef;
}

/** What the camera / gallery hands over for sending. */
export interface OutgoingMedia {
  kind: MediaKind;
  bytes: Uint8Array<ArrayBuffer>;
  w: number;
  h: number;
  dur?: number;
  /** Recorded with the front camera → play mirrored. */
  mirror?: boolean;
  /** Picked from the gallery (shown to the recipient as "From gallery"). */
  gallery?: boolean;
}

/** Characters of the quoted text stored with a reply (whole code points → always a prefix). */
const REPLY_SNIPPET_CHARS = 120;
const PUSH_ID_RE = /^[A-Za-z0-9_-]{20}$/;
const MEDIA_ID_RE = /^[a-f0-9]{32}$/;
const isMediaKind = (v: unknown): v is MediaKind => v === "image" || v === "video";

function parseMedia(v: unknown): ChatMedia | null {
  if (!v || typeof v !== "object") return null;
  const m = v as Record<string, unknown>;
  if (
    typeof m.id !== "string" ||
    !MEDIA_ID_RE.test(m.id) ||
    !isMediaKind(m.kind) ||
    typeof m.w !== "number" ||
    typeof m.h !== "number" ||
    !(m.w >= 1 && m.h >= 1) ||
    typeof m.viewOnce !== "boolean" ||
    // Videos are always view once (enforced by the rules; storage stays small).
    (m.kind === "video" && !(typeof m.dur === "number" && m.dur > 0 && m.viewOnce))
  ) {
    return null;
  }
  return {
    id: m.id,
    kind: m.kind,
    w: m.w,
    h: m.h,
    viewOnce: m.viewOnce,
    ...(m.kind === "video" ? { dur: m.dur as number, ...(m.mirror === true ? { mirror: true } : {}) } : {}),
    ...(m.gallery === true ? { gallery: true } : {}),
  };
}

/** Reference stored with a reply (snippet for text, kind for media; rules check both). */
function replyPayload(to: ChatMessage) {
  const base = { id: to.id, senderId: to.senderId, sender: to.sender, sourceLang: to.sourceLang };
  return to.media
    ? { ...base, kind: to.media.kind }
    : { ...base, text: Array.from(to.text).slice(0, REPLY_SNIPPET_CHARS).join("") };
}

function parseReply(v: unknown, deviceId: string): ReplyRef | undefined {
  if (!v || typeof v !== "object") return undefined;
  const r = v as Record<string, unknown>;
  if (
    typeof r.id !== "string" ||
    !PUSH_ID_RE.test(r.id) ||
    typeof r.senderId !== "string" ||
    typeof r.sender !== "string" ||
    !(typeof r.text === "string" || isMediaKind(r.kind)) ||
    !isLangCode(r.sourceLang)
  ) {
    return undefined;
  }
  return {
    id: r.id,
    senderId: r.senderId,
    sender: r.sender.slice(0, MAX_NAME_LENGTH),
    text: typeof r.text === "string" ? r.text.slice(0, 300) : "",
    ...(typeof r.text !== "string" && isMediaKind(r.kind) ? { kind: r.kind } : {}),
    sourceLang: r.sourceLang,
    mine: r.senderId === deviceId,
  };
}

export type RoomStatus = "loading" | "ready" | "error";

/** Newest messages kept live; older ones are fetched page by page on scroll-up. */
const LIVE_LIMIT = 200;
const PAGE_SIZE = 200;
const BASE_TITLE = "PolyChat";

let hiddenUnread = 0;
function bumpTitle() {
  hiddenUnread++;
  document.title = `(${hiddenUnread}) ${BASE_TITLE}`;
}

function parseMessage(id: string, v: unknown, deviceId: string): ChatMessage | null {
  if (!v || typeof v !== "object") return null;
  const m = v as Record<string, unknown>;
  const media = m.media === undefined ? undefined : parseMedia(m.media);
  if (
    typeof m.sender !== "string" ||
    typeof m.senderId !== "string" ||
    typeof m.timestamp !== "number" ||
    !isLangCode(m.sourceLang) ||
    media === null ||
    (media === undefined) !== (typeof m.text === "string")
  ) {
    return null; // defensive: ignore anything that doesn't match the schema
  }
  return {
    id,
    sender: m.sender.slice(0, MAX_NAME_LENGTH),
    senderId: m.senderId,
    text: media ? "" : (m.text as string).slice(0, MAX_MESSAGE_LENGTH),
    ...(media ? { media } : {}),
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
  const [openedIds, setOpenedIds] = useState<ReadonlySet<string>>(() => new Set());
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
          // Unopened view-once media expires (no server code on the free plan → clients clean up).
          const viewOnce = [...all.values()].filter((x) => x.media?.viewOnce).map((x) => ({ id: x.media!.id, timestamp: x.timestamp }));
          if (viewOnce.length) setTimeout(() => void expireViewOnce(roomHash, viewOnce), 5_000);
        }
        initial = false;
        setMessages(sortedValues(all));
        setStatus("ready");
      },
      () => setStatus("error"),
    );

    // View-once media that has been opened (one tiny marker per opened item).
    const unsubViews = onValue(
      ref(db, `rooms/${roomHash}/views`),
      (snap) => setOpenedIds(new Set(Object.keys((snap.val() as Record<string, unknown> | null) ?? {}))),
      () => {},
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
      unsubViews();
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
          ...(replyTo ? { replyTo: replyPayload(replyTo) } : {}),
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

  /** Encrypts + uploads the photo/video, then posts the message that references it. */
  const sendMedia = useCallback(
    async (
      sender: string,
      sourceLang: LangCode,
      media: OutgoingMedia,
      viewOnce: boolean,
      key: CryptoKey,
      replyTo?: ChatMessage | null,
      onProgress?: (fraction: number) => void,
    ) => {
      const once = viewOnce || media.kind === "video"; // videos can't be saved in chat
      const mediaId = await uploadMedia(roomHash, key, media.bytes, media.kind, once, onProgress);
      const msgRef = push(ref(getDb(), `rooms/${roomHash}/messages`));
      const id = msgRef.key!;
      setPendingIds((prev) => new Set(prev).add(id));
      try {
        await set(msgRef, {
          sender: sender.trim().slice(0, MAX_NAME_LENGTH),
          senderId: deviceIdRef.current || getDeviceId(),
          media: {
            id: mediaId,
            kind: media.kind,
            w: Math.max(1, Math.min(8192, Math.round(media.w))),
            h: Math.max(1, Math.min(8192, Math.round(media.h))),
            viewOnce: once,
            ...(media.kind === "video"
              ? { dur: Math.min(31, Math.max(0.1, Math.round((media.dur ?? 0.1) * 10) / 10)), ...(media.mirror ? { mirror: true } : {}) }
              : {}),
            ...(media.gallery ? { gallery: true } : {}),
          },
          sourceLang,
          timestamp: serverTimestamp(),
          ...(replyTo ? { replyTo: replyPayload(replyTo) } : {}),
        });
        notifyPush(roomHash, id);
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

  return { messages, status, connected, pendingIds, send, sendMedia, openedIds, hasMore, loadingOlder, loadOlder };
}
