"use client";

import { limitToLast, onValue, orderByKey, query, ref } from "firebase/database";
import { useEffect, useMemo, useState } from "react";
import type { Profile } from "./account";
import { chatPath, DM_ID_RE, dmKey, peerOf } from "./chatKey";
import type { RoomEntry } from "./chats";
import { getDb } from "./firebase";
import { isLangCode, MAX_MESSAGE_LENGTH, type LangCode } from "./languages";
import type { MediaKind } from "./photoCrypto";
import { getDeviceId } from "./session";
import { useProfiles } from "./useProfiles";

export interface LastMessage {
  id: string;
  text: string;
  media?: MediaKind;
  sourceLang: LangCode;
  timestamp: number;
  mine: boolean;
}

export interface ChatListItem {
  key: string;
  kind: "room" | "dm";
  /** Room name or the partner's display name ("" while loading). */
  title: string;
  /** 1:1 chats: the partner. */
  partnerUid?: string;
  partner?: Profile | null;
  last?: LastMessage;
  /** Sort key: newest activity first. */
  activity: number;
  unread: boolean;
}

function parseLast(snap: { forEach: (cb: (c: { key: string | null; val: () => unknown }) => void) => void }, uid: string | null) {
  let out: LastMessage | null = null;
  snap.forEach((child) => {
    const m = child.val() as Record<string, unknown> | null;
    if (!child.key || !m || typeof m.timestamp !== "number" || !isLangCode(m.sourceLang)) return;
    const kind = m.media && typeof m.media === "object" ? (m.media as Record<string, unknown>).kind : undefined;
    const media = kind === "image" || kind === "video" ? kind : undefined;
    if (!media && typeof m.text !== "string") return;
    out = {
      id: child.key,
      text: media ? "" : (m.text as string).slice(0, MAX_MESSAGE_LENGTH),
      ...(media ? { media } : {}),
      sourceLang: m.sourceLang,
      timestamp: m.timestamp,
      mine: uid && typeof m.uid === "string" ? m.uid === uid : m.senderId === getDeviceId(),
    };
  });
  return out;
}

/**
 * The combined chat list: rooms joined on this device + the account's 1:1 chats, each with its
 * newest message (one small live query per chat), newest activity first.
 */
export function useChatList(rooms: RoomEntry[], uid: string | null, read: Record<string, number>) {
  // 1:1 chats of the account: users/<uid>/chats/<dmId> = time of the last message.
  const [dmIndex, setDmIndex] = useState<{ uid: string; chats: Record<string, number> } | null>(null);
  useEffect(() => {
    if (!uid) return;
    return onValue(
      ref(getDb(), `users/${uid}/chats`),
      (snap) => {
        const chats: Record<string, number> = {};
        for (const [dmId, ts] of Object.entries((snap.val() as Record<string, unknown> | null) ?? {})) {
          if (DM_ID_RE.test(dmId) && typeof ts === "number" && dmId.split("_").includes(uid)) chats[dmId] = ts;
        }
        setDmIndex({ uid, chats });
      },
      () => setDmIndex({ uid, chats: {} }),
    );
  }, [uid]);
  const dms = useMemo(() => (dmIndex && dmIndex.uid === uid ? dmIndex.chats : {}), [dmIndex, uid]);
  const dmLoading = Boolean(uid) && dmIndex?.uid !== uid;

  const keys = useMemo(
    () => [...rooms.map((r) => r.roomHash), ...Object.keys(dms).map(dmKey)],
    [rooms, dms],
  );
  const keysId = keys.join(",");

  // Newest message per chat.
  const [lastByKey, setLastByKey] = useState<Record<string, LastMessage | null>>({});
  useEffect(() => {
    if (!keysId) return;
    const unsubs = keysId.split(",").map((key) =>
      onValue(
        query(ref(getDb(), `${chatPath(key)}/messages`), orderByKey(), limitToLast(1)),
        (snap) => setLastByKey((prev) => ({ ...prev, [key]: parseLast(snap, uid) })),
        () => setLastByKey((prev) => ({ ...prev, [key]: null })),
      ),
    );
    return () => unsubs.forEach((u) => u());
  }, [keysId, uid]);

  const partnerUids = useMemo(() => (uid ? Object.keys(dms).map((id) => peerOf(id, uid)) : []), [dms, uid]);
  const profiles = useProfiles(partnerUids);

  const items = useMemo<ChatListItem[]>(() => {
    const list: ChatListItem[] = [];
    for (const r of rooms) {
      const last = lastByKey[r.roomHash] ?? undefined;
      list.push({
        key: r.roomHash,
        kind: "room",
        title: r.roomName,
        last,
        activity: Math.max(last?.timestamp ?? 0, r.joinedAt),
        unread: Boolean(last && !last.mine && last.timestamp > (read[r.roomHash] ?? 0)),
      });
    }
    if (uid) {
      for (const [dmId, ts] of Object.entries(dms)) {
        const key = dmKey(dmId);
        const partnerUid = peerOf(dmId, uid);
        const partner = profiles[partnerUid];
        const last = lastByKey[key] ?? undefined;
        list.push({
          key,
          kind: "dm",
          title: partner?.name ?? "",
          partnerUid,
          partner,
          last,
          activity: Math.max(last?.timestamp ?? 0, ts),
          unread: Boolean(last && !last.mine && last.timestamp > (read[key] ?? 0)),
        });
      }
    }
    return list.sort((a, b) => b.activity - a.activity);
  }, [rooms, dms, uid, profiles, lastByKey, read]);

  return { items, loading: dmLoading };
}
