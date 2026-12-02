import { rateLimit } from "@/lib/server/rateLimit";
import { checkOrigin, getAppSecret, hashedIp, issueToken, jsonResponse } from "@/lib/server/security";

/** POST /api/token → short-lived HMAC token required by /api/translate (same-origin only). */
export async function POST(req: Request): Promise<Response> {
  const origin = checkOrigin(req);
  if (!origin.ok) return jsonResponse({ error: "forbidden", reason: origin.reason }, 403);

  const secret = getAppSecret();
  if (!secret) return jsonResponse({ error: "server_misconfigured" }, 500);

  const limit = rateLimit(`tok:ip:${hashedIp(req, secret)}`, 20, 60_000);
  if (!limit.ok) return jsonResponse({ error: "rate_limited" }, 429, { "retry-after": String(limit.retryAfterSec) });

  return jsonResponse(issueToken(secret));
}
