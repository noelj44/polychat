/**
 * End-to-end encryption for photos (Web Crypto only, runs in the browser).
 *
 * - Room key: PBKDF2-SHA256 (600k iterations) over room name + PIN → AES-GCM-256.
 *   Derived on the device; neither the key nor the PIN ever leaves it.
 * - Media is split into chunks of ≤ 512 KiB; each chunk gets a random 96-bit IV and is
 *   AES-GCM encrypted with additional data "room|blob|kind|viewOnce|index|count", so a
 *   ciphertext can't be moved to another room, slot or position, or have chunks dropped.
 * - Firebase only ever stores ciphertext (base64) + IV (base64url).
 */
import { normalizeRoomName } from "./crypto";

const KDF_ITERATIONS = 600_000;
const KEY_DOMAIN = "askimchat/photo-key/v1";

const enc = new TextEncoder();

export async function deriveRoomKey(roomName: string, pin: string): Promise<CryptoKey> {
  const room = normalizeRoomName(roomName);
  const material = await crypto.subtle.importKey(
    "raw",
    enc.encode(`${room.length}:${room}|${pin.length}:${pin}`),
    "PBKDF2",
    false,
    ["deriveKey"],
  );
  const salt = new Uint8Array(await crypto.subtle.digest("SHA-256", enc.encode(`${KEY_DOMAIN}|${room}`)));
  return crypto.subtle.deriveKey(
    { name: "PBKDF2", hash: "SHA-256", salt, iterations: KDF_ITERATIONS },
    material,
    { name: "AES-GCM", length: 256 },
    false, // non-extractable: scripts can use the key but never read it out
    ["encrypt", "decrypt"],
  );
}

export type MediaKind = "image" | "video";

/** Plaintext bytes per chunk: 512 KiB → ≤ 699,090 base64 chars incl. IV + tag (rules: ≤ 700,000). */
export const CHUNK_BYTES = 512 * 1024;
export const MAX_CHUNKS = 16;

/** Binds a chunk to its room, blob slot, kind, view-once flag and position (no swapping/truncating). */
export interface ChunkContext {
  roomHash: string;
  blobId: string;
  kind: MediaKind;
  viewOnce: boolean;
  index: number;
  count: number;
}

function aad(c: ChunkContext) {
  return enc.encode(`askimchat/media/v1|${c.roomHash}|${c.blobId}|${c.kind}|${c.viewOnce ? 1 : 0}|${c.index}|${c.count}`);
}

/** → "iv.ciphertext" (IV base64url, ciphertext incl. GCM tag as base64). */
export async function encryptChunk(key: CryptoKey, bytes: Uint8Array<ArrayBuffer>, c: ChunkContext): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const cipher = await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: aad(c) }, key, bytes);
  return `${toBase64Url(bytesToBase64(iv))}.${bytesToBase64(new Uint8Array(cipher))}`;
}

export async function decryptChunk(key: CryptoKey, payload: string, c: ChunkContext): Promise<Uint8Array<ArrayBuffer>> {
  const dot = payload.indexOf(".");
  if (dot < 1) throw new Error("malformed chunk");
  const iv = base64ToBytes(fromBase64Url(payload.slice(0, dot)));
  const plain = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv, additionalData: aad(c) },
    key,
    base64ToBytes(payload.slice(dot + 1)),
  );
  return new Uint8Array(plain);
}

export function bytesToBase64(bytes: Uint8Array): string {
  let bin = "";
  const CHUNK = 0x8000;
  for (let i = 0; i < bytes.length; i += CHUNK) {
    bin += String.fromCharCode(...bytes.subarray(i, i + CHUNK));
  }
  return btoa(bin);
}

export function base64ToBytes(b64: string): Uint8Array<ArrayBuffer> {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

const toBase64Url = (b64: string) => b64.replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const fromBase64Url = (s: string) => s.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (s.length % 4)) % 4);
