import { getLanguage, isLangCode, MAX_MESSAGE_LENGTH, MAX_NAME_LENGTH, type LangCode } from "@/lib/languages";
import { MEDIA_EMOJI, MEDIA_LABELS } from "@/lib/mediaLabels";
import { translateText } from "@/lib/server/gemini";
import { rateLimit } from "@/lib/server/rateLimit";
import { chatTag, DM_ID_RE, dmKey, peerOf } from "@/lib/chatKey";
import { rtdbCreateOnce, rtdbDeleteIf, rtdbGet, RtdbError } from "@/lib/server/rtdb";
import { checkOrigin, getAppSecret, hashedIp, jsonResponse, verifyToken } from "@/lib/server/security";
import { getVapid, isAllowedEndpoint, sendPush, type PushTarget } from "@/lib/server/webpush";

export const maxDuration = 30;

const MAX_BODY_BYTES = 1024;
const ROOM_HASH_RE = /^[a-f0-9]{64}$/;
const PUSH_ID_RE = /^[A-Za-z0-9_-]{20}$/; // Firebase push() keys
const DEVICE_ID_RE = /^[A-Za-z0-9_-]{8,64}$/;
/** Firebase ID token (JWT; the emulator's unsigned tokens have an empty signature part). */
const ID_TOKEN_RE = /^Bearer ([A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]*)$/;
const MAX_ID_TOKEN_LENGTH = 4096;
/** Only messages this young can trigger a notification (old ones can't be replayed). */
const MAX_MESSAGE_AGE_MS = 2 * 60_000;
/** A device that reported presence this recently is looking at the chat → no notification. */
const PRESENCE_WINDOW_MS = 35_000;
const MAX_RECIPIENTS = 20;
const TRANSLATE_BUDGET_MS = 10_000;
/** Encrypted push payloads are limited to 4 KB; stay well below. */
const MAX_PAYLOAD_BYTES = 3_400;

const LIMITS = {
  ip: { limit: 30, windowMs: 60_000 },
  room: { limit: 60, windowMs: 60_000 },
  global: { limit: 600, windowMs: 60_000 },
};

interface StoredMessage {
  sender: string;
  senderId: string;
  /** Sender's account (1:1 chats). */
  uid?: string;
  /** "" for photos/videos. */
  text: string;
  media?: "image" | "video";
  sourceLang: LangCode;
  timestamp: number;
}

interface Subscription extends PushTarget {
  deviceId: string;
  lang: LangCode;
}

function parseMessage(v: unknown): StoredMessage | null {
  if (!v || typeof v !== "object") return null;
  const m = v as Record<string, unknown>;
  const kind = m.media && typeof m.media === "object" ? (m.media as Record<string, unknown>).kind : undefined;
  const media = kind === "image" || kind === "video" ? kind : undefined;
  if (
    typeof m.sender !== "string" ||
    typeof m.senderId !== "string" ||
    (media === undefined && typeof m.text !== "string") ||
    typeof m.timestamp !== "number" ||
    !isLangCode(m.sourceLang)
  ) {
    return null;
  }
  return {
    sender: m.sender.slice(0, MAX_NAME_LENGTH),
    senderId: m.senderId,
    ...(typeof m.uid === "string" ? { uid: m.uid } : {}),
    text: media ? "" : (m.text as string).slice(0, MAX_MESSAGE_LENGTH),
    ...(media ? { media } : {}),
    sourceLang: m.sourceLang,
    timestamp: m.timestamp,
  };
}

function parseSubscriptions(v: unknown): Subscription[] {
  if (!v || typeof v !== "object") return [];
  const out: Subscription[] = [];
  for (const [deviceId, raw] of Object.entries(v as Record<string, unknown>)) {
    if (!DEVICE_ID_RE.test(deviceId) || !raw || typeof raw !== "object") continue;
    const s = raw as Record<string, unknown>;
    if (
      typeof s.endpoint !== "string" ||
      typeof s.p256dh !== "string" ||
      typeof s.auth !== "string" ||
      s.muted === true ||
      !isLangCode(s.lang)
    ) {
      continue;
    }
    out.push({ deviceId, endpoint: s.endpoint, p256dh: s.p256dh, auth: s.auth, lang: s.lang });
  }
  return out;
}

function truncate(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text;
}

function buildPayload(
  msgId: string,
  tag: string,
  lang: LangCode,
  msg: StoredMessage,
  body: string,
  translated: boolean,
): string {
  const base = { v: 1, id: msgId, room: tag, lang, title: msg.sender, ts: msg.timestamp };
  // Complete translation fits → the app can reuse it (no second Gemini call later). Never for the
  // untranslated fallback: the app would store the original as "translated".
  const full = JSON.stringify({ ...base, body, full: true });
  if (translated && Buffer.byteLength(full) <= MAX_PAYLOAD_BYTES) return full;
  return JSON.stringify({ ...base, body: truncate(body, 400), full: false });
}

/**
 * POST /api/push/notify  { roomHash, messageId }  or  { dmId, messageId } + Authorization: Bearer <ID token>
 * Called by the sender's app right after a message was stored. The server re-reads the
 * message from the database (the client can't inject text), notifies the recipients' devices
 * except the sender's and those currently looking at the chat, in the recipient's language.
 * - room: every device registered in the room
 * - 1:1 chat: the partner's devices (registered once per account). All reads use the sender's
 *   ID token, so the database rules decide with the sender's rights; the server has none of its own.
 * Each message notifies at most once (write-once marker in the database).
 */
export async function POST(req: Request): Promise<Response> {
  const origin = checkOrigin(req);
  if (!origin.ok) return jsonResponse({ error: "forbidden", reason: origin.reason }, 403);

  if (!(req.headers.get("content-type") ?? "").toLowerCase().startsWith("application/json")) {
    return jsonResponse({ error: "unsupported_media_type" }, 415);
  }
  if (Number(req.headers.get("content-length") ?? "0") > MAX_BODY_BYTES) {
    return jsonResponse({ error: "payload_too_large" }, 413);
  }

  const secret = getAppSecret();
  if (!secret) return jsonResponse({ error: "server_misconfigured" }, 500);

  const ipLimit = rateLimit(`push:ip:${hashedIp(req, secret)}`, LIMITS.ip.limit, LIMITS.ip.windowMs);
  if (!ipLimit.ok) {
    return jsonResponse({ error: "rate_limited" }, 429, { "retry-after": String(ipLimit.retryAfterSec) });
  }

  let body: unknown;
  try {
    const raw = await req.text();
    if (raw.length > MAX_BODY_BYTES) return jsonResponse({ error: "payload_too_large" }, 413);
    body = JSON.parse(raw);
  } catch {
    return jsonResponse({ error: "invalid_json" }, 400);
  }
  if (!body || typeof body !== "object" || Array.isArray(body)) return jsonResponse({ error: "invalid_body" }, 400);
  const { roomHash, dmId, messageId } = body as Record<string, unknown>;
  let chat: { path: string; key: string; dmId?: string; idToken?: string };
  if (typeof roomHash === "string" && ROOM_HASH_RE.test(roomHash) && dmId === undefined) {
    chat = { path: `rooms/${roomHash}`, key: roomHash };
  } else if (typeof dmId === "string" && DM_ID_RE.test(dmId) && roomHash === undefined) {
    const auth = req.headers.get("authorization") ?? "";
    const idToken = auth.length <= MAX_ID_TOKEN_LENGTH ? ID_TOKEN_RE.exec(auth)?.[1] : undefined;
    if (!idToken) return jsonResponse({ error: "unauthorized" }, 401);
    chat = { path: `dms/${dmId}`, key: dmKey(dmId), dmId, idToken };
  } else {
    return jsonResponse({ error: "invalid_room" }, 400);
  }
  if (typeof messageId !== "string" || !PUSH_ID_RE.test(messageId)) {
    return jsonResponse({ error: "invalid_message" }, 400);
  }

  if (!verifyToken(req.headers.get("x-app-token"), secret)) return jsonResponse({ error: "invalid_token" }, 401);

  const roomLimit = rateLimit(`push:room:${chat.key}`, LIMITS.room.limit, LIMITS.room.windowMs);
  const globalLimit = rateLimit("push:global", LIMITS.global.limit, LIMITS.global.windowMs);
  if (!roomLimit.ok || !globalLimit.ok) return jsonResponse({ error: "rate_limited" }, 429, { "retry-after": "30" });

  const vapid = getVapid();
  if (!vapid) return jsonResponse({ error: "push_unavailable" }, 503);

  const { path: room, idToken } = chat;
  try {
    const msg = parseMessage(await rtdbGet(`${room}/messages/${messageId}`, idToken));
    if (!msg) return jsonResponse({ error: "not_found" }, 404);
    if (Date.now() - msg.timestamp > MAX_MESSAGE_AGE_MS) return jsonResponse({ error: "too_old" }, 409);

    // 1:1: the rules guarantee msg.uid is the account that wrote it, i.e. one of the two members.
    let subsPath = `${room}/push`;
    if (chat.dmId) {
      if (!msg.uid) return jsonResponse({ error: "not_found" }, 404);
      const partner = peerOf(chat.dmId, msg.uid);
      if (partner === msg.uid) return jsonResponse({ sent: 0 }); // notes to self
      subsPath = `users/${partner}/push`;
    }
    const [subsRaw, presenceRaw] = await Promise.all([rtdbGet(subsPath, idToken), rtdbGet(`${room}/presence`, idToken)]);
    const presence = (presenceRaw && typeof presenceRaw === "object" ? presenceRaw : {}) as Record<string, unknown>;
    const recipients = parseSubscriptions(subsRaw)
      .filter((s) => s.deviceId !== msg.senderId)
      .filter((s) => {
        const seen = presence[s.deviceId];
        return !(typeof seen === "number" && seen >= msg.timestamp - PRESENCE_WINDOW_MS);
      })
      .filter((s) => isAllowedEndpoint(s.endpoint))
      .slice(0, MAX_RECIPIENTS);

    if (recipients.length === 0) return jsonResponse({ sent: 0 });

    // At most one notification round per message, even if notify is called repeatedly.
    if (!(await rtdbCreateOnce(`${room}/notified/${messageId}`, idToken))) {
      return jsonResponse({ sent: 0, duplicate: true });
    }

    // One translation per target language (falls back to the original text).
    // Photos/videos: fixed label in the recipient's language, content stays end-to-end encrypted.
    const langs = [...new Set(recipients.map((r) => r.lang))];
    const bodies = new Map<LangCode, { text: string; translated: boolean }>();
    await Promise.all(
      langs.map(async (lang) => {
        if (msg.media) {
          bodies.set(lang, { text: `${MEDIA_EMOJI[msg.media]} ${MEDIA_LABELS[lang][msg.media]}`, translated: false });
          return;
        }
        if (lang === msg.sourceLang) return;
        try {
          const text = await translateText(msg.text, getLanguage(msg.sourceLang), getLanguage(lang), {
            budgetMs: TRANSLATE_BUDGET_MS,
          });
          bodies.set(lang, { text, translated: true });
        } catch (err) {
          console.warn("[push] translation failed, sending original:", (err as Error).message);
        }
      }),
    );

    let sent = 0;
    let removed = 0;
    let failed = 0;
    await Promise.all(
      recipients.map(async (r) => {
        const body = bodies.get(r.lang);
        const payload = buildPayload(messageId, chatTag(chat.key), r.lang, msg, body?.text ?? msg.text, body?.translated ?? false);
        const status = await sendPush(r, payload, vapid);
        if (status >= 200 && status < 300) {
          sent++;
        } else if (status === 404 || status === 410) {
          // Subscription expired or revoked → clean up (only if it wasn't renewed meanwhile).
          // Accounts' registrations can only be removed by their owner (the device re-registers).
          if (!chat.dmId && (await rtdbDeleteIf(`${room}/push/${r.deviceId}`, "endpoint", r.endpoint).catch(() => false))) {
            removed++;
          }
        } else {
          failed++;
          console.warn(`[push] push service answered ${status}`);
        }
      }),
    );
    return jsonResponse({ sent, removed, failed });
  } catch (err) {
    // Token expired/invalid or not a member of the chat → the rules refused the read.
    if (err instanceof RtdbError && (err.status === 401 || err.status === 403)) {
      return jsonResponse({ error: "forbidden" }, 403);
    }
    console.error("[push] notify failed:", (err as Error).message);
    return jsonResponse({ error: "push_failed" }, 502);
  }
}
