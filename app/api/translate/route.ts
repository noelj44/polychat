import { getLanguage, isLangCode, MAX_MESSAGE_LENGTH } from "@/lib/languages";
import { rateLimit } from "@/lib/server/rateLimit";
import { checkOrigin, getAppSecret, hashedIp, jsonResponse, verifyToken } from "@/lib/server/security";
import { translateText, TranslationError } from "@/lib/server/gemini";

const MAX_BODY_BYTES = 8 * 1024;
const ROOM_HASH_RE = /^[a-f0-9]{64}$/;
const DM_ID_RE = /^[A-Za-z0-9]{10,64}_[A-Za-z0-9]{10,64}$/;

const LIMITS = {
  ip: { limit: 30, windowMs: 60_000 },
  room: { limit: 60, windowMs: 60_000 },
  global: { limit: 300, windowMs: 60_000 },
};

/**
 * POST /api/translate
 * Order of checks: origin (403) → content type (415) → size (413) → IP rate limit (429)
 * → body validation (400) → app token (401) → room/global rate limit (429) → Gemini.
 */
export async function POST(req: Request): Promise<Response> {
  const origin = checkOrigin(req);
  if (!origin.ok) return jsonResponse({ error: "forbidden", reason: origin.reason }, 403);

  if (!(req.headers.get("content-type") ?? "").toLowerCase().startsWith("application/json")) {
    return jsonResponse({ error: "unsupported_media_type" }, 415);
  }
  const declaredLength = Number(req.headers.get("content-length") ?? "0");
  if (declaredLength > MAX_BODY_BYTES) return jsonResponse({ error: "payload_too_large" }, 413);

  const secret = getAppSecret();
  if (!secret) return jsonResponse({ error: "server_misconfigured" }, 500);

  const ipLimit = rateLimit(`tr:ip:${hashedIp(req, secret)}`, LIMITS.ip.limit, LIMITS.ip.windowMs);
  if (!ipLimit.ok) {
    return jsonResponse({ error: "rate_limited" }, 429, { "retry-after": String(ipLimit.retryAfterSec) });
  }

  // ---- strict body validation -------------------------------------------
  let raw: string;
  try {
    raw = await req.text();
  } catch {
    return jsonResponse({ error: "invalid_body" }, 400);
  }
  if (raw.length > MAX_BODY_BYTES) return jsonResponse({ error: "payload_too_large" }, 413);

  let body: unknown;
  try {
    body = JSON.parse(raw);
  } catch {
    return jsonResponse({ error: "invalid_json" }, 400);
  }
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return jsonResponse({ error: "invalid_body" }, 400);
  }
  const { text, sourceLang, targetLang, roomHash, dmId } = body as Record<string, unknown>;

  if (typeof text !== "string" || text.trim().length === 0) {
    return jsonResponse({ error: "invalid_text", detail: "text must be a non-empty string" }, 400);
  }
  if (text.length > MAX_MESSAGE_LENGTH) {
    return jsonResponse({ error: "text_too_long", detail: `max ${MAX_MESSAGE_LENGTH} characters` }, 400);
  }
  if (!isLangCode(sourceLang) || !isLangCode(targetLang)) {
    return jsonResponse({ error: "invalid_language" }, 400);
  }
  if (sourceLang === targetLang) {
    return jsonResponse({ error: "same_language" }, 400);
  }
  // Only used for the per-chat rate limit: a room hash or a 1:1 chat id.
  const chatId =
    typeof roomHash === "string" && ROOM_HASH_RE.test(roomHash)
      ? roomHash
      : roomHash === undefined && typeof dmId === "string" && DM_ID_RE.test(dmId)
        ? `dm:${dmId}`
        : null;
  if (!chatId) return jsonResponse({ error: "invalid_room" }, 400);

  // ---- app token ----------------------------------------------------------
  if (!verifyToken(req.headers.get("x-app-token"), secret)) {
    return jsonResponse({ error: "invalid_token" }, 401);
  }

  const roomLimit = rateLimit(`tr:room:${chatId}`, LIMITS.room.limit, LIMITS.room.windowMs);
  const globalLimit = rateLimit("tr:global", LIMITS.global.limit, LIMITS.global.windowMs);
  if (!roomLimit.ok || !globalLimit.ok) {
    const retry = Math.max(roomLimit.ok ? 0 : roomLimit.retryAfterSec, globalLimit.ok ? 0 : globalLimit.retryAfterSec);
    return jsonResponse({ error: "rate_limited" }, 429, { "retry-after": String(retry) });
  }

  try {
    const translation = await translateText(text, getLanguage(sourceLang), getLanguage(targetLang));
    return jsonResponse({ translation }, 200, { "x-ratelimit-remaining": String(ipLimit.remaining) });
  } catch (err) {
    if (err instanceof TranslationError) {
      if (err.kind === "quota") return jsonResponse({ error: "quota_exceeded" }, 429, { "retry-after": "30" });
      if (err.kind === "not_configured") return jsonResponse({ error: "translation_unavailable" }, 503);
      if (err.kind === "blocked") return jsonResponse({ error: "content_blocked" }, 422);
    }
    console.error("[translate] failed:", (err as Error).message);
    return jsonResponse({ error: "translation_failed" }, 502);
  }
}
