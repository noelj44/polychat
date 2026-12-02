import "server-only";
import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";

/**
 * Server-only security helpers. APP_SECRET / GEMINI_API_KEY are read here and
 * never exposed via NEXT_PUBLIC_* → they cannot end up in the client bundle.
 */

let devSecret: string | null = null;

export function getAppSecret(): string | null {
  const secret = process.env.APP_SECRET;
  if (secret && secret.length >= 32) return secret;
  if (process.env.NODE_ENV !== "production") {
    devSecret ??= randomBytes(32).toString("hex");
    return devSecret;
  }
  return null; // production without a proper secret → refuse to serve
}

export function jsonResponse(body: unknown, status = 200, extraHeaders: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
      "x-content-type-options": "nosniff",
      ...extraHeaders,
    },
  });
}

function isLocalHost(hostname: string): boolean {
  return hostname === "localhost" || hostname === "127.0.0.1" || hostname === "[::1]";
}

function allowedHosts(req: Request): Set<string> {
  const hosts = new Set<string>();
  const add = (h: string | null | undefined) => {
    if (h) hosts.add(h.trim().toLowerCase());
  };
  add(req.headers.get("x-forwarded-host")?.split(",")[0]);
  add(req.headers.get("host"));
  add(process.env.VERCEL_PROJECT_PRODUCTION_URL);
  add(process.env.VERCEL_BRANCH_URL);
  add(process.env.VERCEL_URL);
  for (const origin of (process.env.ALLOWED_ORIGINS ?? "").split(",")) {
    const o = origin.trim();
    if (!o) continue;
    try {
      add(new URL(o).host);
    } catch {
      /* ignore malformed entries */
    }
  }
  return hosts;
}

/**
 * CSRF / hotlink protection: the request must come from our own origin.
 * Uses Origin (always sent by browsers on POST), falls back to Referer, and
 * additionally rejects Sec-Fetch-Site values other than same-origin.
 */
export function checkOrigin(req: Request): { ok: true } | { ok: false; reason: string } {
  const fetchSite = req.headers.get("sec-fetch-site");
  if (fetchSite && fetchSite !== "same-origin") return { ok: false, reason: "cross_site" };

  const origin = req.headers.get("origin");
  const referer = req.headers.get("referer");
  const source = origin && origin !== "null" ? origin : referer;
  if (!source) return { ok: false, reason: "missing_origin" };

  let url: URL;
  try {
    url = new URL(source);
  } catch {
    return { ok: false, reason: "bad_origin" };
  }
  if (url.protocol !== "https:" && !(url.protocol === "http:" && isLocalHost(url.hostname))) {
    return { ok: false, reason: "insecure_origin" };
  }
  if (!allowedHosts(req).has(url.host.toLowerCase())) return { ok: false, reason: "foreign_origin" };
  return { ok: true };
}

export function clientIp(req: Request): string {
  return (
    req.headers.get("x-real-ip") ??
    req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ??
    "unknown"
  );
}

/** IPs are only kept as salted hashes in memory (privacy). */
export function hashedIp(req: Request, secret: string): string {
  return createHash("sha256").update(`${secret}|ip|${clientIp(req)}`).digest("hex").slice(0, 24);
}

// ---------------------------------------------------------------------------
// Short-lived HMAC token: proves the caller loaded our app shell recently.
// Not a user identity – an extra hurdle against scripted abuse of the endpoint.
// ---------------------------------------------------------------------------
export const TOKEN_TTL_MS = 2 * 60 * 60 * 1000;

function sign(payload: string, secret: string): string {
  return createHmac("sha256", secret).update(`polyglot-token|${payload}`).digest("base64url");
}

export function issueToken(secret: string, now = Date.now()): { token: string; expiresAt: number } {
  const expiresAt = now + TOKEN_TTL_MS;
  const payload = `v1.${expiresAt}`;
  return { token: `${payload}.${sign(payload, secret)}`, expiresAt };
}

export function verifyToken(token: string | null, secret: string, now = Date.now()): boolean {
  if (!token || token.length > 200) return false;
  const parts = token.split(".");
  if (parts.length !== 3 || parts[0] !== "v1") return false;
  const exp = Number(parts[1]);
  if (!Number.isFinite(exp) || exp < now || exp > now + TOKEN_TTL_MS + 60_000) return false;
  const expected = Buffer.from(sign(`v1.${parts[1]}`, secret));
  const given = Buffer.from(parts[2]);
  return expected.length === given.length && timingSafeEqual(expected, given);
}
