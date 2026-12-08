"use client";

import { useEffect, useRef, useState } from "react";
import { Images, Volume2, VolumeX, X } from "lucide-react";
import { ViewOnceIcon } from "./MediaBubble";
import type { Strings } from "@/lib/i18n";
import { useObjectUrl } from "@/lib/useObjectUrl";
import type { ChatMessage } from "@/lib/useChat";

/**
 * Fullscreen photo/video. View-once media (all videos) is already deleted on the server when
 * this opens; closing drops the last in-memory copy. Saving/screenshots can't be prevented in a
 * browser – long-press saving is only discouraged.
 */
export default function MediaViewer({ msg, blob, time, t, onClose }: { msg: ChatMessage; blob: Blob; time: string; t: Strings; onClose: () => void }) {
  const media = msg.media!;
  const url = useObjectUrl(blob);
  const videoRef = useRef<HTMLVideoElement>(null);
  const [muted, setMuted] = useState(false);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  // Autoplay with sound where allowed; otherwise muted with a "sound on" button.
  useEffect(() => {
    const v = videoRef.current;
    if (!v) return;
    v.play().catch(() => {
      v.muted = true;
      setMuted(true);
      void v.play().catch(() => {});
    });
  }, [url]);

  const label = media.kind === "image" ? t.photo : t.video;
  const viewOnce = media.viewOnce;

  return (
    <div
      className={`fixed inset-0 z-50 flex items-center justify-center bg-black ${viewOnce ? "no-save" : ""}`}
      role="dialog"
      aria-modal="true"
      aria-label={label}
      data-testid="media-viewer"
      data-kind={media.kind}
      onClick={onClose}
      onContextMenu={viewOnce ? (e) => e.preventDefault() : undefined}
    >
      {url &&
        (media.kind === "image" ? (
          // eslint-disable-next-line @next/next/no-img-element -- decrypted blob: URL
          <img src={url} alt={label} draggable={false} className="max-h-full max-w-full object-contain" data-testid="viewer-img" />
        ) : (
          <video
            ref={videoRef}
            src={url}
            loop
            playsInline
            disablePictureInPicture
            className={`max-h-full max-w-full ${media.mirror ? "-scale-x-100" : ""}`}
            data-testid="viewer-video"
          />
        ))}

      <div className="absolute inset-x-0 top-0 flex items-center gap-3 bg-gradient-to-b from-black/60 to-transparent pb-6 pl-[max(1rem,env(safe-area-inset-left))] pr-[max(0.75rem,env(safe-area-inset-right))] pt-[max(0.75rem,env(safe-area-inset-top))]">
        <div className="min-w-0 flex-1">
          <p className="truncate text-[15px] font-semibold">{msg.mine ? t.you : msg.sender}</p>
          <p className="flex items-center gap-1.5 text-[12px] text-white/70">
            {viewOnce && <ViewOnceIcon className="h-4 w-4" />}
            {viewOnce ? `${t.viewOnceMode} · ` : ""}
            {media.gallery && (
              <span className="flex items-center gap-1" data-testid="gallery-label">
                <Images className="h-3.5 w-3.5" aria-hidden="true" />
                {t.fromGallery} ·
              </span>
            )}
            {time}
          </p>
        </div>
        {media.kind === "video" && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              const v = videoRef.current;
              if (!v) return;
              v.muted = !v.muted;
              setMuted(v.muted);
            }}
            aria-label={muted ? "🔇" : "🔊"}
            className="flex h-10 w-10 items-center justify-center rounded-full bg-white/10 backdrop-blur"
          >
            {muted ? <VolumeX className="h-5 w-5" /> : <Volume2 className="h-5 w-5" />}
          </button>
        )}
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onClose();
          }}
          aria-label={t.close}
          data-testid="viewer-close"
          className="flex h-10 w-10 items-center justify-center rounded-full bg-white/10 text-white backdrop-blur"
        >
          <X className="h-5 w-5" />
        </button>
      </div>
    </div>
  );
}
