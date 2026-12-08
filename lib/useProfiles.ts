"use client";

import { onValue, ref } from "firebase/database";
import { useEffect, useState } from "react";
import { parseProfile, type Profile } from "./account";
import { getDb } from "./firebase";

/**
 * Live public profiles of the given accounts (requires a signed-in user).
 * Value per uid: undefined = loading, null = no (valid) profile.
 */
export function useProfiles(uids: readonly string[]): Record<string, Profile | null | undefined> {
  const id = [...new Set(uids)].sort().join(",");
  const [profiles, setProfiles] = useState<Record<string, Profile | null>>({});

  useEffect(() => {
    if (!id) return;
    const unsubs = id.split(",").map((uid) =>
      onValue(
        ref(getDb(), `profiles/${uid}`),
        (snap) => setProfiles((prev) => ({ ...prev, [uid]: parseProfile(snap.val()) })),
        () => setProfiles((prev) => ({ ...prev, [uid]: null })),
      ),
    );
    return () => unsubs.forEach((u) => u());
  }, [id]);

  return profiles;
}

export function useProfile(uid: string | null | undefined): Profile | null | undefined {
  const profiles = useProfiles(uid ? [uid] : []);
  return uid ? profiles[uid] : null;
}
