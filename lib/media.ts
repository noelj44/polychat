/**
 * End-to-end encrypted media (photos, videos) via the Realtime Database. {chat} is the chat's
 * database path (chatPath): rooms/{roomHash} or dms/{uidA_uidB}; the key comes from the room PIN
 * or, for 1:1 chats, from the partners' ECDH account keys (see useMediaKey).
 *   {chat}/chunks/{id}/{i} = "iv.ciphertext"               (≤ 16 × 512 KiB plaintext)
 *   {chat}/blobs/{id}      = { kind, viewOnce, n, ts }      (written last = "commit")
 *   {chat}/views/{id}      = { by, at }                     (view-once "opened" marker)
 *
 * Photos "saved in chat": the ciphertext is cached in Cache Storage (still encrypted at rest)
 * so it is downloaded once per device; decrypted copies only live in memory.
 * View-once media (all videos, photos by default): never cached; opening it deletes the
 * ciphertext from the server.
 */
import { get, ref, serverTimestamp, set, update } from "firebase/database";
import { chatPath } from "./chatKey";
import { randomId } from "./crypto";
import { getDb } from "./firebase";
import { CHUNK_BYTES, MAX_CHUNKS, decryptChunk, encryptChunk, type MediaKind } from "./photoCrypto";

export type { MediaKind };
export const MAX_MEDIA_BYTES = CHUNK_BYTES * MAX_CHUNKS;
/** Unopened view-once media is deleted after this time (by whichever device sees it first). */
export const VIEW_ONCE_TTL_MS = 30 * 24 * 60 * 60 * 1000;

/** The media no longer exists on the server (opened view-once, expired, or never committed). */
export class MediaGoneError extends Error {
  constructor() {
    super("media no longer available");
  }
}

interface MediaRef {
  id: string;
  kind: MediaKind;
  viewOnce: boolean;
}

/** Detects the media type from its magic bytes (only what we produce or accept). */
export function sniffMediaType(b: Uint8Array): string {
  if (b[0] === 0xff && b[1] === 0xd8) return "image/jpeg";
  if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return "image/png";
  if (b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50) return "image/webp";
  if (b[4] === 0x66 && b[5] === 0x74 && b[6] === 0x79 && b[7] === 0x70) {
    // ISO BMFF: brand "qt  " = QuickTime (iPhone gallery), everything else plays as MP4.
    return b[8] === 0x71 && b[9] === 0x74 ? "video/quicktime" : "video/mp4";
  }
  if (b[0] === 0x1a && b[1] === 0x45 && b[2] === 0xdf && b[3] === 0xa3) return "video/webm";
  return "application/octet-stream";
}

const toBlob = (bytes: Uint8Array<ArrayBuffer>) => new Blob([bytes], { type: sniffMediaType(bytes) });

// ---- decrypted saved photos (memory only, small LRU) ------------------------------------
const LRU_MAX = 40;
const decrypted = new Map<string, Promise<Blob>>();

function lruGet(id: string) {
  const hit = decrypted.get(id);
  if (hit) {
    decrypted.delete(id);
    decrypted.set(id, hit); // most recently used last
  }
  return hit;
}

function lruSet(id: string, p: Promise<Blob>) {
  decrypted.set(id, p);
  while (decrypted.size > LRU_MAX) decrypted.delete(decrypted.keys().next().value!);
}

// ---- ciphertext cache (Cache Storage, survives reloads) --------------------------------
// Not prefixed "polyglot-": the service worker deletes those caches on updates.
const CACHE_NAME = "askimchat-media-v1";
const CACHE_MAX = 300;
const cacheKey = (chatKey: string, id: string) => `/__media/${chatKey}/${id}`;
const hasCaches = () => typeof caches !== "undefined";

async function cacheGet(chatKey: string, m: MediaRef): Promise<string[] | null> {
  if (!hasCaches()) return null;
  try {
    const res = await (await caches.open(CACHE_NAME)).match(cacheKey(chatKey, m.id));
    return res ? (await res.text()).split("\n") : null;
  } catch {
    return null;
  }
}

async function cachePut(chatKey: string, m: MediaRef, payloads: string[]) {
  if (!hasCaches()) return;
  try {
    const cache = await caches.open(CACHE_NAME);
    await cache.put(cacheKey(chatKey, m.id), new Response(payloads.join("\n"), { headers: { "content-type": "text/plain" } }));
    const keys = await cache.keys(); // insertion order → drop the oldest
    for (const k of keys.slice(0, Math.max(0, keys.length - CACHE_MAX))) await cache.delete(k);
  } catch {
    /* optional optimisation only */
  }
}

// ---- server ------------------------------------------------------------------------------
async function fetchPayloads(chatKey: string, m: MediaRef): Promise<string[]> {
  const db = getDb();
  const metaSnap = await get(ref(db, `${chatPath(chatKey)}/blobs/${m.id}`));
  if (!metaSnap.exists()) throw new MediaGoneError();
  const meta = metaSnap.val() as Record<string, unknown>;
  const n = meta.n;
  if (meta.kind !== m.kind || meta.viewOnce !== m.viewOnce || typeof n !== "number" || !Number.isInteger(n) || n < 1 || n > MAX_CHUNKS) {
    throw new Error("media metadata mismatch");
  }
  return Promise.all(
    Array.from({ length: n }, async (_, i) => {
      const v = (await get(ref(db, `${chatPath(chatKey)}/chunks/${m.id}/${i}`))).val();
      if (typeof v !== "string") throw new MediaGoneError();
      return v;
    }),
  );
}

async function decryptPayloads(key: CryptoKey, chatKey: string, m: MediaRef, payloads: string[]): Promise<Uint8Array<ArrayBuffer>> {
  const count = payloads.length;
  const parts = await Promise.all(
    payloads.map((p, index) => decryptChunk(key, p, { chatKey, blobId: m.id, kind: m.kind, viewOnce: m.viewOnce, index, count })),
  );
  const out = new Uint8Array(parts.reduce((s, p) => s + p.length, 0));
  let off = 0;
  for (const p of parts) {
    out.set(p, off);
    off += p.length;
  }
  return out;
}

/**
 * Encrypts and uploads media chunk by chunk, then commits the metadata (rules only accept
 * a message that references committed media). Returns the new media id.
 */
export async function uploadMedia(
  chatKey: string,
  key: CryptoKey,
  bytes: Uint8Array<ArrayBuffer>,
  kind: MediaKind,
  viewOnce: boolean,
  onProgress?: (fraction: number) => void,
): Promise<string> {
  if (bytes.length === 0 || bytes.length > MAX_MEDIA_BYTES) throw new Error("media too large");
  if (kind === "video" && !viewOnce) throw new Error("videos are view once only");
  const db = getDb();
  const id = randomId(16);
  const count = Math.ceil(bytes.length / CHUNK_BYTES);
  const payloads: string[] = [];
  try {
    for (let index = 0; index < count; index++) {
      const part = bytes.slice(index * CHUNK_BYTES, (index + 1) * CHUNK_BYTES);
      const payload = await encryptChunk(key, part, { chatKey, blobId: id, kind, viewOnce, index, count });
      await set(ref(db, `${chatPath(chatKey)}/chunks/${id}/${index}`), payload);
      payloads.push(payload);
      onProgress?.((index + 1) / (count + 0.2));
    }
    await set(ref(db, `${chatPath(chatKey)}/blobs/${id}`), { kind, viewOnce, n: count, ts: serverTimestamp() });
  } catch (err) {
    // Don't leave orphaned ciphertext behind (allowed while no metadata exists).
    if (payloads.length) void set(ref(db, `${chatPath(chatKey)}/chunks/${id}`), null).catch(() => {});
    throw err;
  }
  onProgress?.(1);
  if (!viewOnce) {
    // The sender sees their own media at once and never downloads it again.
    lruSet(id, Promise.resolve(toBlob(bytes)));
    void cachePut(chatKey, { id, kind, viewOnce }, payloads);
  }
  return id;
}

/** Photo saved in chat → decrypted Blob (memory LRU → encrypted local cache → server). */
export function loadMedia(chatKey: string, key: CryptoKey, m: MediaRef): Promise<Blob> {
  if (m.viewOnce || m.kind !== "image") return Promise.reject(new Error("view-once media must be consumed"));
  const hit = lruGet(m.id);
  if (hit) return hit;
  const p = (async () => {
    let payloads = await cacheGet(chatKey, m);
    const fromCache = payloads !== null;
    if (!payloads) payloads = await fetchPayloads(chatKey, m);
    const blob = toBlob(await decryptPayloads(key, chatKey, m, payloads));
    if (!fromCache) void cachePut(chatKey, m, payloads);
    return blob;
  })();
  lruSet(m.id, p);
  p.catch(() => decrypted.delete(m.id)); // allow a retry
  return p;
}

/**
 * View-once: download + decrypt, then atomically delete the ciphertext and record the
 * "opened" marker. Only returns the media once the server has confirmed the deletion.
 */
export async function consumeViewOnce(chatKey: string, key: CryptoKey, m: MediaRef, viewerId: string): Promise<Blob> {
  const bytes = await decryptPayloads(key, chatKey, m, await fetchPayloads(chatKey, m));
  try {
    await update(ref(getDb(), `${chatPath(chatKey)}`), {
      [`chunks/${m.id}`]: null,
      [`blobs/${m.id}`]: null,
      [`views/${m.id}`]: { by: viewerId, at: serverTimestamp() },
    });
  } catch (err) {
    // Someone else opened it a moment earlier → it is gone for us as well.
    if (String((err as { code?: string })?.code ?? err).toLowerCase().includes("permission")) throw new MediaGoneError();
    throw err;
  }
  return toBlob(bytes);
}

const EXPIRED_KEY = "askimchat_expired_media";

/** Deletes unopened view-once media older than VIEW_ONCE_TTL_MS (best effort, once per id). */
export async function expireViewOnce(chatKey: string, items: Array<{ id: string; timestamp: number }>): Promise<void> {
  const cutoff = Date.now() - VIEW_ONCE_TTL_MS;
  let done: string[] = [];
  try {
    done = JSON.parse(localStorage.getItem(EXPIRED_KEY) ?? "[]");
  } catch {
    /* ignore */
  }
  const todo = items.filter((i) => i.timestamp < cutoff && !done.includes(i.id));
  if (todo.length === 0) return;
  const db = getDb();
  for (const { id } of todo) {
    await update(ref(db, `${chatPath(chatKey)}`), { [`chunks/${id}`]: null, [`blobs/${id}`]: null }).catch(() => {});
    done.push(id);
  }
  try {
    localStorage.setItem(EXPIRED_KEY, JSON.stringify(done.slice(-500)));
  } catch {
    /* ignore */
  }
}
