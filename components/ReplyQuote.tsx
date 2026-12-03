"use client";

import { useEffect, useSyncExternalStore, type ReactNode } from "react";
import type { LangCode } from "@/lib/languages";
import type { Strings } from "@/lib/i18n";
import { colorFor } from "@/lib/nameColor";
import { MEDIA_EMOJI } from "@/lib/mediaLabels";
import { translator, type TranslationState } from "@/lib/translator";
import type { ChatMessage, ReplyRef } from "@/lib/useRoom";

type Quote = Pick<ReplyRef, "id" | "senderId" | "sender" | "text" | "sourceLang" | "mine" | "kind">;

const noTranslation = (): TranslationState | undefined => undefined;

/**
 * Text of a quoted message in the reader's language: the translation of the original if it is
 * known (or loaded and translatable), otherwise the stored start of the original text.
 */
function useQuoteText(quote: Quote, original: ChatMessage | undefined, targetLang: LangCode, roomHash: string, t: Strings) {
  const mediaKind = quote.kind ?? original?.media?.kind;
  const needsTranslation = !mediaKind && quote.sourceLang !== targetLang;
  const state = useSyncExternalStore(
    translator.subscribe,
    () => (needsTranslation ? translator.get(quote.id, targetLang, original?.text) : undefined),
    noTranslation,
  );
  useEffect(() => {
    if (needsTranslation && original && !translator.get(original.id, targetLang, original.text)) {
      translator.request(original, targetLang, roomHash);
    }
  }, [needsTranslation, original, targetLang, roomHash]);
  if (mediaKind) return `${MEDIA_EMOJI[mediaKind]} ${mediaKind === "image" ? t.photo : t.video}`;
  return state?.status === "done" ? state.text : (original?.text ?? quote.text);
}

/** Quoted message inside a reply bubble (tap → jump to the original). */
export function BubbleQuote({
  quote,
  original,
  targetLang,
  roomHash,
  inMine,
  onJump,
  t,
}: {
  quote: Quote;
  original: ChatMessage | undefined;
  targetLang: LangCode;
  roomHash: string;
  inMine: boolean;
  onJump?: (id: string) => void;
  t: Strings;
}) {
  const text = useQuoteText(quote, original, targetLang, roomHash, t);
  const accent = inMine ? "rgba(255,255,255,0.75)" : colorFor(quote.senderId);
  return (
    <button
      type="button"
      onClick={() => onJump?.(quote.id)}
      title={t.jumpToMessage}
      data-testid="reply-quote"
      className={`mb-1.5 block w-full min-w-0 rounded-xl border-l-[3px] py-1 pl-2.5 pr-2 text-left ${
        inMine ? "bg-black/20" : "bg-white/[0.07]"
      }`}
      style={{ borderColor: accent }}
    >
      <span className="block truncate text-[13px] font-semibold leading-5" style={{ color: inMine ? "#fff" : accent }}>
        {quote.mine ? t.you : quote.sender}
      </span>
      <span
        dir="auto"
        className="line-clamp-2 text-[13px] leading-snug text-white/75 [overflow-wrap:anywhere]"
        data-testid="reply-quote-text"
      >
        {text}
      </span>
    </button>
  );
}

/** "Replying to …" preview above the composer. */
export function ReplyBar({
  quote,
  targetLang,
  roomHash,
  onCancel,
  cancelIcon,
  t,
}: {
  quote: ChatMessage;
  targetLang: LangCode;
  roomHash: string;
  onCancel: () => void;
  cancelIcon: ReactNode;
  t: Strings;
}) {
  const text = useQuoteText(quote, quote, targetLang, roomHash, t);
  const accent = quote.mine ? "#0a84ff" : colorFor(quote.senderId);
  return (
    <div className="mb-2 flex items-center gap-2" data-testid="reply-bar">
      <div className="min-w-0 flex-1 rounded-xl border-l-[3px] bg-white/[0.06] py-1 pl-2.5 pr-2" style={{ borderColor: accent }}>
        <p className="truncate text-[13px] font-semibold leading-5" style={{ color: accent }}>
          {t.replyingTo} {quote.mine ? t.you : quote.sender}
        </p>
        <p dir="auto" className="truncate text-[13px] leading-snug text-white/70" data-testid="reply-bar-text">
          {text}
        </p>
      </div>
      <button
        type="button"
        onClick={onCancel}
        // Keep the keyboard open.
        onMouseDown={(e) => e.preventDefault()}
        aria-label={t.cancelReply}
        data-testid="reply-cancel"
        className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-muted hover:bg-white/5 active:scale-90"
      >
        {cancelIcon}
      </button>
    </div>
  );
}
