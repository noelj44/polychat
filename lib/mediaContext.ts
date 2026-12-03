"use client";

import { createContext, useContext } from "react";
import type { ChatMessage } from "./useRoom";

/** Room-wide media state for the message bubbles (avoids threading it through the list). */
export interface MediaCtx {
  roomHash: string;
  /** undefined = still loading, null = not on this device (PIN needed). */
  roomKey: CryptoKey | null | undefined;
  /** View-once media that has been opened (by anyone). */
  openedIds: ReadonlySet<string>;
  openViewer: (msg: ChatMessage, blob: Blob) => void;
  requestUnlock: () => void;
}

export const MediaContext = createContext<MediaCtx | null>(null);

export function useMediaContext(): MediaCtx {
  const ctx = useContext(MediaContext);
  if (!ctx) throw new Error("MediaContext missing");
  return ctx;
}
