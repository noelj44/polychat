"use client";

import { useCallback, useEffect, useState } from "react";
import { loadOwnKey, unlockOwnKey } from "./account";
import { deriveDmKey } from "./accountKeys";
import { dmIdOf, isDmKey } from "./chatKey";
import { computeRoomHash } from "./crypto";
import { loadRoomKey, saveRoomKey } from "./keyStore";
import { deriveRoomKey } from "./photoCrypto";

export type UnlockKind = "pin" | "password";

interface Options {
  chatKey: string;
  /** Rooms: needed to check the PIN and derive the key. */
  roomName?: string;
  /** 1:1 chats: own account, own public key and the partner's (undefined = still loading). */
  uid?: string;
  ownPub?: string;
  partnerPub?: string | null;
}

/**
 * The chat's media key on this device.
 * key: undefined = still loading, null = missing here (→ unlock with room PIN or account password).
 * Rooms: stored key, derived from room name + PIN. 1:1 chats: derived from the own private key
 * (stored on this device) and the partner's public key.
 */
export function useMediaKey({ chatKey, roomName, uid, ownPub, partnerPub }: Options) {
  const dm = isDmKey(chatKey);
  const signature = dm ? `${chatKey}|${uid}|${ownPub}|${partnerPub}` : chatKey;
  const [state, setState] = useState<{ signature: string; key: CryptoKey | null } | null>(null);

  useEffect(() => {
    let alive = true;
    const done = (key: CryptoKey | null) => alive && setState({ signature, key });
    if (!dm) {
      void loadRoomKey(chatKey).then(done);
    } else if (uid && ownPub && partnerPub) {
      void loadOwnKey(uid, ownPub)
        .then((own) => (own ? deriveDmKey(own.priv, partnerPub, dmIdOf(chatKey)) : null))
        .then(done, () => done(null));
    } else if (partnerPub === null) {
      done(null);
    }
    return () => {
      alive = false;
    };
  }, [chatKey, dm, uid, ownPub, partnerPub, signature]);

  const unlock = useCallback(
    async (secret: string): Promise<boolean> => {
      if (!dm) {
        if (!roomName || (await computeRoomHash(roomName, secret)) !== chatKey) return false;
        const key = await deriveRoomKey(roomName, secret);
        await saveRoomKey(chatKey, key);
        setState({ signature, key });
        return true;
      }
      if (!uid || !ownPub || !partnerPub) return false;
      const own = await unlockOwnKey(uid, ownPub, secret);
      if (!own) return false;
      setState({ signature, key: await deriveDmKey(own.priv, partnerPub, dmIdOf(chatKey)) });
      return true;
    },
    [dm, roomName, chatKey, uid, ownPub, partnerPub, signature],
  );

  return {
    key: state && state.signature === signature ? state.key : undefined,
    unlock,
    unlockKind: (dm ? "password" : "pin") as UnlockKind,
    /** 1:1 chat whose partner has no usable key → media can't be encrypted for them. */
    unavailable: dm && partnerPub === null,
  };
}
