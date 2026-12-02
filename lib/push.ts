"use client";

import { onDisconnect, ref, remove, serverTimestamp, set } from "firebase/database";
import { postWithToken } from "./appToken";
import { getDb } from "./firebase";
import type { LangCode } from "./languages";
import { getDeviceId } from "./session";

/**
 * Web Push on the client:
 * - one PushSubscription per device (VAPID public key below), registered per room under
 *   rooms/<hash>/push/<deviceId> together with the device's language and mute state
 * - presence (rooms/<hash>/presence/<deviceId>) while the chat is visible → no notification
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

let lastWritten = "";
let queue: Promise<unknown> = Promise.resolve();

/** Ensures a push subscription exists and is registered for this room (idempotent, serialized). */
export function syncPush(roomHash: string, lang: LangCode, muted: boolean): Promise<void> {
  const run = async () => {
    const json = (await currentSubscription()).toJSON();
    const endpoint = json.endpoint;
    const p256dh = json.keys?.p256dh;
    const auth = json.keys?.auth;
    if (!endpoint || !p256dh || !auth) throw new Error("incomplete push subscription");
    const signature = JSON.stringify([roomHash, endpoint, p256dh, auth, lang, muted]);
    if (signature === lastWritten) return;
    await set(ref(getDb(), `rooms/${roomHash}/push/${getDeviceId()}`), {
      endpoint,
      p256dh,
      auth,
      lang,
      muted,
      ts: serverTimestamp(),
    });
    lastWritten = signature;
  };
  const result = queue.then(run, run);
  queue = result.catch(() => undefined);
  return result;
}

/** Asks for permission (must run inside a user gesture) and registers the device for this room. */
export async function enablePush(
  roomHash: string,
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
    await syncPush(roomHash, lang, muted);
    return "ok";
  } catch (err) {
    console.warn("Push subscription failed", err);
    return "failed";
  }
}

/** Leaving a room → this device gets no more notifications from it. */
export async function removePush(roomHash: string): Promise<void> {
  lastWritten = "";
  await remove(ref(getDb(), `rooms/${roomHash}/push/${getDeviceId()}`)).catch(() => undefined);
}

/** Fire-and-forget: notify the other devices of the room about a stored message. */
export function notifyPush(roomHash: string, messageId: string): void {
  if (!VAPID_PUBLIC_KEY) return;
  postWithToken("/api/push/notify", { roomHash, messageId }, { keepalive: true }).catch(() => undefined);
}

/** Marks this device as "looking at the chat" while the page is visible. Returns a cleanup. */
export function startPresence(roomHash: string): () => void {
  const presenceRef = ref(getDb(), `rooms/${roomHash}/presence/${getDeviceId()}`);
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
export async function clearRoomNotifications(roomHash: string): Promise<void> {
  try {
    if (!("serviceWorker" in navigator)) return;
    const reg = await navigator.serviceWorker.getRegistration();
    if (!reg) return;
    const room = roomHash.slice(0, 16);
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
