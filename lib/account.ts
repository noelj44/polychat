"use client";

import {
  createUserWithEmailAndPassword,
  onAuthStateChanged,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  signOut as firebaseSignOut,
} from "firebase/auth";
import { get, onValue, ref, remove, set, update } from "firebase/database";
import { useSyncExternalStore } from "react";
import { createAccountKey, parseWrappedKey, PUB_KEY_RE, unwrapAccountKey, type AccountKey } from "./accountKeys";
import { getAuthInstance, getDb, isFirebaseConfigured } from "./firebase";
import { deleteAccountKey, loadAccountKey, saveAccountKey } from "./keyStore";
import { isLangCode, MAX_NAME_LENGTH, type LangCode } from "./languages";
import { getDeviceId } from "./session";

/**
 * Accounts (email + password via Firebase Auth) with a public profile:
 *   usernames/<name>  = uid                          unique @name, exact lookup only (no listing)
 *   profiles/<uid>    = { username, name, lang, pub } readable by signed-in users
 *   users/<uid>       = { keys, chats, push }         private (see database.rules.json)
 */
export interface Profile {
  username: string;
  name: string;
  lang: LangCode;
  pub: string;
}

export type AccountState =
  | { status: "loading" }
  | { status: "signedOut" }
  /** profile: undefined = loading, null = account without profile yet (→ choose @name). */
  | { status: "signedIn"; uid: string; email: string | null; profile: Profile | null | undefined };

export const USERNAME_RE = /^[a-z][a-z0-9_]{2,19}$/;
const RESERVED = /^(admin|administrator|support|polychat|system|root|help|official)$/;
export const MIN_PASSWORD_LENGTH = 8;

/** "@Anna_K " → "anna_k" (input may carry the @ and any case). */
export function normalizeUsername(input: string): string {
  return input.trim().replace(/^@+/, "").toLowerCase();
}

export function isValidUsername(name: string): boolean {
  return USERNAME_RE.test(name) && !RESERVED.test(name);
}

export function parseProfile(v: unknown): Profile | null {
  if (!v || typeof v !== "object") return null;
  const p = v as Record<string, unknown>;
  if (
    typeof p.username !== "string" ||
    !USERNAME_RE.test(p.username) ||
    typeof p.name !== "string" ||
    !p.name.trim() ||
    !isLangCode(p.lang) ||
    typeof p.pub !== "string" ||
    !PUB_KEY_RE.test(p.pub)
  ) {
    return null;
  }
  return { username: p.username, name: p.name.slice(0, MAX_NAME_LENGTH), lang: p.lang, pub: p.pub };
}

// ---- account state as an external store ------------------------------------------------
const LOADING: AccountState = { status: "loading" };
const SIGNED_OUT: AccountState = { status: "signedOut" };
let state: AccountState = LOADING;
let started = false;
const listeners = new Set<() => void>();

function setState(next: AccountState) {
  state = next;
  listeners.forEach((l) => l());
}

function start() {
  if (started) return;
  started = true;
  if (!isFirebaseConfigured) {
    setState(SIGNED_OUT);
    return;
  }
  let stopProfile: (() => void) | null = null;
  onAuthStateChanged(getAuthInstance(), (user) => {
    stopProfile?.();
    stopProfile = null;
    if (!user) {
      setState(SIGNED_OUT);
      return;
    }
    const base = { status: "signedIn" as const, uid: user.uid, email: user.email };
    setState({ ...base, profile: undefined });
    stopProfile = onValue(
      ref(getDb(), `profiles/${user.uid}`),
      (snap) => setState({ ...base, profile: parseProfile(snap.val()) }),
      () => setState({ ...base, profile: null }),
    );
  });
}

export const accountStore = {
  get: (): AccountState => state,
  subscribe(listener: () => void) {
    listeners.add(listener);
    start();
    return () => listeners.delete(listener);
  },
};

export function useAccount(): AccountState {
  return useSyncExternalStore(accountStore.subscribe, accountStore.get, () => LOADING);
}

/** Current account id (or null) outside React. */
export function currentUid(): string | null {
  return state.status === "signedIn" ? state.uid : null;
}

/** ID token for server calls that act with the user's database rights (push notify). */
export async function getIdToken(): Promise<string | null> {
  if (!isFirebaseConfigured) return null;
  const user = getAuthInstance().currentUser;
  return user ? user.getIdToken() : null;
}

// ---- sign up / in / out ------------------------------------------------------------------
/**
 * The password is needed once more right after sign-up/sign-in (to encrypt or decrypt the
 * account key). It stays in memory only until the profile exists; it is never stored.
 */
let pendingPassword: string | null = null;
export const hasPendingPassword = () => pendingPassword !== null;

export type AuthErrorCode =
  | "emailInUse"
  | "invalidEmail"
  | "wrongCredentials"
  | "weakPassword"
  | "tooManyRequests"
  | "network"
  | "disabled"
  | "unknown";

export function authErrorCode(err: unknown): AuthErrorCode {
  const code = (err as { code?: string } | null)?.code ?? "";
  switch (code) {
    case "auth/email-already-in-use":
      return "emailInUse";
    case "auth/invalid-email":
    case "auth/missing-email":
      return "invalidEmail";
    case "auth/invalid-credential":
    case "auth/wrong-password":
    case "auth/user-not-found":
    case "auth/invalid-login-credentials":
      return "wrongCredentials";
    case "auth/weak-password":
    case "auth/missing-password":
      return "weakPassword";
    case "auth/too-many-requests":
      return "tooManyRequests";
    case "auth/network-request-failed":
      return "network";
    case "auth/operation-not-allowed":
    case "auth/admin-restricted-operation":
      return "disabled";
    default:
      return "unknown";
  }
}

export async function signUp(email: string, password: string): Promise<void> {
  pendingPassword = password;
  await createUserWithEmailAndPassword(getAuthInstance(), email.trim(), password);
}

/** Signs in and restores the account key on this device. `keysReset`: a new key pair had to be made. */
export async function signIn(email: string, password: string): Promise<{ keysReset: boolean }> {
  const cred = await signInWithEmailAndPassword(getAuthInstance(), email.trim(), password);
  const uid = cred.user.uid;
  const db = getDb();
  const [profileSnap, keysSnap] = await Promise.all([get(ref(db, `profiles/${uid}`)), get(ref(db, `users/${uid}/keys`))]);
  const profile = parseProfile(profileSnap.val());
  if (!profile) {
    pendingPassword = password; // finishes in createProfile()
    return { keysReset: false };
  }
  const backup = parseWrappedKey(keysSnap.val());
  if (backup) {
    try {
      await saveAccountKey(uid, await unwrapAccountKey(uid, profile.pub, password, backup));
      return { keysReset: false };
    } catch {
      /* encrypted with an older password (reset by email) → new key pair below */
    }
  }
  const { key, backup: fresh } = await createAccountKey(uid, password);
  await update(ref(db), { [`profiles/${uid}/pub`]: key.pub, [`users/${uid}/keys`]: fresh });
  await saveAccountKey(uid, key);
  return { keysReset: true };
}

export async function resetPassword(email: string): Promise<void> {
  await sendPasswordResetEmail(getAuthInstance(), email.trim());
}

/** Stops this device's notifications for the account, forgets the key, signs out. */
export async function signOut(): Promise<void> {
  const uid = currentUid();
  pendingPassword = null;
  if (uid) {
    await remove(ref(getDb(), `users/${uid}/push/${getDeviceId()}`)).catch(() => undefined);
    await deleteAccountKey(uid);
  }
  await firebaseSignOut(getAuthInstance());
}

// ---- profile -----------------------------------------------------------------------------
export async function lookupUsername(name: string): Promise<string | null> {
  if (!isValidUsername(name)) return null;
  const v = (await get(ref(getDb(), `usernames/${name}`))).val();
  return typeof v === "string" ? v : null;
}

export type ProfileError = "taken" | "invalid" | "password" | "failed";

/** Claims the @name and creates profile + key pair in one atomic write. */
export async function createProfile(input: {
  username: string;
  name: string;
  lang: LangCode;
  /** Only needed if the app was reloaded between sign-up and this step. */
  password?: string;
}): Promise<ProfileError | null> {
  const uid = currentUid();
  const password = input.password ?? pendingPassword;
  const username = normalizeUsername(input.username);
  const name = input.name.trim().replace(/\s+/g, " ").slice(0, MAX_NAME_LENGTH);
  if (!uid || !isValidUsername(username) || !name) return "invalid";
  if (!password) return "password";
  const db = getDb();
  if ((await get(ref(db, `usernames/${username}`))).exists()) return "taken";
  const { key, backup } = await createAccountKey(uid, password);
  try {
    await update(ref(db), {
      [`usernames/${username}`]: uid,
      [`profiles/${uid}`]: { username, name, lang: input.lang, pub: key.pub },
      [`users/${uid}/keys`]: backup,
    });
  } catch {
    // Rules deny a name that was claimed a moment ago.
    return (await get(ref(db, `usernames/${username}`)).catch(() => null))?.exists() ? "taken" : "failed";
  }
  await saveAccountKey(uid, key);
  pendingPassword = null;
  return null;
}

export async function setProfileLang(lang: LangCode): Promise<void> {
  const uid = currentUid();
  if (uid) await set(ref(getDb(), `profiles/${uid}/lang`), lang);
}

/** This device's account key, if it is present and matches the current public key. */
export async function loadOwnKey(uid: string, pub: string): Promise<AccountKey | null> {
  const key = await loadAccountKey(uid);
  return key && key.pub === pub ? key : null;
}

/** Re-enter the password on a device whose stored key is missing (e.g. storage was cleared). */
export async function unlockOwnKey(uid: string, pub: string, password: string): Promise<AccountKey | null> {
  const backup = parseWrappedKey((await get(ref(getDb(), `users/${uid}/keys`))).val());
  if (!backup) return null;
  try {
    const key = await unwrapAccountKey(uid, pub, password, backup);
    await saveAccountKey(uid, key);
    return key;
  } catch {
    return null;
  }
}
