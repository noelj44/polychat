/**
 * Deterministic room hash computed in the browser (Web Crypto API).
 * Only this 64-char hex hash is ever used as the Firebase path – neither the
 * room name nor the PIN leave the device in clear text.
 */
const HASH_DOMAIN = "polyglot-chat/room/v1";

/**
 * Keyboard-independent room name: case-insensitive, whitespace-collapsed and without
 * diacritics, so "Ayşe İzmir" (Turkish keyboard) and "ayse izmir" (German keyboard)
 * open the same room. The PIN is NOT normalised – it stays exact.
 */
export function normalizeRoomName(name: string): string {
  return name
    .trim()
    .replace(/\s+/g, " ")
    .replace(/[İı]/g, "i") // Turkish dotted capital I / dotless i
    .normalize("NFKD")
    .replace(/\p{M}/gu, "") // ü→u, ş→s, ç→c, ğ→g, é→e …
    .toLowerCase();
}

export async function computeRoomHash(roomName: string, pin: string): Promise<string> {
  if (!globalThis.crypto?.subtle) {
    throw new Error("Web Crypto API nicht verfügbar (HTTPS erforderlich).");
  }
  // Length-prefixing prevents ambiguity like ("ab","c") vs ("a","bc").
  const room = normalizeRoomName(roomName);
  const input = `${HASH_DOMAIN}|${room.length}:${room}|${pin.length}:${pin}`;
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(input));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

export function randomId(bytes = 16): string {
  const arr = new Uint8Array(bytes);
  crypto.getRandomValues(arr);
  return Array.from(arr, (b) => b.toString(16).padStart(2, "0")).join("");
}

export const ROOM_HASH_RE = /^[a-f0-9]{64}$/;
