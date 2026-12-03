"use client";

import { useLayoutEffect, useRef, useState, type FormEvent, type KeyboardEvent, type ReactNode, type RefObject } from "react";
import { ArrowUp, Camera } from "lucide-react";
import { MAX_MESSAGE_LENGTH } from "@/lib/languages";
import type { Strings } from "@/lib/i18n";
import { unlockAudio } from "@/lib/sound";

const MAX_HEIGHT = 148;

function isDesktopInput() {
  return window.matchMedia("(hover: hover) and (pointer: fine)").matches;
}

export default function Composer({
  onSend,
  onOpenCamera,
  t,
  top,
  onEscape,
  inputRef,
}: {
  onSend: (text: string) => void;
  onOpenCamera?: () => void;
  t: Strings;
  /** Shown above the input row (e.g. the "replying to" preview). */
  top?: ReactNode;
  onEscape?: () => void;
  inputRef?: RefObject<HTMLTextAreaElement | null>;
}) {
  const [text, setText] = useState("");
  const ownRef = useRef<HTMLTextAreaElement>(null);
  const taRef = inputRef ?? ownRef;
  const canSend = text.trim().length > 0;

  // Auto-resize the textarea to its content (up to ~6 lines).
  useLayoutEffect(() => {
    const ta = taRef.current;
    if (!ta) return;
    ta.style.height = "auto";
    ta.style.height = `${Math.min(ta.scrollHeight, MAX_HEIGHT)}px`;
    ta.style.overflowY = ta.scrollHeight > MAX_HEIGHT ? "auto" : "hidden";
  }, [text, taRef]);

  function submit() {
    const value = text.trim();
    if (!value) return;
    unlockAudio();
    onSend(value);
    setText("");
  }

  function onKeyDown(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === "Escape" && onEscape) {
      e.preventDefault();
      onEscape();
      return;
    }
    // Desktop: Enter sends, Shift+Enter = newline. Mobile: Enter = newline (send via button).
    // Never send while an IME composition (CJK input) is active.
    if (e.key !== "Enter" || e.shiftKey || e.nativeEvent.isComposing || e.keyCode === 229) return;
    if (!isDesktopInput()) return;
    e.preventDefault();
    submit();
  }

  return (
    <form
      onSubmit={(e: FormEvent) => {
        e.preventDefault();
        submit();
      }}
      className="composer shrink-0 border-t border-white/[0.06] bg-bar pl-[max(0.625rem,env(safe-area-inset-left))] pr-[max(0.625rem,env(safe-area-inset-right))] pt-2"
    >
      {top}
      <div className="flex items-end gap-2">
        {onOpenCamera && (
          <button
            type="button"
            onClick={onOpenCamera}
            aria-label={t.openCamera}
            title={t.openCamera}
            data-testid="camera-button"
            className="mb-px -ml-1 flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-mine transition hover:bg-white/5 active:scale-90"
          >
            <Camera className="h-[23px] w-[23px]" />
          </button>
        )}
        <div className="relative min-w-0 flex-1">
          <textarea
            ref={taRef}
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={onKeyDown}
            onFocus={unlockAudio}
            rows={1}
            maxLength={MAX_MESSAGE_LENGTH}
            placeholder={t.messagePh}
            aria-label={t.messagePh}
            autoComplete="off"
            className="block max-h-[148px] min-h-10 w-full resize-none rounded-[20px] border border-white/10 bg-app px-4 py-[9px] text-base leading-[1.3] text-white placeholder:text-white/35 outline-none focus:border-white/20"
            data-testid="composer-input"
          />
          {text.length > MAX_MESSAGE_LENGTH - 300 && (
            <span className="pointer-events-none absolute -top-5 right-2 text-[11px] tabular-nums text-muted">
              {text.length}/{MAX_MESSAGE_LENGTH}
            </span>
          )}
        </div>
        <button
          type="submit"
          disabled={!canSend}
          aria-label={t.send}
          // Keep focus in the textarea so the mobile keyboard stays open after sending.
          onMouseDown={(e) => e.preventDefault()}
          className="mb-px flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-mine text-white transition active:scale-90 disabled:bg-white/10 disabled:text-white/40"
          data-testid="send-button"
        >
          <ArrowUp className="h-5 w-5" strokeWidth={2.5} />
        </button>
      </div>
    </form>
  );
}
