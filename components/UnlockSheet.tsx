"use client";

import { useEffect, useState, type FormEvent } from "react";
import { Loader2, Lock } from "lucide-react";
import type { Strings } from "@/lib/i18n";

/**
 * Re-enter the room PIN on a device that has no media key yet (joined before photos existed,
 * or storage was cleared). The key is derived locally; the PIN is not stored.
 */
export default function UnlockSheet({
  t,
  onCancel,
  onUnlock,
}: {
  t: Strings;
  onCancel: () => void;
  /** Resolves false if the PIN doesn't belong to this room. */
  onUnlock: (pin: string) => Promise<boolean>;
}) {
  const [pin, setPin] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && !busy && onCancel();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [busy, onCancel]);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!pin || busy) return;
    setBusy(true);
    setError(null);
    const ok = await onUnlock(pin).catch(() => false);
    if (!ok) {
      setError(t.wrongPin);
      setBusy(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/60 backdrop-blur-sm" role="dialog" aria-modal="true" aria-label={t.unlockTitle}>
      <button type="button" aria-label={t.cancel} className="absolute inset-0 cursor-default" onClick={busy ? undefined : onCancel} tabIndex={-1} />
      <form
        onSubmit={submit}
        className="relative w-full max-w-md space-y-3 rounded-t-3xl bg-bar px-[max(1rem,env(safe-area-inset-left))] pb-[max(1rem,env(safe-area-inset-bottom))] pt-4 shadow-2xl ring-1 ring-white/10"
        data-testid="unlock-sheet"
      >
        <h2 className="flex items-center gap-2 text-[17px] font-semibold">
          <Lock className="h-5 w-5 text-mine" aria-hidden="true" /> {t.unlockTitle}
        </h2>
        <p className="text-[13.5px] leading-snug text-muted">{t.unlockText}</p>
        <input
          type="password"
          value={pin}
          onChange={(e) => setPin(e.target.value)}
          placeholder={t.roomPin}
          aria-label={t.roomPin}
          autoComplete="off"
          autoFocus
          className="h-12 w-full rounded-xl bg-field px-4 text-base text-white placeholder:text-white/35 outline-none ring-mine/60 focus:ring-2"
          data-testid="unlock-pin"
        />
        {error && (
          <p role="alert" className="text-sm text-red-400">
            {error}
          </p>
        )}
        <div className="flex gap-2">
          <button type="button" onClick={onCancel} disabled={busy} className="h-11 flex-1 rounded-xl bg-white/[0.06] text-[15px] font-medium">
            {t.cancel}
          </button>
          <button
            type="submit"
            disabled={!pin || busy}
            data-testid="unlock-submit"
            className="flex h-11 flex-1 items-center justify-center gap-2 rounded-xl bg-mine text-[15px] font-semibold disabled:opacity-50"
          >
            {busy && <Loader2 className="h-4 w-4 animate-spin" />}
            {busy ? t.unlocking : t.unlock}
          </button>
        </div>
      </form>
    </div>
  );
}
