"use client";

import { useState } from "react";
import { BellRing, Loader2, X } from "lucide-react";
import type { Strings } from "@/lib/i18n";

/** Compact banner offering push notifications (permission is only requested on the button tap). */
export default function PushPrompt({
  t,
  onEnable,
  onDismiss,
  className = "",
}: {
  t: Strings;
  onEnable: () => Promise<void>;
  onDismiss: () => void;
  className?: string;
}) {
  const [busy, setBusy] = useState(false);

  return (
    <aside
      aria-label={t.pushTitle}
      data-testid="push-prompt"
      className={`relative flex items-center gap-3 rounded-2xl bg-bar/90 px-3 py-2 text-sm ring-1 ring-white/5 ${className}`}
    >
      <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-mine/20 text-mine">
        <BellRing className="h-4 w-4" aria-hidden="true" />
      </div>
      <p className="min-w-0 flex-1 text-[13px] leading-snug text-muted">
        <span className="font-semibold text-white">{t.pushTitle}: </span>
        {t.pushText}
      </p>
      <button
        type="button"
        data-testid="push-enable"
        disabled={busy}
        onClick={async () => {
          setBusy(true);
          try {
            await onEnable();
          } finally {
            setBusy(false);
          }
        }}
        className="inline-flex shrink-0 items-center gap-1.5 rounded-full bg-mine px-3 py-1.5 text-[13px] font-semibold text-white disabled:opacity-60"
      >
        {busy && <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />}
        {t.pushEnable}
      </button>
      <button
        type="button"
        aria-label={t.close}
        onClick={onDismiss}
        className="-mr-1 flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-muted hover:bg-white/5"
      >
        <X className="h-4 w-4" />
      </button>
    </aside>
  );
}
