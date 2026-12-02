import "server-only";
import webpush from "web-push";

/**
 * Web Push sending (VAPID + aes128gcm payload encryption via the `web-push` library).
 * VAPID_PRIVATE_KEY is server-only; only the public key is NEXT_PUBLIC_.
 */

// Push services of all major browsers. Endpoints come from the (client-writable) database,
// so anything else is refused → the server can't be abused to call arbitrary URLs (SSRF).
const ALLOWED_HOSTS = new Set([
  "fcm.googleapis.com", // Chrome, Edge (Android), Samsung Internet, Opera
  "android.googleapis.com",
  "updates.push.services.mozilla.com", // Firefox
  "web.push.apple.com", // Safari / iOS home-screen apps
]);
const ALLOWED_SUFFIXES = [".notify.windows.com", ".push.apple.com"]; // Edge (Windows), Apple

export function isAllowedEndpoint(endpoint: string): boolean {
  let url: URL;
  try {
    url = new URL(endpoint);
  } catch {
    return false;
  }
  if (url.protocol !== "https:" || url.username || url.password) return false;
  // Local tests only (never on Vercel): a fake push service on a fixed host:port.
  const testHost = process.env.VERCEL ? undefined : process.env.PUSH_TEST_ENDPOINT_HOST;
  if (testHost && url.host === testHost) return true;
  if (url.port) return false;
  const host = url.hostname.toLowerCase();
  return ALLOWED_HOSTS.has(host) || ALLOWED_SUFFIXES.some((s) => host.endsWith(s));
}

export interface VapidConfig {
  subject: string;
  publicKey: string;
  privateKey: string;
}

export function getVapid(): VapidConfig | null {
  const publicKey = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY;
  const privateKey = process.env.VAPID_PRIVATE_KEY;
  if (!publicKey || !privateKey) return null;
  const prodHost = process.env.VERCEL_PROJECT_PRODUCTION_URL;
  const subject = process.env.VAPID_SUBJECT || (prodHost ? `https://${prodHost}` : "https://askimchat.invalid");
  return { subject, publicKey, privateKey };
}

export interface PushTarget {
  endpoint: string;
  p256dh: string;
  auth: string;
}

/** Sends one encrypted push message; returns the push service's HTTP status (0 = network error). */
export async function sendPush(target: PushTarget, payload: string, vapid: VapidConfig): Promise<number> {
  const details = webpush.generateRequestDetails(
    { endpoint: target.endpoint, keys: { p256dh: target.p256dh, auth: target.auth } },
    payload,
    {
      vapidDetails: vapid,
      TTL: 12 * 3600, // undelivered after 12 h (phone off) → dropped
      urgency: "high",
      contentEncoding: "aes128gcm",
    },
  );
  const headers: Record<string, string> = {};
  for (const [k, v] of Object.entries(details.headers)) {
    if (k.toLowerCase() !== "content-length") headers[k] = String(v);
  }
  try {
    const res = await fetch(details.endpoint, {
      method: details.method,
      headers,
      body: details.body ? new Uint8Array(details.body) : undefined,
      redirect: "manual",
      signal: AbortSignal.timeout(10_000),
      cache: "no-store",
    });
    await res.arrayBuffer().catch(() => undefined);
    return res.status;
  } catch {
    return 0;
  }
}
