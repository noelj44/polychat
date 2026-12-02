"use client";

import { memo, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { AlertCircle, Clock, Languages, RotateCw } from "lucide-react";
import type { ChatMessage } from "@/lib/useRoom";
import type { LangCode } from "@/lib/languages";
import type { Strings } from "@/lib/i18n";
import { translator, type TranslationState } from "@/lib/translator";

const NAME_COLORS = ["#ff9f0a", "#30d158", "#64d2ff", "#bf5af2", "#ff6482", "#ffd60a", "#7d7aff", "#5de0c4"];

function colorFor(id: string): string {
  let h = 0;
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) | 0;
  return NAME_COLORS[Math.abs(h) % NAME_COLORS.length];
}

interface Props {
  msg: ChatMessage;
  first: boolean;
  last: boolean;
  pending: boolean;
  targetLang: LangCode;
  roomHash: string;
  time: string;
  t: Strings;
}

const getServerSnapshot = (): TranslationState | undefined => undefined;

function MessageBubble({ msg, first, last, pending, targetLang, roomHash, time, t }: Props) {
  const { id, text, sourceLang, mine } = msg;
  const needsTranslation = sourceLang !== targetLang;
  const state = useSyncExternalStore(
    translator.subscribe,
    () => (needsTranslation ? translator.get(id, targetLang) : undefined),
    getServerSnapshot,
  );
  const [showOriginal, setShowOriginal] = useState(true);
  const rowRef = useRef<HTMLDivElement>(null);

  // Translate lazily once the bubble is (nearly) visible → protects the free API quota.
  useEffect(() => {
    if (!needsTranslation || translator.get(id, targetLang)) return;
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

  const isPendingTranslation = needsTranslation && (!state || state.status === "pending");
  const isError = needsTranslation && state?.status === "error";
  const translated = state?.status === "done" ? state.text : null;

  const bubbleShape = last ? (mine ? "rounded-br-[6px]" : "rounded-bl-[6px]") : "";
  const langTag = (
    <span className="mr-1.5 inline-block rounded bg-black/25 px-1 py-px align-[1px] text-[10px] font-semibold uppercase tracking-wide">
      {sourceLang}
    </span>
  );

  return (
    <div
      ref={rowRef}
      className={`flex px-3 ${mine ? "justify-end" : "justify-start"} ${first ? "mt-2.5" : "mt-[3px]"}`}
      data-testid="message"
      data-id={msg.id}
      data-mine={mine ? "1" : "0"}
      data-translation={needsTranslation ? (state?.status ?? "pending") : "none"}
    >
      <div
        className={`bubble-in relative max-w-[82%] rounded-[20px] px-3.5 pb-1.5 pt-2 text-white sm:max-w-[70%] ${
          mine ? "bg-mine" : "bg-theirs"
        } ${bubbleShape}`}
      >
        {!mine && first && (
          <p className="mb-0.5 truncate text-[13px] font-semibold" style={{ color: colorFor(msg.senderId) }}>
            {msg.sender}
          </p>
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
    </div>
  );
}

export default memo(MessageBubble);
