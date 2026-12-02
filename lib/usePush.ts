"use client";

import { useCallback, useEffect, useSyncExternalStore } from "react";
import type { LangCode } from "./languages";
import { clearRoomNotifications, enablePush, pushStatusStore, startPresence, syncPush, type PushStatus } from "./push";

/** Push notifications + presence for the open room. `status` is null until hydrated. */
export function usePush(roomHash: string, lang: LangCode, muted: boolean) {
  const status = useSyncExternalStore<PushStatus | null>(pushStatusStore.subscribe, pushStatusStore.get, () => null);

  useEffect(() => startPresence(roomHash), [roomHash]);

  // Permission granted → keep this device's registration (endpoint, language, mute) up to date.
  useEffect(() => {
    if (status !== "granted") return;
    syncPush(roomHash, lang, muted).catch((err) => console.warn("Push sync failed", err));
  }, [status, roomHash, lang, muted]);

  // Opening the chat counts as reading its notifications.
  useEffect(() => {
    const onVisible = () => {
      if (!document.hidden) void clearRoomNotifications(roomHash);
    };
    onVisible();
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, [roomHash]);

  const enable = useCallback(() => enablePush(roomHash, lang, muted), [roomHash, lang, muted]);

  return { status, enable };
}
