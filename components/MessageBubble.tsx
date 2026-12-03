"use client";

import { memo, useEffect, useEffectEvent, useRef, useState, useSyncExternalStore } from "react";
import { AlertCircle, Clock, Languages, Reply, RotateCw } from "lucide-react";
import { BubbleQuote } from "./ReplyQuote";
import type { ChatMessage } from "@/lib/useRoom";
import type { LangCode } from "@/lib/languages";
import type { Strings } from "@/lib/i18n";
import { colorFor } from "@/lib/nameColor";
import { translator, type TranslationState } from "@/lib/translator";

interface Props {
  msg: ChatMessage;
  /** The message `msg` replies to, if it is loaded (for its translation). */
  quoted?: ChatMessage;
  first: boolean;
  last: boolean;
  pending: boolean;
  targetLang: LangCode;
  roomHash: string;
  time: string;
  t: Strings;
  onReply?: (msg: ChatMessage) => void;
  onJumpTo?: (id: string) => void;
}

const getServerSnapshot = (): TranslationState | undefined => undefined;

/** Swipe distance (px) that triggers a reply, and the maximum the bubble follows the finger. */
const SWIPE_TRIGGER = 48;
const SWIPE_MAX = 80;
/** Finger travel (px) after which the gesture is classified as reply swipe or scroll. Must stay
 *  below the browser's own scroll threshold (~8–10 px), so the decision is ours, not the browser's. */
const LOCK_DISTANCE = 6;
/** Max. |dy|/dx for a reply swipe: tan(50°). A thumb swipe is an arc (~25–45°); scrolling is >60°. */
const MAX_SLOPE = 1.2;
/** A quick flick triggers the reply before SWIPE_TRIGGER is reached. */
const FLICK_MIN_DX = 24;
const FLICK_SPEED = 0.45; // px/ms

interface Swipe {
  id: number;
  x: number;
  y: number;
  phase: "pending" | "swiping";
  dx: number;
  armed: boolean;
  lastX: number;
  lastT: number;
  vx: number;
}

/** Moves the bubble and fades in the reply icon (direct DOM, no re-render per frame). */
function applyOffset(bubble: HTMLElement, icon: HTMLElement, dx: number, animate: boolean) {
  const p = Math.min(1, dx / SWIPE_TRIGGER);
  const transition = animate ? "transform 200ms ease-out, opacity 200ms ease-out" : "none";
  bubble.style.transition = transition;
  bubble.style.transform = dx > 0 ? `translateX(${dx}px)` : "";
  icon.style.transition = transition;
  icon.style.opacity = String(p);
  icon.style.transform = `translate(${dx / 2 - 14}px, -50%) scale(${0.5 + 0.5 * p})`;
}

function findTouch(list: TouchList, id: number): Touch | undefined {
  for (let i = 0; i < list.length; i++) if (list[i].identifier === id) return list[i];
  return undefined;
}

function MessageBubble({ msg, quoted, first, last, pending, targetLang, roomHash, time, t, onReply, onJumpTo }: Props) {
  const { id, text, sourceLang, mine } = msg;
  const needsTranslation = sourceLang !== targetLang;
  const state = useSyncExternalStore(
    translator.subscribe,
    () => (needsTranslation ? translator.get(id, targetLang, text) : undefined),
    getServerSnapshot,
  );
  const [showOriginal, setShowOriginal] = useState(true);
  const rowRef = useRef<HTMLDivElement>(null);
  const bubbleRef = useRef<HTMLDivElement>(null);
  const iconRef = useRef<HTMLDivElement>(null);
  const suppressClickUntil = useRef(0);
  const reply = useEffectEvent(() => onReply?.(msg));
  const canReply = onReply !== undefined;

  // Translate lazily once the bubble is (nearly) visible → protects the free API quota.
  useEffect(() => {
    if (!needsTranslation || translator.get(id, targetLang, text)) return;
    const el = rowRef.current;
    if (!el) return;
    const io = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          translator.request({ id, text, sourceLang }, targetLang, roomHash);
          io.disconnect();
        }
      },
      { rootMargin: "400px 0px" },
    );
    io.observe(el);
    return () => io.disconnect();
  }, [needsTranslation, id, text, sourceLang, targetLang, roomHash]);

  // ---- swipe right to reply ----------------------------------------------------------------
  // Native touch listeners (React's are passive): touchmove must be able to preventDefault(), so a
  // diagonal reply swipe is not taken over by vertical scrolling. The direction is decided after
  // LOCK_DISTANCE px; anything steeper than MAX_SLOPE or to the left is left to the browser (scroll).
  useEffect(() => {
    const row = rowRef.current;
    const bubble = bubbleRef.current;
    const icon = iconRef.current;
    if (!canReply || !row || !bubble || !icon) return;
    let s: Swipe | null = null;

    const finish = (commit: boolean, timeStamp: number) => {
      const cur = s;
      s = null;
      if (!cur || cur.phase !== "swiping") return;
      suppressClickUntil.current = Date.now() + 400; // no accidental tap on buttons after a swipe
      applyOffset(bubble, icon, 0, true);
      const flick = cur.dx >= FLICK_MIN_DX && cur.vx >= FLICK_SPEED && timeStamp - cur.lastT < 80;
      if (commit && (cur.armed || flick)) reply();
    };

    const onStart = (e: TouchEvent) => {
      if (s) finish(false, e.timeStamp); // second finger → no swipe
      if (e.touches.length !== 1) return;
      const t = e.touches[0];
      s = { id: t.identifier, x: t.clientX, y: t.clientY, phase: "pending", dx: 0, armed: false, lastX: t.clientX, lastT: e.timeStamp, vx: 0 };
    };

    const onMove = (e: TouchEvent) => {
      if (!s) return;
      if (e.touches.length > 1) return finish(false, e.timeStamp);
      const t = findTouch(e.touches, s.id);
      if (!t) return;
      const dx = t.clientX - s.x;
      const dy = t.clientY - s.y;
      if (s.phase === "pending") {
        if (Math.hypot(dx, dy) < LOCK_DISTANCE) return;
        if (dx > 0 && Math.abs(dy) <= dx * MAX_SLOPE && e.cancelable) {
          s.phase = "swiping";
        } else {
          s = null; // vertical / leftward → normal scrolling
          return;
        }
      }
      if (e.cancelable) e.preventDefault(); // keeps the list from scrolling while swiping
      const dt = e.timeStamp - s.lastT;
      if (dt > 0) {
        const v = (t.clientX - s.lastX) / dt;
        s.vx = s.vx === 0 ? v : 0.6 * v + 0.4 * s.vx;
      }
      s.lastX = t.clientX;
      s.lastT = e.timeStamp;
      // Follows the finger 1:1 up to the trigger point, then with resistance.
      const eased = dx <= SWIPE_TRIGGER ? dx : SWIPE_TRIGGER + (dx - SWIPE_TRIGGER) * 0.35;
      s.dx = Math.max(0, Math.min(eased, SWIPE_MAX));
      if (!s.armed && s.dx >= SWIPE_TRIGGER) {
        s.armed = true;
        navigator.vibrate?.(10);
      } else if (s.armed && s.dx < SWIPE_TRIGGER) {
        s.armed = false;
      }
      applyOffset(bubble, icon, s.dx, false);
    };

    const onEnd = (e: TouchEvent) => {
      if (s && findTouch(e.changedTouches, s.id)) finish(true, e.timeStamp);
    };
    const onCancel = (e: TouchEvent) => finish(false, e.timeStamp);

    row.addEventListener("touchstart", onStart, { passive: true });
    row.addEventListener("touchmove", onMove, { passive: false });
    row.addEventListener("touchend", onEnd);
    row.addEventListener("touchcancel", onCancel);
    return () => {
      row.removeEventListener("touchstart", onStart);
      row.removeEventListener("touchmove", onMove);
      row.removeEventListener("touchend", onEnd);
      row.removeEventListener("touchcancel", onCancel);
      if (s?.phase === "swiping") applyOffset(bubble, icon, 0, false);
    };
  }, [canReply]);

  const isPendingTranslation = needsTranslation && (!state || state.status === "pending");
  const isError = needsTranslation && state?.status === "error";
  const translated = state?.status === "done" ? state.text : null;

  const bubbleShape = last ? (mine ? "rounded-br-[6px]" : "rounded-bl-[6px]") : "";
  const langTag = (
    <span className="mr-1.5 inline-block rounded bg-black/25 px-1 py-px align-[1px] text-[10px] font-semibold uppercase tracking-wide">
      {sourceLang}
    </span>
  );

  // Desktop (mouse): reply button next to the bubble on hover / keyboard focus.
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
      data-translation={needsTranslation ? (state?.status ?? "pending") : "none"}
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
          className={`bubble-in relative rounded-[20px] px-3.5 pb-1.5 pt-2 text-white ${
            mine ? "bg-mine" : "bg-theirs"
          } ${msg.replyTo ? "min-w-48" : "min-w-0"} ${bubbleShape}`}
        >
          {!mine && first && (
            <p className="mb-0.5 truncate text-[13px] font-semibold" style={{ color: colorFor(msg.senderId) }}>
              {msg.sender}
            </p>
          )}

          {msg.replyTo && (
            <BubbleQuote
              quote={msg.replyTo}
              original={quoted}
              targetLang={targetLang}
              roomHash={roomHash}
              inMine={mine}
              onJump={onJumpTo}
              t={t}
            />
          )}

          {isPendingTranslation ? (
            <p className="translating text-[16px] leading-[1.35] text-white/70" aria-live="polite">
              <Languages className="mr-1.5 inline h-4 w-4 align-[-2px]" aria-hidden="true" />
              {t.translating}
            </p>
          ) : (
            <p
              dir="auto"
              className="whitespace-pre-wrap text-[16px] leading-[1.35] [overflow-wrap:anywhere]"
              data-testid="message-text"
            >
              {translated ?? text}
            </p>
          )}

          {isError && (
            <p className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[12px] text-amber-200/90">
              <span className="inline-flex items-center gap-1">
                <AlertCircle className="h-3.5 w-3.5" aria-hidden="true" />
                {state.kind === "limit" ? t.translationLimited : t.translationFailed}
              </span>
              <button
                type="button"
                className="inline-flex items-center gap-1 font-semibold underline-offset-2 hover:underline"
                onClick={() => translator.request({ id, text, sourceLang }, targetLang, roomHash, true)}
              >
                <RotateCw className="h-3 w-3" aria-hidden="true" />
                {t.retry}
              </button>
            </p>
          )}

          {needsTranslation && !isError && (isPendingTranslation || showOriginal) && (
            <p
              dir="auto"
              className="mt-1.5 whitespace-pre-wrap border-t border-white/10 pt-1.5 text-[13px] leading-snug text-white/65 [overflow-wrap:anywhere]"
              data-testid="message-original"
            >
              {langTag}
              {text}
            </p>
          )}

          <div className="mt-0.5 flex items-center justify-end gap-2 text-[11px] leading-4 text-white/55">
            {needsTranslation && !isError && !isPendingTranslation && (
              <button
                type="button"
                onClick={() => setShowOriginal((v) => !v)}
                className="mr-auto font-medium text-white/70 hover:text-white"
                aria-expanded={showOriginal}
              >
                {!showOriginal && <span className="mr-1 uppercase">{sourceLang} ·</span>}
                {showOriginal ? t.hideOriginal : t.showOriginal}
              </button>
            )}
            <span className="tabular-nums">{time}</span>
            {mine && pending && <Clock className="h-3 w-3" aria-label="sending" />}
          </div>
        </div>
        {!mine && replyButton}
      </div>
    </div>
  );
}

export default memo(MessageBubble);
