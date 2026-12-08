"use client";

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { ChevronDown, ChevronUp, Loader2, MessagesSquare } from "lucide-react";
import MediaBubble from "./MediaBubble";
import MessageBubble from "./MessageBubble";
import type { ChatMessage, RoomStatus } from "@/lib/useChat";
import type { LangCode } from "@/lib/languages";
import { UI_LOCALE, type Strings, type UiLang } from "@/lib/i18n";
import { isDmKey } from "@/lib/chatKey";

const GROUP_GAP_MS = 5 * 60 * 1000;
/** Consecutive messages of the same author are grouped (1:1: same account on any device). */
const author = (m: ChatMessage) => m.uid ?? m.senderId;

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
  hasMore: boolean;
  loadingOlder: boolean;
  onLoadOlder: () => void;
  targetLang: LangCode;
  chatKey: string;
  uiLang: UiLang;
  t: Strings;
  onReply?: (msg: ChatMessage) => void;
}

export default function MessageList({
  messages,
  status,
  pendingIds,
  hasMore,
  loadingOlder,
  onLoadOlder,
  targetLang,
  chatKey,
  uiLang,
  t,
  onReply,
}: Props) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const atBottomRef = useRef(true);
  const autoScrollUntilRef = useRef(0);
  const lastScrollTopRef = useRef(0);
  const lastIdRef = useRef<string | null>(null);
  // Scroll anchor while older messages are prepended: first rendered message + its screen position.
  const anchorRef = useRef<{ id: string; top: number } | null>(null);
  const [showJump, setShowJump] = useState(false);
  const [seenId, setSeenId] = useState("");

  const locale = UI_LOCALE[uiLang];
  const timeFmt = useMemo(() => new Intl.DateTimeFormat(locale, { hour: "2-digit", minute: "2-digit" }), [locale]);

  const dayKeys = useSyncExternalStore(subscribeMinute, getDayKeys, () => "|");

  // Loaded messages by id → quotes can show the original's translation.
  const byId = useMemo(() => new Map(messages.map((m) => [m.id, m])), [messages]);

  /** Tap on a quote: scroll to the original (if loaded) and highlight it briefly. */
  const jumpTo = useCallback((id: string) => {
    const el = scrollRef.current;
    const node = el?.querySelector<HTMLElement>(`[data-id="${CSS.escape(id)}"]`);
    if (!el || !node) return;
    atBottomRef.current = false;
    node.scrollIntoView({ block: "center", behavior: "smooth" });
    node.classList.remove("reply-flash");
    void node.offsetWidth; // restart the animation
    node.classList.add("reply-flash");
    setTimeout(() => node.classList.remove("reply-flash"), 1600);
  }, []);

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
        author(prev) === author(m) &&
        dayKey(prev.timestamp) === dk &&
        m.timestamp - prev.timestamp < GROUP_GAP_MS;
      const sameAsNext =
        next &&
        author(next) === author(m) &&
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
    const distance = el.scrollHeight - el.scrollTop - el.clientHeight;
    // Far away (deep in the history): jump instead of a long smooth scroll.
    if (smooth && distance < el.clientHeight * 3) {
      autoScrollUntilRef.current = Date.now() + 700;
      el.scrollTo({ top: el.scrollHeight, behavior: "smooth" });
    } else {
      el.scrollTop = el.scrollHeight;
    }
  }

  // Older messages prepended: keep the previously first message exactly where it was on screen.
  useLayoutEffect(() => {
    const el = scrollRef.current;
    const anchor = anchorRef.current;
    if (!el || !anchor) return;
    const node = el.querySelector<HTMLElement>(`[data-id="${anchor.id}"]`);
    if (node) {
      const top = node.getBoundingClientRect().top;
      el.scrollTop += top - anchor.top;
      anchor.top = node.getBoundingClientRect().top;
    }
    if (!node || messages[0]?.id !== anchor.id || !loadingOlder) anchorRef.current = null;
  }, [messages, loadingOlder]);

  // New messages at the bottom: jump on first load, smooth-scroll if the user is at the bottom or sent it.
  useLayoutEffect(() => {
    const prevLast = lastIdRef.current;
    const last = messages[messages.length - 1];
    lastIdRef.current = last?.id ?? null;
    if (!last) return;
    if (prevLast === null) {
      scrollToBottom(false);
      return;
    }
    if (last.id !== prevLast && (atBottomRef.current || last.mine)) scrollToBottom(true);
  }, [messages]);

  function requestOlder() {
    const el = scrollRef.current;
    if (!el || !hasMore || loadingOlder || anchorRef.current) return;
    const first = messages[0];
    const node = first && el.querySelector<HTMLElement>(`[data-id="${first.id}"]`);
    if (node) anchorRef.current = { id: first.id, top: node.getBoundingClientRect().top };
    onLoadOlder();
  }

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
    // The smooth auto-scroll only moves down: moving up is the user → end the auto-scroll window,
    // otherwise a resize right after sending (reply bar, translation) would yank the list down.
    if (el.scrollTop < lastScrollTopRef.current - 1) autoScrollUntilRef.current = 0;
    lastScrollTopRef.current = el.scrollTop;
    if (atBottom || Date.now() > autoScrollUntilRef.current) atBottomRef.current = atBottom;
    setShowJump(dist > 240);
    if (atBottom) setSeenId(messages[messages.length - 1]?.id ?? "");
    // Near the top → fetch the previous page (infinite scroll back through the history).
    if (el.scrollTop < 400 && !atBottomRef.current) requestOlder();
  }

  const unseen = showJump ? messages.filter((m) => !m.mine && m.id > seenId).length : 0;

  return (
    <div className="relative min-h-0 flex-1">
      <div
        ref={scrollRef}
        onScroll={onScroll}
        className="h-full overflow-y-auto overflow-x-hidden overscroll-contain [overflow-anchor:none]"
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
              <p className="mt-1 text-sm text-muted">{isDmKey(chatKey) ? t.dmEmptyText : t.emptyText}</p>
            </div>
          )}
          {status === "ready" && hasMore && (
            <div className="flex justify-center py-2">
              <button
                type="button"
                onClick={requestOlder}
                disabled={loadingOlder}
                data-testid="load-older"
                className="inline-flex items-center gap-1.5 rounded-full bg-bar px-3.5 py-1.5 text-xs font-medium text-white/75 ring-1 ring-white/5 disabled:opacity-60"
              >
                {loadingOlder ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                ) : (
                  <ChevronUp className="h-3.5 w-3.5" aria-hidden="true" />
                )}
                {t.loadOlder}
              </button>
            </div>
          )}
          {items.map((item) =>
            item.type === "day" ? (
              <div key={item.key} className="sticky top-2 z-10 my-3 flex justify-center">
                <span className="rounded-full bg-[#3a3a3c]/95 px-3 py-1 text-xs font-medium text-white/85 shadow-md shadow-black/40 ring-1 ring-black/30 backdrop-blur">
                  {item.label}
                </span>
              </div>
            ) : item.msg.media ? (
              <MediaBubble
                key={item.key}
                msg={item.msg}
                quoted={item.msg.replyTo ? byId.get(item.msg.replyTo.id) : undefined}
                onReply={onReply}
                onJumpTo={jumpTo}
                first={item.first}
                last={item.last}
                pending={pendingIds.has(item.msg.id)}
                targetLang={targetLang}
                time={timeFmt.format(item.msg.timestamp)}
                t={t}
              />
            ) : (
              <MessageBubble
                key={item.key}
                msg={item.msg}
                quoted={item.msg.replyTo ? byId.get(item.msg.replyTo.id) : undefined}
                onReply={onReply}
                onJumpTo={jumpTo}
                first={item.first}
                last={item.last}
                pending={pendingIds.has(item.msg.id)}
                targetLang={targetLang}
                chatKey={chatKey}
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
