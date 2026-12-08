import "server-only";

/**
 * Minimal REST client for the Realtime Database. The server holds no admin credentials:
 * requests are either unauthenticated (rooms) or carry the calling user's own Firebase ID token
 * (1:1 chats), so database.rules.json always applies with exactly that user's rights.
 */
const TIMEOUT_MS = 6_000;

function target(path: string, idToken?: string): string | null {
  const dbUrl = process.env.NEXT_PUBLIC_FIREBASE_DATABASE_URL;
  if (!dbUrl) return null;
  const emulator = process.env.NEXT_PUBLIC_FIREBASE_EMULATOR_HOST;
  // Local tests only: the emulator is never used on Vercel.
  const url =
    emulator && !process.env.VERCEL
      ? new URL(`http://${emulator}/${path}.json?ns=${encodeURIComponent(new URL(dbUrl).hostname.split(".")[0])}`)
      : new URL(`${dbUrl.replace(/\/$/, "")}/${path}.json`);
  if (idToken) url.searchParams.set("auth", idToken);
  return url.toString();
}

export class RtdbError extends Error {
  constructor(public status: number) {
    super(`RTDB HTTP ${status}`);
  }
}

async function call(
  path: string,
  init: { method?: string; body?: unknown; headers?: Record<string, string>; idToken?: string } = {},
): Promise<Response> {
  const url = target(path, init.idToken);
  if (!url) throw new RtdbError(503);
  return fetch(url, {
    method: init.method ?? "GET",
    headers: { ...(init.body !== undefined ? { "content-type": "application/json" } : {}), ...init.headers },
    body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
    signal: AbortSignal.timeout(TIMEOUT_MS),
    cache: "no-store",
  });
}

export async function rtdbGet<T = unknown>(path: string, idToken?: string): Promise<T | null> {
  const res = await call(path, { idToken });
  if (!res.ok) throw new RtdbError(res.status);
  return (await res.json()) as T | null;
}

/** Write-once marker: true if this call created it, false if it already existed (rules deny). */
export async function rtdbCreateOnce(path: string, idToken?: string): Promise<boolean> {
  const res = await call(path, { method: "PUT", body: { ".sv": "timestamp" }, idToken });
  if (res.ok) return true;
  if (res.status === 401 || res.status === 403) return false;
  throw new RtdbError(res.status);
}

/** Deletes `path` only if `field` still has `expected` (ETag-guarded → no race with a re-subscribe). */
export async function rtdbDeleteIf(path: string, field: string, expected: string): Promise<boolean> {
  const res = await call(path, { headers: { "X-Firebase-ETag": "true" } });
  if (!res.ok) return false;
  const etag = res.headers.get("etag");
  const value = (await res.json()) as Record<string, unknown> | null;
  if (!etag || !value || value[field] !== expected) return false;
  const del = await call(path, { method: "DELETE", headers: { "if-match": etag } });
  return del.ok;
}
