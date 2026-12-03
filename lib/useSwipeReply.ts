"use client";

import { useEffect, useEffectEvent, useRef, type RefObject } from "react";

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

/**
 * Swipe right on a message row to reply (touch only; desktop uses a hover button).
 * Returns a ref with the time until which clicks inside the row should be ignored
 * (so a swipe that ends on a button doesn't also press it).
 */
export function useSwipeReply(
  rowRef: RefObject<HTMLElement | null>,
  bubbleRef: RefObject<HTMLElement | null>,
  iconRef: RefObject<HTMLElement | null>,
  onReply: (() => void) | undefined,
) {
  const suppressClickUntil = useRef(0);
  const reply = useEffectEvent(() => onReply?.());
  const canReply = onReply !== undefined;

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
  }, [canReply, rowRef, bubbleRef, iconRef]);

  return suppressClickUntil;
}
