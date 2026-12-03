"use client";

import { useCallback, useEffect, useState } from "react";
import { loadRoomKey, saveRoomKey } from "./keyStore";

/**
 * The room's photo key from IndexedDB.
 * key: undefined = still loading, null = not on this device (joined before photos existed).
 */
export function useRoomKey(roomHash: string) {
  const [state, setState] = useState<{ hash: string; key: CryptoKey | null } | null>(null);

  useEffect(() => {
    let alive = true;
    loadRoomKey(roomHash).then((key) => {
      if (alive) setState({ hash: roomHash, key });
    });
    return () => {
      alive = false;
    };
  }, [roomHash]);

  const setKey = useCallback(
    async (key: CryptoKey) => {
      await saveRoomKey(roomHash, key);
      setState({ hash: roomHash, key });
    },
    [roomHash],
  );

  return { key: state && state.hash === roomHash ? state.key : undefined, setKey };
}
