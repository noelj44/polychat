/**
 * Checks a video picked from the gallery. Videos are not re-encoded in the browser
 * (no reliable way without a large library), so only clips within the limits are accepted;
 * videos recorded in the app's camera are always within them.
 */
import { MAX_MEDIA_BYTES } from "./media";
import type { OutgoingMedia } from "./useRoom";

export const MAX_VIDEO_SECONDS = 30;

export class VideoError extends Error {
  constructor(public kind: "unsupported" | "too_long" | "too_large") {
    super(kind);
  }
}

export interface VideoMeta {
  w: number;
  h: number;
  dur: number;
}

/** Width, height and duration via a detached <video> (handles MediaRecorder WebM without duration). */
export function readVideoMeta(blob: Blob): Promise<VideoMeta | null> {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(blob);
    const v = document.createElement("video");
    v.preload = "metadata";
    v.muted = true;
    v.playsInline = true;
    let settled = false;
    const done = (meta: VideoMeta | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      v.removeAttribute("src");
      v.load();
      URL.revokeObjectURL(url);
      resolve(meta);
    };
    const timer = setTimeout(() => done(null), 10_000);
    const finish = () => done(v.videoWidth && v.videoHeight && Number.isFinite(v.duration) ? { w: v.videoWidth, h: v.videoHeight, dur: v.duration } : null);
    v.onloadedmetadata = () => {
      if (Number.isFinite(v.duration)) return finish();
      // Chrome's MediaRecorder WebM has no duration until it is seeked to the end.
      v.ontimeupdate = () => {
        v.ontimeupdate = null;
        finish();
      };
      v.currentTime = 1e9;
    };
    v.onerror = () => done(null);
    v.src = url;
  });
}

export async function prepareVideo(file: Blob): Promise<OutgoingMedia> {
  if (file.type && !file.type.startsWith("video/")) throw new VideoError("unsupported");
  if (file.size > MAX_MEDIA_BYTES) throw new VideoError("too_large");
  const meta = await readVideoMeta(file);
  if (!meta) throw new VideoError("unsupported");
  if (meta.dur > MAX_VIDEO_SECONDS + 0.5) throw new VideoError("too_long");
  return { kind: "video", bytes: new Uint8Array(await file.arrayBuffer()), w: meta.w, h: meta.h, dur: Math.min(meta.dur, MAX_VIDEO_SECONDS) };
}
