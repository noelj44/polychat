/**
 * Account key pair for end-to-end encrypted media in 1:1 chats (Web Crypto only).
 *
 * - Every account has an ECDH P-256 key pair, created at sign-up.
 * - Public key: profiles/<uid>/pub (uncompressed point, base64url, 87 characters).
 * - Private key: users/<uid>/keys (readable by the owner only), AES-GCM encrypted under
 *   PBKDF2-SHA256(password, random salt, 600k iterations). Each device decrypts it once at
 *   sign-in and keeps it as a non-extractable CryptoKey in IndexedDB; the password is not stored.
 * - Chat key: HKDF-SHA256 over ECDH(own private key, partner's public key) with the chat id as
 *   salt → AES-GCM-256. Both partners derive the same key; it never leaves the device.
 *
 * A password reset by email makes the stored private key unrecoverable: the app then creates a
 * new key pair, and media sent under the old one can no longer be opened.
 */
const KDF_ITERATIONS = 600_000;
const WRAP_DOMAIN = "polychat/account-key/v1";
const DM_KEY_DOMAIN = "polychat/dm-key/v1";
const CURVE = { name: "ECDH", namedCurve: "P-256" } as const;

const enc = new TextEncoder();

/** What is stored in users/<uid>/keys. */
export interface WrappedKey {
  v: 1;
  salt: string;
  iter: number;
  wrapped: string;
}

/** Private key on this device + the public key it belongs to. */
export interface AccountKey {
  priv: CryptoKey;
  pub: string;
}

export const PUB_KEY_RE = /^[A-Za-z0-9_-]{87}$/;

function toB64Url(bytes: Uint8Array): string {
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function fromB64Url(s: string): Uint8Array<ArrayBuffer> {
  const bin = atob(s.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (s.length % 4)) % 4));
  const out = new Uint8Array(new ArrayBuffer(bin.length));
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

async function passwordKey(password: string, salt: Uint8Array<ArrayBuffer>, iterations: number): Promise<CryptoKey> {
  const material = await crypto.subtle.importKey("raw", enc.encode(password), "PBKDF2", false, ["deriveKey"]);
  return crypto.subtle.deriveKey(
    { name: "PBKDF2", hash: "SHA-256", salt, iterations },
    material,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
}

/** The backup is bound to its account and public key (can't be swapped between accounts). */
const wrapAad = (uid: string, pub: string) => enc.encode(`${WRAP_DOMAIN}|${uid}|${pub}`);

const importPrivate = (pkcs8: Uint8Array<ArrayBuffer>) =>
  crypto.subtle.importKey("pkcs8", pkcs8, CURVE, false, ["deriveBits"]);

/** New key pair: the usable key for this device + the password-encrypted backup for the database. */
export async function createAccountKey(uid: string, password: string): Promise<{ key: AccountKey; backup: WrappedKey }> {
  const pair = await crypto.subtle.generateKey(CURVE, true, ["deriveBits"]);
  const pub = toB64Url(new Uint8Array(await crypto.subtle.exportKey("raw", pair.publicKey)));
  const pkcs8 = new Uint8Array(await crypto.subtle.exportKey("pkcs8", pair.privateKey));
  try {
    const salt = crypto.getRandomValues(new Uint8Array(16));
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const wrapKey = await passwordKey(password, salt, KDF_ITERATIONS);
    const cipher = await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: wrapAad(uid, pub) }, wrapKey, pkcs8);
    return {
      key: { priv: await importPrivate(pkcs8), pub },
      backup: {
        v: 1,
        salt: toB64Url(salt),
        iter: KDF_ITERATIONS,
        wrapped: `${toB64Url(iv)}.${toB64Url(new Uint8Array(cipher))}`,
      },
    };
  } finally {
    pkcs8.fill(0);
  }
}

export function parseWrappedKey(v: unknown): WrappedKey | null {
  if (!v || typeof v !== "object") return null;
  const k = v as Record<string, unknown>;
  if (k.v !== 1 || typeof k.salt !== "string" || typeof k.iter !== "number" || typeof k.wrapped !== "string") return null;
  return { v: 1, salt: k.salt, iter: k.iter, wrapped: k.wrapped };
}

/** Decrypts the backup with the password. Throws if the password (or the public key) doesn't match. */
export async function unwrapAccountKey(uid: string, pub: string, password: string, backup: WrappedKey): Promise<AccountKey> {
  const dot = backup.wrapped.indexOf(".");
  if (dot < 1) throw new Error("malformed key backup");
  const wrapKey = await passwordKey(password, fromB64Url(backup.salt), backup.iter);
  const plain = new Uint8Array(
    await crypto.subtle.decrypt(
      { name: "AES-GCM", iv: fromB64Url(backup.wrapped.slice(0, dot)), additionalData: wrapAad(uid, pub) },
      wrapKey,
      fromB64Url(backup.wrapped.slice(dot + 1)),
    ),
  );
  try {
    return { priv: await importPrivate(plain), pub };
  } finally {
    plain.fill(0);
  }
}

/** Media key of a 1:1 chat (identical on both sides). Throws for an invalid public key. */
export async function deriveDmKey(own: CryptoKey, partnerPub: string, dmId: string): Promise<CryptoKey> {
  const partner = await crypto.subtle.importKey("raw", fromB64Url(partnerPub), CURVE, false, []);
  const shared = await crypto.subtle.deriveBits({ name: "ECDH", public: partner }, own, 256);
  const hkdf = await crypto.subtle.importKey("raw", shared, "HKDF", false, ["deriveKey"]);
  const salt = new Uint8Array(await crypto.subtle.digest("SHA-256", enc.encode(`${DM_KEY_DOMAIN}|${dmId}`)));
  return crypto.subtle.deriveKey(
    { name: "HKDF", hash: "SHA-256", salt, info: enc.encode("media") },
    hkdf,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
}
