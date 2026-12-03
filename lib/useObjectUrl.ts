"use client";

import { useEffect } from "react";

// One blob: URL per Blob, revoked once no mounted component uses it any more
// (deferred, so a remount – e.g. React's dev double-mount – keeps the same URL).
const urls = new WeakMap<Blob, string>();
const users = new WeakMap<Blob, number>();

function urlFor(blob: Blob): string {
  let url = urls.get(blob);
  if (!url) {
    url = URL.createObjectURL(blob);
    urls.set(blob, url);
  }
  return url;
}

export function useObjectUrl(blob: Blob | null | undefined): string | null {
  const url = blob ? urlFor(blob) : null;
  useEffect(() => {
    if (!blob) return;
    users.set(blob, (users.get(blob) ?? 0) + 1);
    return () => {
      users.set(blob, (users.get(blob) ?? 1) - 1);
      setTimeout(() => {
        if ((users.get(blob) ?? 0) > 0) return;
        const u = urls.get(blob);
        if (u) URL.revokeObjectURL(u);
        urls.delete(blob);
      }, 1_000);
    };
  }, [blob]);
  return url;
}
