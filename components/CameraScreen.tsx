"use client";

import { useCallback, useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { ArrowUp, Bookmark, Images, Loader2, Lock, RefreshCcw, X, Zap, ZapOff } from "lucide-react";
import { ViewOnceIcon } from "./MediaBubble";
import type { Strings } from "@/lib/i18n";
import { preparePhoto, PhotoError } from "@/lib/imageCompress";
import { MAX_MEDIA_BYTES, sniffMediaType } from "@/lib/media";
import { useObjectUrl } from "@/lib/useObjectUrl";
import type { OutgoingMedia } from "@/lib/useChat";
import { MAX_VIDEO_SECONDS, prepareVideo, readVideoMeta, VideoError } from "@/lib/videoPrepare";

type Facing = "user" | "environment";
type CamState = "starting" | "ready" | "denied" | "unavailable";

const FACING_KEY = "askimchat_camera_facing";
/** Holding the shutter longer than this starts a video. */
const HOLD_MS = 280;
const MAX_VIDEO_MS = MAX_VIDEO_SECONDS * 1000;
/** ~6 MB for 30 s – fits the 8 MB media limit with room to spare. */
const VIDEO_BITS = 1_500_000;
const AUDIO_BITS = 64_000;
/** Stop recording early if a browser ignores the bitrate and the file grows too large. */
const SIZE_GUARD = MAX_MEDIA_BYTES - 600_000;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function pickVideoMime(): string | undefined {
  if (typeof MediaRecorder === "undefined") return undefined;
  // MP4 first: plays everywhere (incl. iPhone). WebM only where MP4 recording is unavailable.
  return [
    "video/mp4;codecs=avc1.42E01E,mp4a.40.2",
    "video/mp4",
    "video/webm;codecs=vp9,opus",
    "video/webm;codecs=vp8,opus",
    "video/webm",
  ].find((m) => MediaRecorder.isTypeSupported(m));
}

function loadFacing(): Facing {
  try {
    return localStorage.getItem(FACING_KEY) === "user" ? "user" : "environment";
  } catch {
    return "environment";
  }
}

async function setTorch(stream: MediaStream | null, on: boolean) {
  const track = stream?.getVideoTracks()[0];
  if (!track) return;
  try {
    await track.applyConstraints({ advanced: [{ torch: on } as MediaTrackConstraintSet] });
  } catch {
    /* not supported */
  }
}

/** Current camera frame as JPEG (mirrored like the preview for the front camera). */
async function grabFrame(video: HTMLVideoElement, mirror: boolean): Promise<Blob> {
  const w = video.videoWidth;
  const h = video.videoHeight;
  if (!w || !h) throw new PhotoError("unsupported");
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new PhotoError("unsupported");
  if (mirror) {
    ctx.translate(w, 0);
    ctx.scale(-1, 1);
  }
  ctx.drawImage(video, 0, 0, w, h);
  const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, "image/jpeg", 0.92));
  canvas.width = canvas.height = 0;
  if (!blob) throw new PhotoError("unsupported");
  return blob;
}

function errorText(err: unknown, t: Strings): string {
  if (err instanceof VideoError) return err.kind === "too_long" ? t.videoTooLong : err.kind === "too_large" ? t.videoTooLarge : t.mediaUnsupported;
  if (err instanceof PhotoError) return err.kind === "too_large" ? t.photoTooLarge : t.mediaUnsupported;
  return t.mediaUnsupported;
}

const fmtSecs = (s: number) => `0:${String(Math.min(59, Math.floor(s))).padStart(2, "0")}`;

interface Props {
  t: Strings;
  onClose: () => void;
  /** Resolves once the media is stored; rejects on failure (the preview stays open). */
  onSend: (media: OutgoingMedia, viewOnce: boolean, onProgress: (f: number) => void) => Promise<void>;
}

/** Fullscreen camera (tap = photo, hold = video) → preview → send. */
export default function CameraScreen({ t, onClose, onSend }: Props) {
  const [captured, setCaptured] = useState<OutgoingMedia | null>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") (captured ? () => setCaptured(null) : onClose)();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [captured, onClose]);

  return (
    <div className="fixed inset-0 z-50 select-none bg-black text-white" role="dialog" aria-modal="true" aria-label={t.openCamera} data-testid="camera">
      {/* The camera keeps running under the preview → "back" is instant. */}
      <CameraView t={t} hidden={captured !== null} onClose={onClose} onCaptured={setCaptured} />
      {captured && <MediaPreview media={captured} t={t} onBack={() => setCaptured(null)} onSend={onSend} />}
    </div>
  );
}

function CameraView({
  t,
  hidden,
  onClose,
  onCaptured,
}: {
  t: Strings;
  hidden: boolean;
  onClose: () => void;
  onCaptured: (m: OutgoingMedia) => void;
}) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const [facing, setFacing] = useState<Facing>(loadFacing);
  const [cam, setCam] = useState<CamState>("starting");
  const [canSwitch, setCanSwitch] = useState(false);
  const [torchOk, setTorchOk] = useState(false);
  const [flash, setFlash] = useState(false);
  const [ring, setRing] = useState(false);
  const [blink, setBlink] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [recStart, setRecStart] = useState<number | null>(null);
  const [elapsed, setElapsed] = useState(0);
  const holdTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const recRef = useRef<{ rec: MediaRecorder; stopTimer: ReturnType<typeof setTimeout> } | null>(null);
  const mirror = facing === "user";
  const recording = recStart !== null;

  // ---- start / switch the camera --------------------------------------------------------
  useEffect(() => {
    let alive = true;
    const start = async () => {
      if (!navigator.mediaDevices?.getUserMedia) return setCam("unavailable");
      const video: MediaTrackConstraints = { facingMode: { ideal: facing }, width: { ideal: 1920 }, height: { ideal: 1080 } };
      let stream: MediaStream;
      try {
        stream = await navigator.mediaDevices.getUserMedia({ video, audio: true });
      } catch {
        try {
          stream = await navigator.mediaDevices.getUserMedia({ video, audio: false }); // no mic → silent videos
        } catch (err) {
          const name = (err as DOMException)?.name;
          if (alive) setCam(name === "NotAllowedError" || name === "SecurityError" ? "denied" : "unavailable");
          return;
        }
      }
      if (!alive) return stream.getTracks().forEach((tr) => tr.stop());
      streamRef.current = stream;
      const el = videoRef.current;
      if (el) {
        el.srcObject = stream;
        await el.play().catch(() => {});
      }
      const caps = stream.getVideoTracks()[0]?.getCapabilities?.() as { torch?: boolean } | undefined;
      setTorchOk(Boolean(caps?.torch));
      setCam("ready");
      const devices = await navigator.mediaDevices.enumerateDevices().catch(() => []);
      if (alive) setCanSwitch(devices.filter((d) => d.kind === "videoinput").length > 1);
    };
    void start();
    return () => {
      alive = false;
      streamRef.current?.getTracks().forEach((tr) => tr.stop());
      streamRef.current = null;
    };
  }, [facing]);

  // Recording timer (display only; the hard stop is a timeout).
  useEffect(() => {
    if (recStart === null) return;
    const id = setInterval(() => setElapsed((performance.now() - recStart) / 1000), 100);
    return () => clearInterval(id);
  }, [recStart]);

  function switchCamera() {
    if (recording || busy) return;
    const next: Facing = facing === "user" ? "environment" : "user";
    try {
      localStorage.setItem(FACING_KEY, next);
    } catch {
      /* ignore */
    }
    setCam("starting");
    setFacing(next);
  }

  // ---- photo ----------------------------------------------------------------------------
  async function takePhoto() {
    const video = videoRef.current;
    if (!video || cam !== "ready" || busy) return;
    setBusy(true);
    setError(null);
    const useRing = flash && mirror;
    const useTorch = flash && !mirror && torchOk;
    try {
      if (useRing) {
        setRing(true);
        await sleep(350); // let the face be lit by the screen and the exposure settle
      } else if (useTorch) {
        await setTorch(streamRef.current, true);
        await sleep(600);
      }
      const frame = await grabFrame(video, mirror);
      setBlink((b) => b + 1);
      const photo = await preparePhoto(frame);
      onCaptured({ kind: "image", bytes: photo.bytes, w: photo.w, h: photo.h });
    } catch (err) {
      setError(errorText(err, t));
    } finally {
      setRing(false);
      if (useTorch) void setTorch(streamRef.current, false);
      setBusy(false);
    }
  }

  // ---- video ----------------------------------------------------------------------------
  const stopRecording = useCallback(() => {
    const r = recRef.current;
    if (!r) return;
    recRef.current = null;
    clearTimeout(r.stopTimer);
    if (r.rec.state !== "inactive") r.rec.stop();
  }, []);

  function startRecording() {
    const stream = streamRef.current;
    const video = videoRef.current;
    if (!stream || !video || cam !== "ready" || typeof MediaRecorder === "undefined") return;
    const mimeType = pickVideoMime();
    let rec: MediaRecorder;
    try {
      rec = new MediaRecorder(stream, { ...(mimeType ? { mimeType } : {}), videoBitsPerSecond: VIDEO_BITS, audioBitsPerSecond: AUDIO_BITS });
    } catch {
      setError(t.mediaUnsupported);
      return;
    }
    const parts: Blob[] = [];
    let size = 0;
    const startedAt = performance.now();
    const useTorch = flash && !mirror && torchOk;
    const mirrored = mirror;
    rec.ondataavailable = (e) => {
      if (!e.data.size) return;
      parts.push(e.data);
      size += e.data.size;
      if (size > SIZE_GUARD) stopRecording();
    };
    rec.onstop = async () => {
      const dur = (performance.now() - startedAt) / 1000;
      setRecStart(null);
      setElapsed(0);
      setRing(false);
      if (useTorch) void setTorch(streamRef.current, false);
      const blob = new Blob(parts, { type: rec.mimeType || mimeType || "video/webm" });
      if (dur < 0.6 || blob.size === 0) return; // released almost immediately → nothing useful
      if (blob.size > MAX_MEDIA_BYTES) return setError(t.videoTooLarge);
      setBusy(true);
      try {
        const bytes = new Uint8Array(await blob.arrayBuffer());
        const meta = await readVideoMeta(blob);
        onCaptured({
          kind: "video",
          bytes,
          w: meta?.w || video.videoWidth || 720,
          h: meta?.h || video.videoHeight || 1280,
          dur: Math.min(MAX_VIDEO_SECONDS, meta?.dur && meta.dur > 0 ? meta.dur : dur),
          // Front camera: played back mirrored, like the live preview and front photos.
          ...(mirrored ? { mirror: true } : {}),
        });
      } catch (err) {
        setError(errorText(err, t));
      } finally {
        setBusy(false);
      }
    };
    if (flash && mirror) setRing(true);
    if (useTorch) void setTorch(stream, true);
    rec.start(500);
    recRef.current = { rec, stopTimer: setTimeout(stopRecording, MAX_VIDEO_MS) };
    setError(null);
    setRecStart(startedAt);
    navigator.vibrate?.(15);
  }

  useEffect(() => () => stopRecording(), [stopRecording]);

  // ---- shutter: tap = photo, hold = video -------------------------------------------------
  function onShutterDown(e: ReactPointerEvent<HTMLButtonElement>) {
    if (busy || recording || cam !== "ready") return;
    e.currentTarget.setPointerCapture(e.pointerId);
    holdTimer.current = setTimeout(() => {
      holdTimer.current = null;
      startRecording();
    }, HOLD_MS);
  }
  function onShutterUp() {
    if (holdTimer.current) {
      clearTimeout(holdTimer.current);
      holdTimer.current = null;
      void takePhoto();
    } else if (recRef.current) {
      stopRecording();
    }
  }
  function onShutterCancel() {
    if (holdTimer.current) {
      clearTimeout(holdTimer.current);
      holdTimer.current = null;
    }
    stopRecording();
  }

  // ---- gallery --------------------------------------------------------------------------
  async function onPick(file: File) {
    setBusy(true);
    setError(null);
    try {
      if (file.type.startsWith("video/")) {
        onCaptured({ ...(await prepareVideo(file)), gallery: true });
      } else {
        const photo = await preparePhoto(file);
        onCaptured({ kind: "image", bytes: photo.bytes, w: photo.w, h: photo.h, gallery: true });
      }
    } catch (err) {
      setError(errorText(err, t));
    } finally {
      setBusy(false);
    }
  }

  const showFlash = cam === "ready" && (mirror || torchOk);
  const R = 46;
  const C = 2 * Math.PI * R;
  const progress = Math.min(1, elapsed / MAX_VIDEO_SECONDS);

  return (
    <div className={`absolute inset-0 ${hidden ? "invisible" : ""}`} aria-hidden={hidden}>
      <video
        ref={videoRef}
        muted
        playsInline
        autoPlay
        className={`absolute inset-0 h-full w-full object-cover ${mirror ? "-scale-x-100" : ""} ${cam === "ready" ? "" : "opacity-0"}`}
        data-testid="camera-video"
      />

      {/* Front "flash": a bright ring light around the screen edge. */}
      {ring && <div className="camera-ring pointer-events-none absolute inset-0" data-testid="camera-ring" />}
      {blink > 0 && <div key={blink} className="camera-blink pointer-events-none absolute inset-0 bg-white" />}

      {cam !== "ready" && (
        <div className="absolute inset-0 flex items-center justify-center px-8 text-center text-[15px] leading-snug text-white/80">
          {cam === "starting" ? (
            <span className="flex items-center gap-2">
              <Loader2 className="h-5 w-5 animate-spin" /> {t.cameraStarting}
            </span>
          ) : (
            <p data-testid="camera-error">{cam === "denied" ? t.cameraDenied : t.cameraUnavailable}</p>
          )}
        </div>
      )}

      {/* Top bar */}
      <div className="absolute inset-x-0 top-0 flex items-start justify-between pl-[max(0.75rem,env(safe-area-inset-left))] pr-[max(0.75rem,env(safe-area-inset-right))] pt-[max(0.75rem,env(safe-area-inset-top))]">
        <CamButton label={t.close} onClick={onClose} testId="camera-close" disabled={recording}>
          <X className="h-6 w-6" />
        </CamButton>
        {recording ? (
          <span className="mt-2 flex items-center gap-2 rounded-full bg-black/45 px-3 py-1 text-sm font-semibold tabular-nums" role="status" aria-label={t.recording}>
            <span className="h-2.5 w-2.5 animate-pulse rounded-full bg-red-500" aria-hidden="true" />
            {fmtSecs(elapsed)} / {fmtSecs(MAX_VIDEO_SECONDS)}
          </span>
        ) : (
          <span />
        )}
        <div className="flex flex-col gap-3">
          {showFlash && (
            <CamButton label={flash ? t.flashOn : t.flashOff} onClick={() => setFlash((f) => !f)} pressed={flash} testId="camera-flash" disabled={recording}>
              {flash ? <Zap className="h-6 w-6 fill-current" /> : <ZapOff className="h-6 w-6" />}
            </CamButton>
          )}
          {canSwitch && (
            <CamButton label={t.switchCamera} onClick={switchCamera} testId="camera-switch" disabled={recording || busy}>
              <RefreshCcw className="h-6 w-6" />
            </CamButton>
          )}
        </div>
      </div>

      {/* Bottom: gallery · shutter */}
      <div className="absolute inset-x-0 bottom-0 pb-[max(1.5rem,env(safe-area-inset-bottom))]">
        {error && (
          <p role="alert" className="mx-auto mb-4 w-fit max-w-[90%] rounded-2xl bg-black/70 px-4 py-2 text-center text-sm text-red-200" data-testid="camera-msg">
            {error}
          </p>
        )}
        {!recording && !error && cam === "ready" && (
          <p className="mx-auto mb-4 w-fit rounded-full bg-black/40 px-3 py-1 text-center text-[13px] font-medium text-white/90 backdrop-blur">{t.cameraHint}</p>
        )}
        <div className="relative flex items-center justify-center">
          <button
            type="button"
            onClick={() => fileRef.current?.click()}
            disabled={recording || busy}
            aria-label={t.gallery}
            title={t.gallery}
            data-testid="camera-gallery"
            className="absolute left-[calc(50%-7.5rem)] flex h-12 w-12 items-center justify-center rounded-xl bg-black/35 ring-2 ring-white/80 backdrop-blur transition active:scale-90 disabled:opacity-40"
          >
            <Images className="h-6 w-6" />
          </button>
          <button
            type="button"
            aria-label={`${t.photo} / ${t.video}`}
            data-testid="camera-shutter"
            disabled={cam !== "ready" || busy}
            onPointerDown={onShutterDown}
            onPointerUp={onShutterUp}
            onPointerCancel={onShutterCancel}
            onContextMenu={(e) => e.preventDefault()}
            onKeyDown={(e) => {
              if (e.key === "Enter" || e.key === " ") {
                e.preventDefault();
                void takePhoto();
              }
            }}
            className="relative flex h-[88px] w-[88px] touch-none items-center justify-center rounded-full [-webkit-touch-callout:none] disabled:opacity-50"
          >
            <svg viewBox="0 0 100 100" className="absolute inset-0 h-full w-full -rotate-90 drop-shadow-[0_0_3px_rgba(0,0,0,0.45)]" aria-hidden="true">
              <circle cx="50" cy="50" r={R} fill="none" stroke="white" strokeWidth={recording ? 5 : 6} opacity={recording ? 0.35 : 1} />
              {recording && (
                <circle cx="50" cy="50" r={R} fill="none" stroke="#ff375f" strokeWidth="6" strokeLinecap="round" strokeDasharray={C} strokeDashoffset={C * (1 - progress)} />
              )}
            </svg>
            <span
              className={`rounded-full transition-all duration-200 ${recording ? "h-9 w-9 rounded-[10px] bg-[#ff375f]" : "h-[68px] w-[68px] bg-white/25"}`}
              aria-hidden="true"
            />
            {busy && !recording && <Loader2 className="absolute h-7 w-7 animate-spin" aria-hidden="true" />}
          </button>
        </div>
      </div>

      <input
        ref={fileRef}
        type="file"
        accept="image/*,video/*"
        className="hidden"
        data-testid="camera-file"
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = ""; // allow picking the same file again
          if (file) void onPick(file);
        }}
      />
    </div>
  );
}

function CamButton({
  label,
  onClick,
  children,
  testId,
  pressed,
  disabled,
}: {
  label: string;
  onClick: () => void;
  children: React.ReactNode;
  testId?: string;
  pressed?: boolean;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={label}
      title={label}
      aria-pressed={pressed}
      disabled={disabled}
      data-testid={testId}
      className={`flex h-11 w-11 items-center justify-center rounded-full backdrop-blur transition active:scale-90 disabled:opacity-40 ${
        pressed ? "bg-yellow-300 text-black" : "bg-black/35 text-white"
      }`}
    >
      {children}
    </button>
  );
}

/** Captured / picked media before sending: photos "save in chat" (default: view once), videos always view once. */
function MediaPreview({
  media,
  t,
  onBack,
  onSend,
}: {
  media: OutgoingMedia;
  t: Strings;
  onBack: () => void;
  onSend: Props["onSend"];
}) {
  const [blob] = useState(() => new Blob([media.bytes], { type: sniffMediaType(media.bytes) }));
  const url = useObjectUrl(blob);
  const [saveInChat, setSaveInChat] = useState(false);
  const [sending, setSending] = useState(false);
  const [progress, setProgress] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [muted, setMuted] = useState(false);
  const videoRef = useRef<HTMLVideoElement>(null);

  // Videos play with sound if the browser allows it, otherwise muted (tap the badge for sound).
  useEffect(() => {
    const v = videoRef.current;
    if (!v) return;
    v.play().catch(() => {
      v.muted = true;
      setMuted(true);
      void v.play().catch(() => {});
    });
  }, [url]);

  async function send() {
    if (sending) return;
    setSending(true);
    setError(null);
    setProgress(0);
    try {
      await onSend(media, media.kind === "video" || !saveInChat, setProgress);
    } catch {
      setError(t.mediaFailed);
      setSending(false);
    }
  }

  return (
    <div className="absolute inset-0 bg-black" data-testid="media-preview" data-kind={media.kind}>
      {url &&
        (media.kind === "image" ? (
          // eslint-disable-next-line @next/next/no-img-element -- local blob: preview
          <img src={url} alt={t.photo} className="absolute inset-0 h-full w-full object-contain" data-testid="preview-img" draggable={false} />
        ) : (
          <video
            ref={videoRef}
            src={url}
            loop
            playsInline
            className={`absolute inset-0 h-full w-full object-contain ${media.mirror ? "-scale-x-100" : ""}`}
            data-testid="preview-video"
            onClick={() => {
              const v = videoRef.current;
              if (v && v.muted) {
                v.muted = false;
                setMuted(false);
              }
            }}
          />
        ))}

      <div className="absolute inset-x-0 top-0 flex items-start justify-between pl-[max(0.75rem,env(safe-area-inset-left))] pr-[max(0.75rem,env(safe-area-inset-right))] pt-[max(0.75rem,env(safe-area-inset-top))]">
        <CamButton label={t.discard} onClick={onBack} testId="preview-discard" disabled={sending}>
          <X className="h-6 w-6" />
        </CamButton>
        <span className="mt-2 flex items-center gap-1.5 rounded-full bg-black/45 px-3 py-1 text-[12px] font-medium text-white/85 backdrop-blur">
          <Lock className="h-3.5 w-3.5" aria-hidden="true" /> {t.e2eeNote}
        </span>
        <span className="w-11" />
      </div>

      {media.kind === "video" && muted && (
        <span className="pointer-events-none absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 rounded-full bg-black/55 px-3 py-1.5 text-sm">🔇</span>
      )}

      <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/70 to-transparent px-[max(1rem,env(safe-area-inset-left))] pb-[max(1.25rem,env(safe-area-inset-bottom))] pt-10">
        {error && (
          <p role="alert" className="mb-3 text-center text-sm text-red-200" data-testid="preview-error">
            {error}
          </p>
        )}
        <div className="flex items-center gap-3">
          {media.kind === "video" ? (
            // Videos can't be saved in chat (storage) → fixed, non-interactive label.
            <div
              className="flex h-12 min-w-0 flex-1 items-center gap-2.5 rounded-full bg-black/45 px-4 text-white ring-1 ring-white/25 backdrop-blur"
              data-testid="viewonce-fixed"
            >
              <ViewOnceIcon className="h-6 w-6 shrink-0" />
              <span className="min-w-0">
                <span className="block truncate text-[14px] font-semibold leading-tight">{t.viewOnceMode}</span>
                <span className="block truncate text-[11.5px] leading-tight text-white/65">{t.videoViewOnceHint}</span>
              </span>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => setSaveInChat((v) => !v)}
              disabled={sending}
              aria-pressed={saveInChat}
              data-testid="save-toggle"
              className={`flex h-12 min-w-0 flex-1 items-center gap-2.5 rounded-full px-4 text-left ring-1 backdrop-blur transition active:scale-[0.98] disabled:opacity-60 ${
                saveInChat ? "bg-white text-black ring-white" : "bg-black/45 text-white ring-white/25"
              }`}
            >
              {saveInChat ? <Bookmark className="h-5 w-5 shrink-0 fill-current" /> : <ViewOnceIcon className="h-6 w-6 shrink-0" />}
              <span className="min-w-0">
                <span className="block truncate text-[14px] font-semibold leading-tight">{saveInChat ? t.saveInChat : t.viewOnceMode}</span>
                <span className={`block truncate text-[11.5px] leading-tight ${saveInChat ? "text-black/60" : "text-white/65"}`}>
                  {saveInChat ? t.savedHint : t.viewOnceHint}
                </span>
              </span>
            </button>
          )}
          <button
            type="button"
            onClick={send}
            disabled={sending}
            aria-label={t.send}
            data-testid="media-send"
            className="relative flex h-14 w-14 shrink-0 items-center justify-center rounded-full bg-mine text-white shadow-lg transition active:scale-90 disabled:opacity-90"
          >
            {sending ? (
              <>
                <svg viewBox="0 0 56 56" className="absolute inset-0 h-full w-full -rotate-90" aria-hidden="true">
                  <circle cx="28" cy="28" r="25" fill="none" stroke="rgba(255,255,255,.25)" strokeWidth="3" />
                  <circle cx="28" cy="28" r="25" fill="none" stroke="white" strokeWidth="3" strokeLinecap="round" strokeDasharray={157} strokeDashoffset={157 * (1 - progress)} />
                </svg>
                <Loader2 className="h-6 w-6 animate-spin" aria-label={t.sendingMedia} />
              </>
            ) : (
              <ArrowUp className="h-6 w-6" strokeWidth={2.5} />
            )}
          </button>
        </div>
      </div>
    </div>
  );
}
