"use client";

import { useState, type FormEvent } from "react";
import { AtSign, ChevronRight, Loader2, QrCode as QrIcon, Users } from "lucide-react";
import Sheet from "./Sheet";
import { isValidUsername, lookupUsername, normalizeUsername } from "@/lib/account";
import type { Strings } from "@/lib/i18n";

/** New chat: 1:1 by exact @name (signed in), join a room, or show the own QR code. */
export default function NewChatSheet({
  t,
  uid,
  onClose,
  onOpenDm,
  onJoinRoom,
  onSignIn,
  onShowCode,
}: {
  t: Strings;
  /** Signed-in account with profile, else null. */
  uid: string | null;
  onClose: () => void;
  onOpenDm: (partnerUid: string) => void;
  onJoinRoom: () => void;
  onSignIn: () => void;
  onShowCode: () => void;
}) {
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(e: FormEvent) {
    e.preventDefault();
    const username = normalizeUsername(name);
    if (!isValidUsername(username)) return setError(t.usernameInvalid);
    setBusy(true);
    setError(null);
    try {
      const partner = await lookupUsername(username);
      if (!partner) setError(t.userNotFound);
      else if (partner === uid) setError(t.thatsYou);
      else return onOpenDm(partner);
    } catch {
      setError(t.errNetwork);
    }
    setBusy(false);
  }

  const rowClass = "flex w-full items-center gap-3 rounded-2xl bg-white/[0.06] px-4 py-3 text-left transition active:scale-[0.99]";

  return (
    <Sheet title={t.newChat} closeLabel={t.close} onClose={onClose} testId="new-chat-sheet">
      {uid ? (
        <form onSubmit={submit} noValidate className="space-y-2" aria-label={t.startDm}>
          <label htmlFor="dm-username" className="block text-sm font-medium text-white/80">
            {t.startDm}
          </label>
          <div className="flex gap-2">
            <div className="relative flex-1">
              <AtSign className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-white/40" aria-hidden="true" />
              <input
                id="dm-username"
                value={name}
                onChange={(e) => setName(normalizeUsername(e.target.value))}
                placeholder={t.usernamePh}
                autoComplete="off"
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                enterKeyHint="go"
                maxLength={21}
                autoFocus
                className="h-12 w-full rounded-xl bg-field pl-9 pr-3 text-base text-white placeholder:text-white/35 outline-none ring-mine/60 focus:ring-2"
                data-testid="dm-username"
              />
            </div>
            <button
              type="submit"
              disabled={busy || !name.trim()}
              className="flex h-12 shrink-0 items-center justify-center gap-1.5 rounded-xl bg-mine px-4 text-[15px] font-semibold disabled:opacity-50"
              data-testid="dm-start"
            >
              {busy && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
              {t.startChat}
            </button>
          </div>
          {error && (
            <p role="alert" className="text-sm text-red-400">
              {error}
            </p>
          )}
        </form>
      ) : (
        <button type="button" onClick={onSignIn} className={rowClass} data-testid="new-chat-sign-in">
          <AtSign className="h-5 w-5 shrink-0 text-mine" aria-hidden="true" />
          <span className="min-w-0 flex-1">
            <span className="block text-[15px] font-semibold">{t.signInCardTitle}</span>
            <span className="block text-[13px] leading-snug text-muted">{t.signInOrUp}</span>
          </span>
          <ChevronRight className="h-4 w-4 shrink-0 text-white/30" aria-hidden="true" />
        </button>
      )}

      <div className="mt-4 space-y-2">
        <button type="button" onClick={onJoinRoom} className={rowClass} data-testid="new-chat-room">
          <Users className="h-5 w-5 shrink-0 text-mine" aria-hidden="true" />
          <span className="min-w-0 flex-1">
            <span className="block text-[15px] font-semibold">{t.joinRoom}</span>
            <span className="block text-[13px] leading-snug text-muted">{t.joinRoomText}</span>
          </span>
          <ChevronRight className="h-4 w-4 shrink-0 text-white/30" aria-hidden="true" />
        </button>
        {uid && (
          <button type="button" onClick={onShowCode} className={rowClass} data-testid="new-chat-code">
            <QrIcon className="h-5 w-5 shrink-0 text-mine" aria-hidden="true" />
            <span className="min-w-0 flex-1 text-[15px] font-semibold">{t.myCode}</span>
            <ChevronRight className="h-4 w-4 shrink-0 text-white/30" aria-hidden="true" />
          </button>
        )}
      </div>
    </Sheet>
  );
}
