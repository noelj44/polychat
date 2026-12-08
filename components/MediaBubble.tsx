"use client";

import { memo, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { AlertCircle, Clock, ImageOff, Images, Loader2, Lock, Reply, RotateCw } from "lucide-react";
import { BubbleQuote } from "./ReplyQuote";
import type { Strings } from "@/lib/i18n";
import { isDmKey } from "@/lib/chatKey";
import type { LangCode } from "@/lib/languages";
import { consumeViewOnce, loadMedia, MediaGoneError, VIEW_ONCE_TTL_MS } from "@/lib/media";
import { useMediaContext } from "@/lib/mediaContext";
import { colorFor } from "@/lib/nameColor";
import { getDeviceId } from "@/lib/session";
import { useObjectUrl } from "@/lib/useObjectUrl";
import type { ChatMessage } from "@/lib/useChat";
import { useSwipeReply } from "@/lib/useSwipeReply";

/** "1" in a dashed circle – the usual view-once symbol. */
export function ViewOnceIcon({ className = "" }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className} aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2">
      <circle cx="12" cy="12" r="9.5" strokeDasharray="4 2.2" />
      <path d="M10.5 9.2 12.6 7.8V16.5" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

/** Photo = red, video = purple (filled = not opened yet, outline = opened / gone). */
const KIND_COLOR = { image: "#ff375f", video: "#bf5af2" } as const;

function subscribeMinute(cb: () => void) {
  const id = setInterval(cb, 60_000);
  return () => clearInterval(id);
}
const nowMinute = () => Math.floor(Date.now() / 60_000);

const fmtDur = (s: number) => `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, "0")}`;

type LoadState = "idle" | "loading" | "ready" | "error" | "gone";

interface Props {
  msg: ChatMessage;
  quoted?: ChatMessage;
  first: boolean;
  last: boolean;
  pending: boolean;
  targetLang: LangCode;
  time: string;
  t: Strings;
  onReply?: (msg: ChatMessage) => void;
  onJumpTo?: (id: string) => void;
}

function MediaBubble({ msg, quoted, first, last, pending, targetLang, time, t, onReply, onJumpTo }: Props) {
  const { chatKey, mediaKey, openedIds, openViewer, requestUnlock } = useMediaContext();
  const media = msg.media!;
  const { mine } = msg;
  const [state, setState] = useState<LoadState>("idle");
  const [blob, setBlob] = useState<Blob | null>(null);
  const [attempt, setAttempt] = useState(0);
  const url = useObjectUrl(blob);
  const rowRef = useRef<HTMLDivElement>(null);
  const bubbleRef = useRef<HTMLDivElement>(null);
  const iconRef = useRef<HTMLDivElement>(null);
  const suppressClickUntil = useSwipeReply(rowRef, bubbleRef, iconRef, onReply ? () => onReply(msg) : undefined);
  const minute = useSyncExternalStore(subscribeMinute, nowMinute, () => 0);

  const opened = openedIds.has(media.id);
  const expired = media.viewOnce && !opened && minute > 0 && minute * 60_000 - msg.timestamp > VIEW_ONCE_TTL_MS;
  const kindLabel = media.kind === "image" ? t.photo : t.video;

  // Saved photos: fetch + decrypt once the bubble is (nearly) on screen.
  useEffect(() => {
    if (media.viewOnce || media.kind !== "image" || !mediaKey) return;
    const el = rowRef.current;
    if (!el) return;
    let alive = true;
    const io = new IntersectionObserver(
      (entries) => {
        if (!entries.some((e) => e.isIntersecting)) return;
        io.disconnect();
        setState("loading");
        loadMedia(chatKey, mediaKey, media).then(
          (b) => {
            if (!alive) return;
            setBlob(b);
            setState("ready");
          },
          (err) => alive && setState(err instanceof MediaGoneError ? "gone" : "error"),
        );
      },
      { rootMargin: "600px 0px" },
    );
    io.observe(el);
    return () => {
      alive = false;
      io.disconnect();
    };
  }, [media, chatKey, mediaKey, attempt]);

  async function openViewOnce() {
    if (!mediaKey) return requestUnlock();
    setState("loading");
    try {
      const b = await consumeViewOnce(chatKey, mediaKey, media, getDeviceId());
      setState("idle");
      openViewer(msg, b);
    } catch (err) {
      setState(err instanceof MediaGoneError ? "gone" : "error");
    }
  }

  const footer = (
    <span className="flex items-center gap-1 tabular-nums">
      {time}
      {mine && pending && <Clock className="h-3 w-3" aria-label="sending" />}
    </span>
  );

  let body: React.ReactNode;
  let dataState: string;

  if (media.viewOnce) {
    // Snapchat-like status row; the content itself is never shown inline.
    const gone = expired || state === "gone";
    const done = opened || gone;
    dataState = mine ? (opened ? "opened" : gone ? "gone" : "sent") : opened ? "opened" : gone ? "gone" : state === "error" ? "error" : state === "loading" ? "loading" : "unopened";
    const status = opened
      ? t.viewOnceOpened
      : gone
        ? t.mediaGone
        : mine
          ? t.viewOnceSent
          : state === "error"
            ? t.mediaLoadFailed
            : !mediaKey && mediaKey !== undefined
              ? (isDmKey(chatKey) ? t.mediaLockedPassword : t.mediaLocked)
              : t.tapToView;
    const canOpen = !mine && !done && state !== "loading";
    // On the own (blue) bubble the kind colours have too little contrast → white.
    const color = mine ? "#ffffff" : KIND_COLOR[media.kind];
    body = (
      <button
        type="button"
        disabled={!canOpen}
        onClick={openViewOnce}
        data-testid="viewonce-open"
        className="flex w-[min(15.5rem,64vw)] items-center gap-3 px-3.5 py-2.5 text-left disabled:cursor-default"
      >
        <span className="relative flex h-9 w-9 shrink-0 items-center justify-center" aria-hidden="true">
          {state === "loading" ? (
            <Loader2 className="h-6 w-6 animate-spin" style={{ color }} />
          ) : (
            <span
              className="h-[22px] w-[22px] rounded-[6px] border-[2.5px]"
              style={{ borderColor: color, backgroundColor: done ? "transparent" : color }}
            />
          )}
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[15px] font-semibold" style={{ color: done ? undefined : color }}>
            {kindLabel}
            {media.kind === "video" && media.dur ? <span className="ml-1.5 text-[13px] font-medium text-white/55">{fmtDur(media.dur)}</span> : null}
          </span>
          <span className={`block truncate text-[13px] ${done ? "text-white/50" : "text-white/75"}`} data-testid="viewonce-status">
            {status}
          </span>
        </span>
        {state === "error" && <RotateCw className="h-4 w-4 shrink-0 text-white/70" aria-hidden="true" />}
      </button>
    );
  } else {
    // Saved in chat – only photos (videos are always view once).
    const ratio = `${media.w} / ${media.h}`;
    const locked = mediaKey === null;
    dataState = locked ? "locked" : state === "idle" ? "loading" : state;
    const overlay = locked ? (
      <button
        type="button"
        onClick={requestUnlock}
        data-testid="media-locked"
        className="flex h-full min-h-28 w-full flex-col items-center justify-center gap-2 px-4 text-center text-[13px] text-white/75"
      >
        <Lock className="h-6 w-6" aria-hidden="true" />
        {(isDmKey(chatKey) ? t.mediaLockedPassword : t.mediaLocked)}
      </button>
    ) : state === "error" || state === "gone" ? (
      <button
        type="button"
        disabled={state === "gone"}
        onClick={() => {
          setState("idle");
          setAttempt((a) => a + 1);
        }}
        className="flex h-full min-h-28 w-full flex-col items-center justify-center gap-2 px-4 text-center text-[13px] text-white/75"
      >
        {state === "gone" ? <ImageOff className="h-6 w-6" /> : <AlertCircle className="h-6 w-6" />}
        {state === "gone" ? t.mediaGone : `${t.mediaLoadFailed} ${t.retry}`}
      </button>
    ) : null;

    const content =
      overlay ??
      (state === "ready" && url ? (
          <button type="button" className="block h-full w-full" onClick={() => blob && openViewer(msg, blob)} aria-label={t.photo}>
            {/* eslint-disable-next-line @next/next/no-img-element -- decrypted blob: URL, not optimisable */}
            <img src={url} alt={t.photo} className="h-full w-full object-cover" data-testid="media-img" draggable={false} />
          </button>
        ) : (
          <div className="shimmer flex h-full min-h-28 w-full items-center justify-center">
            <Loader2 className="h-6 w-6 animate-spin text-white/60" aria-label={t.photo} />
          </div>
        ));
    body = (
      <div className="p-1">
        <div
          className="relative max-h-[22rem] w-[min(16.5rem,66vw)] overflow-hidden rounded-[16px] bg-black/25"
          style={{ aspectRatio: ratio }}
        >
          {content}
          {media.gallery && !locked && (
            <span
              className="pointer-events-none absolute left-2 top-1.5 flex items-center gap-1 rounded-full bg-black/45 px-1.5 py-px text-[11px] leading-4 text-white/90"
              data-testid="gallery-badge"
            >
              <Images className="h-3 w-3" aria-hidden="true" />
              {t.fromGallery}
            </span>
          )}
          <span className="pointer-events-none absolute bottom-1.5 right-2 rounded-full bg-black/45 px-1.5 py-px text-[11px] leading-4 text-white/90">
            {footer}
          </span>
        </div>
      </div>
    );
  }

  const bubbleShape = last ? (mine ? "rounded-br-[6px]" : "rounded-bl-[6px]") : "";
  const replyButton = onReply && (
    <button
      type="button"
      onClick={() => onReply(msg)}
      aria-label={t.reply}
      title={t.reply}
      data-testid="reply-button"
      className="hidden h-8 w-8 shrink-0 items-center justify-center self-center rounded-full text-white/50 opacity-0 transition hover:bg-white/10 hover:text-white focus-visible:opacity-100 group-hover:opacity-100 [@media(hover:hover)_and_(pointer:fine)]:flex"
    >
      <Reply className="h-4 w-4" />
    </button>
  );

  return (
    <div
      ref={rowRef}
      className={`group flex touch-pan-y px-3 ${mine ? "justify-end" : "justify-start"} ${first ? "mt-2.5" : "mt-[3px]"}`}
      data-testid="message"
      data-id={msg.id}
      data-mine={mine ? "1" : "0"}
      data-kind={media.viewOnce ? `viewonce-${media.kind}` : media.kind}
      data-media-state={dataState}
      data-translation="none"
      onClickCapture={(e) => {
        if (Date.now() < suppressClickUntil.current) {
          e.preventDefault();
          e.stopPropagation();
        }
      }}
    >
      <div className="relative flex min-w-0 max-w-[82%] items-end gap-1 sm:max-w-[70%]">
        <div
          ref={iconRef}
          aria-hidden="true"
          className="pointer-events-none absolute left-0 top-1/2 flex h-7 w-7 items-center justify-center rounded-full bg-white/15 text-white opacity-0"
          style={{ transform: "translate(-14px, -50%) scale(0.5)" }}
        >
          <Reply className="h-4 w-4" />
        </div>
        {mine && replyButton}
        <div
          ref={bubbleRef}
          className={`bubble-in relative overflow-hidden rounded-[20px] text-white ${mine ? "bg-mine" : "bg-theirs"} ${bubbleShape}`}
        >
          {!mine && first && !isDmKey(chatKey) && (
            <p className="truncate px-3.5 pt-2 text-[13px] font-semibold" style={{ color: colorFor(msg.senderId) }}>
              {msg.sender}
            </p>
          )}
          {msg.replyTo && (
            <div className="px-2 pt-2">
              <BubbleQuote quote={msg.replyTo} original={quoted} targetLang={targetLang} chatKey={chatKey} inMine={mine} onJump={onJumpTo} t={t} />
            </div>
          )}
          {body}
          {media.viewOnce && <div className="flex justify-end px-3 pb-1.5 text-[11px] leading-4 text-white/55">{footer}</div>}
        </div>
        {!mine && replyButton}
      </div>
    </div>
  );
}

export default memo(MediaBubble);
