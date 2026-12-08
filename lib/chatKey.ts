/**
 * A chat is addressed by its "chat key":
 * - room: the 64-char room hash (unchanged, so existing rooms, media and caches keep working)
 * - 1:1 chat: "dm:<uidA>_<uidB>" with both account ids sorted, so both sides compute the same id
 *
 * Database location: rooms/<hash> or dms/<uidA>_<uidB>.
 */
import { ROOM_HASH_RE } from "./crypto";

/** Firebase Auth uids are 28 alphanumeric characters; the rules allow 10–64 and no underscore. */
export const UID_RE = /^[A-Za-z0-9]{10,64}$/;
export const DM_ID_RE = /^[A-Za-z0-9]{10,64}_[A-Za-z0-9]{10,64}$/;
const DM_PREFIX = "dm:";

export const isDmKey = (key: string): boolean => key.startsWith(DM_PREFIX);
export const dmKey = (dmId: string): string => `${DM_PREFIX}${dmId}`;
export const dmIdOf = (key: string): string => key.slice(DM_PREFIX.length);

export function isChatKey(key: unknown): key is string {
  return typeof key === "string" && (ROOM_HASH_RE.test(key) || (isDmKey(key) && DM_ID_RE.test(dmIdOf(key))));
}

/** Database path of the chat's data. */
export function chatPath(key: string): string {
  return isDmKey(key) ? `dms/${dmIdOf(key)}` : `rooms/${key}`;
}

/** Canonical 1:1 chat id of two accounts (sorted → both sides agree). */
export function dmIdFor(a: string, b: string): string {
  return a < b ? `${a}_${b}` : `${b}_${a}`;
}

/** The other account of a 1:1 chat. */
export function peerOf(dmId: string, me: string): string {
  const [x, y] = dmId.split("_");
  return x === me ? y : x;
}

/**
 * 16-character tag that ties a notification to its chat (payload field "room").
 * Rooms: start of the hash (as before). 1:1: start of both uids.
 */
export function chatTag(key: string): string {
  if (!isDmKey(key)) return key.slice(0, 16);
  const [a, b] = dmIdOf(key).split("_");
  return `d${a.slice(0, 7)}${b.slice(0, 8)}`;
}
