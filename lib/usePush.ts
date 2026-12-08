"use client";

import { useCallback, useEffect, useSyncExternalStore } from "react";
import { isDmKey } from "./chatKey";
import type { LangCode } from "./languages";
import { clearChatNotifications, enablePush, pushStatusStore, startPresence, syncPush, type PushStatus } from "./push";

/** Notification permission (null until hydrated). */
export function usePushStatus(): PushStatus | null {
  return useSyncExternalStore<PushStatus | null>(pushStatusStore.subscribe, pushStatusStore.get, () => null);
}

/**
 * Keeps this device registered for the account's 1:1 chats while signed in
 * (one registration covers every 1:1 chat, including ones that don't exist yet).
 */
export function useAccountPush(uid: string | null, lang: LangCode | null, muted: boolean) {
  const status = usePushStatus();
  useEffect(() => {
    if (status !== "granted" || !uid || !lang) return;
    syncPush({ uid }, lang, muted).catch((err) => console.warn("Push sync failed", err));
  }, [status, uid, lang, muted]);
}

/** Push notifications + presence for the open chat. `uid`: signed-in account, if any. */
export function usePush(chatKey: string, lang: LangCode, muted: boolean, uid?: string) {
  const status = usePushStatus();

  useEffect(() => startPresence(chatKey), [chatKey]);

  // Permission granted → keep this device's room registration (endpoint, language, mute) up to date.
  useEffect(() => {
    if (status !== "granted" || isDmKey(chatKey)) return;
    syncPush({ chatKey }, lang, muted).catch((err) => console.warn("Push sync failed", err));
  }, [status, chatKey, lang, muted]);

  // Opening the chat counts as reading its notifications.
  useEffect(() => {
    const onVisible = () => {
      if (!document.hidden) void clearChatNotifications(chatKey);
    };
    onVisible();
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, [chatKey]);

  const enable = useCallback(
    () => enablePush([...(isDmKey(chatKey) ? [] : [{ chatKey }]), ...(uid ? [{ uid }] : [])], lang, muted),
    [chatKey, lang, muted, uid],
  );

  return { status, enable };
}
