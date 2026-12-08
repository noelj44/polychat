"use client";

import { Copy, LogOut, Share2 } from "lucide-react";
import ChatAvatar from "./ChatAvatar";
import { copyText } from "./ChatScreen";
import QrCode from "./QrCode";
import Sheet from "./Sheet";
import type { Profile } from "@/lib/account";
import type { Strings } from "@/lib/i18n";

export function profileLink(username: string): string {
  return `${window.location.origin}/?u=${encodeURIComponent(username)}`;
}

/** Own profile: QR code + link to the @name (for 1:1 chats), sign out. */
export default function AccountSheet({
  t,
  uid,
  profile,
  email,
  onClose,
  onToast,
  onSignOut,
}: {
  t: Strings;
  uid: string;
  profile: Profile;
  email: string | null;
  onClose: () => void;
  onToast: (text: string) => void;
  onSignOut: () => void;
}) {
  const link = profileLink(profile.username);
  const canShare = typeof navigator !== "undefined" && typeof navigator.share === "function";

  async function share() {
    try {
      await navigator.share({ title: `@${profile.username} · PolyChat`, url: link });
    } catch {
      /* dismissed */
    }
  }

  return (
    <Sheet title={t.account} closeLabel={t.close} onClose={onClose} testId="account-sheet">
      <div className="flex items-center gap-3">
        <ChatAvatar title={profile.name} dm seed={uid} size="lg" />
        <div className="min-w-0">
          <p className="truncate text-[17px] font-semibold">{profile.name}</p>
          <p className="truncate text-sm text-muted" data-testid="my-username">
            @{profile.username}
            {email ? ` · ${email}` : ""}
          </p>
        </div>
      </div>

      <div className="mt-5 flex flex-col items-center">
        <QrCode value={link} className="h-52 w-52 rounded-2xl" />
        <p className="mt-3 max-w-xs text-center text-[13.5px] leading-snug text-muted">{t.myCodeText}</p>
      </div>

      <div className="mt-4 flex gap-2">
        <button
          type="button"
          onClick={async () => onToast((await copyText(link)) ? t.linkCopied : t.copyFailed)}
          className="flex h-11 flex-1 items-center justify-center gap-2 rounded-xl bg-white/[0.08] text-[15px] font-medium"
          data-testid="copy-profile-link"
        >
          <Copy className="h-4 w-4" aria-hidden="true" /> {t.copyLink}
        </button>
        {canShare && (
          <button
            type="button"
            onClick={share}
            className="flex h-11 flex-1 items-center justify-center gap-2 rounded-xl bg-mine text-[15px] font-semibold"
          >
            <Share2 className="h-4 w-4" aria-hidden="true" /> {t.share}
          </button>
        )}
      </div>

      <button
        type="button"
        onClick={() => window.confirm(t.signOutConfirm) && onSignOut()}
        className="mt-5 flex h-11 w-full items-center justify-center gap-2 rounded-xl text-[15px] font-medium text-red-400"
        data-testid="sign-out"
      >
        <LogOut className="h-4 w-4" aria-hidden="true" /> {t.signOut}
      </button>
    </Sheet>
  );
}
