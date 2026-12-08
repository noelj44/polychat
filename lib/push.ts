"use client";

import { onDisconnect, ref, remove, serverTimestamp, set } from "firebase/database";
import { getIdToken } from "./account";
import { postWithToken } from "./appToken";
import { chatPath, chatTag, dmIdOf, isDmKey } from "./chatKey";
import { getDb } from "./firebase";
import type { LangCode } from "./languages";
import { getDeviceId } from "./session";

/**
 * Web Push on the client:
 * - one PushSubscription per device (VAPID public key below), registered together with the
 *   device's language and mute state
 *   - per room under rooms/<hash>/push/<deviceId>
 *   - once per account under users/<uid>/push/<deviceId> (covers all 1:1 chats, also new ones)
 * - presence (<chat>/presence/<deviceId>) while the chat is visible → no notification
 *   for messages the user is already looking at
 * - after sending, the sender's app asks /api/push/notify to notify the others
 */
const VAPID_PUBLIC_KEY = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY ?? "";
const PRESENCE_INTERVAL_MS = 20_000;
const SW_READY_TIMEOUT_MS = 20_000;

export type PushStatus = "unsupported" | "default" | "denied" | "granted";

export function pushSupported(): boolean {
  return (
    typeof window !== "undefined" &&
    process.env.NODE_ENV === "production" && // the service worker is only registered in production
    VAPID_PUBLIC_KEY.length > 0 &&
    "serviceWorker" in navigator &&
    "PushManager" in window &&
    "Notification" in window
  );
}

function readStatus(): PushStatus {
  if (!pushSupported()) return "unsupported";
  const p = Notification.permission;
  return p === "granted" ? "granted" : p === "denied" ? "denied" : "default";
}

const statusListeners = new Set<() => void>();

/** Notification permission as an external store (re-read on focus/visibility and permission changes). */
export const pushStatusStore = {
  get: readStatus,
  refresh() {
    statusListeners.forEach((l) => l());
  },
  subscribe(listener: () => void) {
    statusListeners.add(listener);
    document.addEventListener("visibilitychange", listener);
    window.addEventListener("focus", listener);
    let perm: PermissionStatus | null = null;
    navigator.permissions
      ?.query({ name: "notifications" as PermissionName })
      .then((p) => {
        perm = p;
        p.addEventListener("change", listener);
      })
      .catch(() => undefined);
    return () => {
      statusListeners.delete(listener);
      document.removeEventListener("visibilitychange", listener);
      window.removeEventListener("focus", listener);
      perm?.removeEventListener("change", listener);
    };
  },
};

function base64UrlToBytes(value: string): Uint8Array<ArrayBuffer> {
  const b64 = (value + "=".repeat((4 - (value.length % 4)) % 4)).replace(/-/g, "+").replace(/_/g, "/");
  const raw = atob(b64);
  const out = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

function sameBytes(a: ArrayBuffer | null | undefined, b: Uint8Array): boolean {
  if (!a || a.byteLength !== b.length) return false;
  const view = new Uint8Array(a);
  return view.every((v, i) => v === b[i]);
}

async function swRegistration(): Promise<ServiceWorkerRegistration> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error("service worker not ready")), SW_READY_TIMEOUT_MS);
  });
  try {
    return await Promise.race([navigator.serviceWorker.ready, timeout]);
  } finally {
    clearTimeout(timer);
  }
}

async function currentSubscription(): Promise<PushSubscription> {
  const reg = await swRegistration();
  const key = base64UrlToBytes(VAPID_PUBLIC_KEY);
  let sub = await reg.pushManager.getSubscription();
  // Subscribed with a different server key (e.g. rotated) → the push service would reject us.
  if (sub && !sameBytes(sub.options?.applicationServerKey, key)) {
    await sub.unsubscribe().catch(() => undefined);
    sub = null;
  }
  return sub ?? reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
}

/** Last registration written per database path (skips identical rewrites). */
const lastWritten = new Map<string, string>();
let queue: Promise<unknown> = Promise.resolve();

/** Where this device registers for a chat: the room itself, or the account for 1:1 chats. */
function registrationPath(target: { chatKey: string } | { uid: string }): string | null {
  if ("uid" in target) return `users/${target.uid}/push/${getDeviceId()}`;
  return isDmKey(target.chatKey) ? null : `${chatPath(target.chatKey)}/push/${getDeviceId()}`;
}

/** Ensures a push subscription exists and is registered (idempotent, serialized). */
export function syncPush(target: { chatKey: string } | { uid: string }, lang: LangCode, muted: boolean): Promise<void> {
  const path = registrationPath(target);
  const run = async () => {
    const json = (await currentSubscription()).toJSON();
    const endpoint = json.endpoint;
    const p256dh = json.keys?.p256dh;
    const auth = json.keys?.auth;
    if (!endpoint || !p256dh || !auth) throw new Error("incomplete push subscription");
    if (!path) return;
    const signature = JSON.stringify([endpoint, p256dh, auth, lang, muted]);
    if (lastWritten.get(path) === signature) return;
    await set(ref(getDb(), path), {
      endpoint,
      p256dh,
      auth,
      lang,
      muted,
      ts: serverTimestamp(),
    });
    lastWritten.set(path, signature);
  };
  const result = queue.then(run, run);
  queue = result.catch(() => undefined);
  return result;
}

/** Asks for permission (must run inside a user gesture) and registers the device. */
export async function enablePush(
  targets: Array<{ chatKey: string } | { uid: string }>,
  lang: LangCode,
  muted: boolean,
): Promise<"ok" | "denied" | "dismissed" | "failed"> {
  if (!pushSupported()) return "failed";
  let permission: NotificationPermission;
  try {
    permission = await Notification.requestPermission();
  } catch {
    return "failed";
  }
  pushStatusStore.refresh();
  if (permission !== "granted") return permission === "denied" ? "denied" : "dismissed";
  try {
    await Promise.all(targets.map((t) => syncPush(t, lang, muted)));
    return "ok";
  } catch (err) {
    console.warn("Push subscription failed", err);
    return "failed";
  }
}

/** Leaving a room → this device gets no more notifications from it. */
export async function removePush(roomHash: string): Promise<void> {
  const path = registrationPath({ chatKey: roomHash });
  if (!path) return;
  lastWritten.delete(path);
  await remove(ref(getDb(), path)).catch(() => undefined);
}

/**
 * Fire-and-forget: notify the other side about a stored message. 1:1 chats send the account's
 * ID token: the server reads the chat with exactly the sender's database rights.
 */
export function notifyPush(chatKey: string, messageId: string): void {
  if (!VAPID_PUBLIC_KEY) return;
  void (async () => {
    if (!isDmKey(chatKey)) {
      await postWithToken("/api/push/notify", { roomHash: chatKey, messageId }, { keepalive: true });
      return;
    }
    const idToken = await getIdToken();
    if (!idToken) return;
    await postWithToken(
      "/api/push/notify",
      { dmId: dmIdOf(chatKey), messageId },
      { keepalive: true, headers: { authorization: `Bearer ${idToken}` } },
    );
  })().catch(() => undefined);
}

/** Marks this device as "looking at the chat" while the page is visible. Returns a cleanup. */
export function startPresence(chatKey: string): () => void {
  const presenceRef = ref(getDb(), `${chatPath(chatKey)}/presence/${getDeviceId()}`);
  let timer: ReturnType<typeof setInterval> | null = null;
  const beat = () => {
    set(presenceRef, serverTimestamp()).catch(() => undefined);
  };
  const show = () => {
    if (timer) return;
    onDisconnect(presenceRef).remove().catch(() => undefined);
    beat();
    timer = setInterval(beat, PRESENCE_INTERVAL_MS);
  };
  const hide = () => {
    if (timer) clearInterval(timer);
    timer = null;
    remove(presenceRef).catch(() => undefined);
  };
  const onVisibility = () => (document.hidden ? hide() : show());
  document.addEventListener("visibilitychange", onVisibility);
  window.addEventListener("pagehide", hide);
  window.addEventListener("pageshow", onVisibility);
  onVisibility();
  return () => {
    document.removeEventListener("visibilitychange", onVisibility);
    window.removeEventListener("pagehide", hide);
    window.removeEventListener("pageshow", onVisibility);
    hide();
    onDisconnect(presenceRef).cancel().catch(() => undefined);
  };
}

/** The chat is visible → its notifications are read: close them and update the app badge. */
export async function clearChatNotifications(chatKey: string): Promise<void> {
  try {
    if (!("serviceWorker" in navigator)) return;
    const reg = await navigator.serviceWorker.getRegistration();
    if (!reg) return;
    const room = chatTag(chatKey);
    const list = await reg.getNotifications();
    let open = 0;
    for (const n of list) {
      const data = n.data as { room?: unknown } | null;
      if (!data || data.room === room) n.close();
      else open++;
    }
    const nav = navigator as Navigator & {
      setAppBadge?: (n?: number) => Promise<void>;
      clearAppBadge?: () => Promise<void>;
    };
    if (open > 0) await nav.setAppBadge?.(open);
    else await nav.clearAppBadge?.();
  } catch {
    /* best effort */
  }
}
