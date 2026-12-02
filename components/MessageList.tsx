"use client";

import { useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { ChevronDown, Loader2, MessagesSquare } from "lucide-react";
import MessageBubble from "./MessageBubble";
import type { ChatMessage, RoomStatus } from "@/lib/useRoom";
import type { LangCode } from "@/lib/languages";
import { UI_LOCALE, type Strings, type UiLang } from "@/lib/i18n";

const GROUP_GAP_MS = 5 * 60 * 1000;

type Item =
  | { type: "day"; key: string; label: string }
  | { type: "msg"; key: string; msg: ChatMessage; first: boolean; last: boolean };

function dayKey(ts: number) {
  const d = new Date(ts);
  return `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
}

// "today|yesterday" day keys, re-evaluated every minute (stable string → no extra renders).
function subscribeMinute(cb: () => void) {
  const id = setInterval(cb, 60_000);
  return () => clearInterval(id);
}
function getDayKeys() {
  return `${dayKey(Date.now())}|${dayKey(Date.now() - 86_400_000)}`;
}

interface Props {
  messages: ChatMessage[];
  status: RoomStatus;
  pendingIds: ReadonlySet<string>;
  targetLang: LangCode;
  roomHash: string;
  uiLang: UiLang;
  t: Strings;
}

export default function MessageList({ messages, status, pendingIds, targetLang, roomHash, uiLang, t }: Props) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const atBottomRef = useRef(true);
  const autoScrollUntilRef = useRef(0);
  const prevLenRef = useRef(0);
  const [showJump, setShowJump] = useState(false);
  const [seenCount, setSeenCount] = useState(0);

  const locale = UI_LOCALE[uiLang];
  const timeFmt = useMemo(() => new Intl.DateTimeFormat(locale, { hour: "2-digit", minute: "2-digit" }), [locale]);

  const dayKeys = useSyncExternalStore(subscribeMinute, getDayKeys, () => "|");

  const items = useMemo<Item[]>(() => {
    const dateFmt = new Intl.DateTimeFormat(locale, { weekday: "short", day: "numeric", month: "long" });
    const [today, yesterday] = dayKeys.split("|");
    const out: Item[] = [];
    messages.forEach((m, i) => {
      const prev = messages[i - 1];
      const next = messages[i + 1];
      const dk = dayKey(m.timestamp);
      if (!prev || dayKey(prev.timestamp) !== dk) {
        const label = dk === today ? t.today : dk === yesterday ? t.yesterday : dateFmt.format(m.timestamp);
        out.push({ type: "day", key: `day-${dk}`, label });
      }
      const sameAsPrev =
        prev &&
        prev.senderId === m.senderId &&
        dayKey(prev.timestamp) === dk &&
        m.timestamp - prev.timestamp < GROUP_GAP_MS;
      const sameAsNext =
        next &&
        next.senderId === m.senderId &&
        dayKey(next.timestamp) === dk &&
        next.timestamp - m.timestamp < GROUP_GAP_MS;
      out.push({ type: "msg", key: m.id, msg: m, first: !sameAsPrev, last: !sameAsNext });
    });
    return out;
  }, [messages, locale, t, dayKeys]);

  function scrollToBottom(smooth: boolean) {
    const el = scrollRef.current;
    if (!el) return;
    atBottomRef.current = true;
    if (smooth) {
      autoScrollUntilRef.current = Date.now() + 700;
      el.scrollTo({ top: el.scrollHeight, behavior: "smooth" });
    } else {
      el.scrollTop = el.scrollHeight;
    }
  }

  // New messages: jump on first load, smooth-scroll if the user is at the bottom or sent it.
  useLayoutEffect(() => {
    const prevLen = prevLenRef.current;
    prevLenRef.current = messages.length;
    if (messages.length === 0) return;
    if (prevLen === 0) {
      scrollToBottom(false);
      return;
    }
    if (messages.length > prevLen) {
      const last = messages[messages.length - 1];
      if (atBottomRef.current || last.mine) scrollToBottom(true);
    }
  }, [messages]);

  // Keep pinned to the bottom when bubbles grow (translation arrives) or the keyboard opens.
  useEffect(() => {
    const el = scrollRef.current;
    const content = contentRef.current;
    if (!el || !content) return;
    const ro = new ResizeObserver(() => {
      if (atBottomRef.current) el.scrollTop = el.scrollHeight;
    });
    ro.observe(el);
    ro.observe(content);
    return () => ro.disconnect();
  }, []);

  function onScroll() {
    const el = scrollRef.current;
    if (!el) return;
    const dist = el.scrollHeight - el.scrollTop - el.clientHeight;
    const atBottom = dist < 80;
    if (atBottom || Date.now() > autoScrollUntilRef.current) atBottomRef.current = atBottom;
    setShowJump(dist > 240);
    if (atBottom) setSeenCount(messages.length);
  }

  const unseen = showJump ? messages.slice(seenCount).filter((m) => !m.mine).length : 0;

  return (
    <div className="relative min-h-0 flex-1">
      <div
        ref={scrollRef}
        onScroll={onScroll}
        className="h-full overflow-y-auto overflow-x-hidden overscroll-contain"
        role="log"
        aria-live="polite"
        aria-label="messages"
        data-testid="message-list"
      >
        <div ref={contentRef} className="flex min-h-full flex-col justify-end pb-3 pt-2">
          {status === "loading" && (
            <div className="flex flex-1 items-center justify-center text-muted">
              <Loader2 className="h-6 w-6 animate-spin" aria-label={t.connecting} />
            </div>
          )}
          {status === "error" && (
            <p role="alert" className="m-auto px-6 text-center text-sm text-red-300">
              {t.loadFailed}
            </p>
          )}
          {status === "ready" && messages.length === 0 && (
            <div className="m-auto flex max-w-xs flex-col items-center px-6 text-center">
              <MessagesSquare className="mb-3 h-10 w-10 text-white/25" aria-hidden="true" />
              <p className="font-semibold text-white/80">{t.emptyTitle}</p>
              <p className="mt-1 text-sm text-muted">{t.emptyText}</p>
            </div>
          )}
          {items.map((item) =>
            item.type === "day" ? (
              <div key={item.key} className="sticky top-2 z-10 my-3 flex justify-center">
                <span className="rounded-full bg-[#3a3a3c]/95 px-3 py-1 text-xs font-medium text-white/85 shadow-md shadow-black/40 ring-1 ring-black/30 backdrop-blur">
                  {item.label}
                </span>
              </div>
            ) : (
              <MessageBubble
                key={item.key}
                msg={item.msg}
                first={item.first}
                last={item.last}
                pending={pendingIds.has(item.msg.id)}
                targetLang={targetLang}
                roomHash={roomHash}
                time={timeFmt.format(item.msg.timestamp)}
                t={t}
              />
            ),
          )}
        </div>
      </div>

      {showJump && (
        <button
          type="button"
          onClick={() => scrollToBottom(true)}
          aria-label={t.scrollDown}
          className="absolute bottom-3 right-3 flex h-10 w-10 items-center justify-center rounded-full bg-bar text-white shadow-lg ring-1 ring-white/10 transition active:scale-95"
        >
          <ChevronDown className="h-5 w-5" />
          {unseen > 0 && (
            <span className="absolute -top-1.5 -right-1 min-w-5 rounded-full bg-mine px-1.5 text-center text-[11px] font-semibold leading-5">
              {unseen > 99 ? "99+" : unseen}
            </span>
          )}
        </button>
      )}
    </div>
  );
}
