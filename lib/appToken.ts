"use client";

/** HTTP error with the server's Retry-After (seconds, 0 if absent). */
export class HttpError extends Error {
  constructor(
    public status: number,
    public retryAfter: number,
  ) {
    super(`HTTP ${status}`);
  }
}

let token: { value: string; exp: number } | null = null;
let tokenPromise: Promise<string> | null = null;

/** Short-lived HMAC token from /api/token (shared by translation and push notify calls). */
export async function getAppToken(forceRefresh = false): Promise<string> {
  if (!forceRefresh && token && token.exp - 60_000 > Date.now()) return token.value;
  tokenPromise ??= (async () => {
    const res = await fetch("/api/token", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: "{}",
      cache: "no-store",
    });
    if (!res.ok) throw new HttpError(res.status, Number(res.headers.get("retry-after") ?? 0));
    const data = (await res.json()) as { token: string; expiresAt: number };
    token = { value: data.token, exp: data.expiresAt };
    return data.token;
  })().finally(() => {
    tokenPromise = null;
  });
  return tokenPromise;
}

/** POST JSON with the app token; retries once with a fresh token on 401. */
export async function postWithToken(
  url: string,
  body: unknown,
  init: Omit<RequestInit, "headers"> & { headers?: Record<string, string> } = {},
): Promise<Response> {
  const attempt = async (fresh: boolean) =>
    fetch(url, {
      ...init,
      method: "POST",
      headers: { ...init.headers, "content-type": "application/json", "x-app-token": await getAppToken(fresh) },
      body: JSON.stringify(body),
      cache: "no-store",
    });
  const res = await attempt(false);
  return res.status === 401 ? attempt(true) : res;
}
