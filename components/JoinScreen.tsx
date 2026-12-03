"use client";

import { useState, type FormEvent } from "react";
import { ArrowLeft, Eye, EyeOff, Lock, LogIn } from "lucide-react";
import AppLogo from "./AppLogo";
import LanguageSelect from "./LanguageSelect";
import InstallHint from "./InstallHint";
import { computeRoomHash } from "@/lib/crypto";
import { saveRoomKey } from "@/lib/keyStore";
import { deriveRoomKey } from "@/lib/photoCrypto";
import { isFirebaseConfigured } from "@/lib/firebase";
import { STRINGS, uiLangFor } from "@/lib/i18n";
import {
  detectBrowserLang,
  MAX_NAME_LENGTH,
  MAX_PIN_LENGTH,
  MAX_ROOM_NAME_LENGTH,
  MIN_PIN_LENGTH,
  type LangCode,
} from "@/lib/languages";
import { prefsStore, type ChatSession } from "@/lib/session";
import { unlockAudio } from "@/lib/sound";

interface Props {
  inviteRoom: string | null;
  currentRoom: string | null;
  onBackToCurrent: () => void;
  onJoined: (session: ChatSession) => void;
}

export default function JoinScreen({ inviteRoom, currentRoom, onBackToCurrent, onJoined }: Props) {
  // This component only mounts on the client (after hydration) → localStorage is safe here.
  const [initial] = useState(() => prefsStore.get());
  const [name, setName] = useState(initial.name);
  const [roomName, setRoomName] = useState(inviteRoom ?? "");
  const [pin, setPin] = useState("");
  const [showPin, setShowPin] = useState(false);
  const [lang, setLang] = useState<LangCode>(() => initial.lang ?? detectBrowserLang());
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const t = STRINGS[uiLangFor(lang)];

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    unlockAudio();
    const cleanName = name.trim().replace(/\s+/g, " ");
    const cleanRoom = roomName.trim().replace(/\s+/g, " ");
    if (!cleanName) return setError(t.errName);
    if (!cleanRoom) return setError(t.errRoom);
    if (pin.length < MIN_PIN_LENGTH) return setError(t.errPin);
    setError(null);
    setBusy(true);
    try {
      const roomHash = await computeRoomHash(cleanRoom, pin);
      // Media key (end-to-end): derived on this device from room name + PIN; the PIN isn't stored.
      try {
        await saveRoomKey(roomHash, await deriveRoomKey(cleanRoom, pin));
      } catch {
        /* can be unlocked later from the chat */
      }
      prefsStore.set({ name: cleanName, lang });
      onJoined({ name: cleanName, roomName: cleanRoom, roomHash, lang });
    } catch {
      setError(t.errCrypto);
      setBusy(false);
    }
  }

  const fieldClass =
    "h-12 w-full rounded-xl bg-field px-4 text-base text-white placeholder:text-white/35 outline-none ring-mine/60 focus:ring-2";

  return (
    <div className="app-shell">
      <main className="flex flex-1 flex-col items-center overflow-y-auto overscroll-contain pl-[max(1.25rem,env(safe-area-inset-left))] pr-[max(1.25rem,env(safe-area-inset-right))] pb-[max(1.5rem,env(safe-area-inset-bottom))] pt-[max(2rem,env(safe-area-inset-top))]">
        <div className="my-auto w-full max-w-sm py-4">
          {currentRoom && (
            <button
              type="button"
              onClick={onBackToCurrent}
              className="mb-4 inline-flex items-center gap-1.5 text-sm text-mine"
            >
              <ArrowLeft className="h-4 w-4" aria-hidden="true" /> {currentRoom}
            </button>
          )}
          <div className="mb-7 flex flex-col items-center text-center">
            <AppLogo className="mb-4 h-20 w-20 drop-shadow-[0_8px_24px_rgba(227,10,23,0.35)]" />
            <h1 className="text-2xl font-semibold tracking-tight">AşkımChat</h1>
            <p className="mt-1.5 text-[15px] text-muted">{t.appTagline}</p>
          </div>

          {!isFirebaseConfigured && (
            <p role="alert" className="mb-4 rounded-xl bg-red-500/15 px-4 py-3 text-sm text-red-300">
              {t.notConfigured}
            </p>
          )}
          {inviteRoom && (
            <p className="mb-4 rounded-xl bg-mine/15 px-4 py-3 text-sm text-[#9fcbff]">{t.invitePrefilled}</p>
          )}

          <form onSubmit={handleSubmit} noValidate className="space-y-4" aria-label="join">
            <div>
              <label htmlFor="name" className="mb-1.5 block text-sm font-medium text-white/80">
                {t.yourName}
              </label>
              <input
                id="name"
                name="name"
                className={fieldClass}
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder={t.yourNamePh}
                maxLength={MAX_NAME_LENGTH}
                autoComplete="nickname"
                autoCapitalize="words"
                enterKeyHint="next"
                required
              />
            </div>
            <div>
              <label htmlFor="room" className="mb-1.5 block text-sm font-medium text-white/80">
                {t.roomName}
              </label>
              <input
                id="room"
                name="room"
                className={fieldClass}
                value={roomName}
                onChange={(e) => setRoomName(e.target.value)}
                placeholder={t.roomNamePh}
                maxLength={MAX_ROOM_NAME_LENGTH}
                autoComplete="off"
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                enterKeyHint="next"
                required
              />
            </div>
            <div>
              <label htmlFor="pin" className="mb-1.5 block text-sm font-medium text-white/80">
                {t.roomPin}
              </label>
              <div className="relative">
                <input
                  id="pin"
                  name="pin"
                  className={`${fieldClass} pr-12`}
                  type={showPin ? "text" : "password"}
                  value={pin}
                  onChange={(e) => setPin(e.target.value)}
                  placeholder={t.roomPinPh}
                  maxLength={MAX_PIN_LENGTH}
                  autoComplete="off"
                  autoCapitalize="none"
                  autoCorrect="off"
                  spellCheck={false}
                  enterKeyHint="go"
                  required
                />
                <button
                  type="button"
                  onClick={() => setShowPin((v) => !v)}
                  aria-label={showPin ? t.hidePin : t.showPin}
                  className="absolute right-1 top-1/2 flex h-10 w-10 -translate-y-1/2 items-center justify-center rounded-lg text-muted"
                >
                  {showPin ? <EyeOff className="h-5 w-5" /> : <Eye className="h-5 w-5" />}
                </button>
              </div>
            </div>
            <div>
              <label htmlFor="lang" className="mb-1.5 block text-sm font-medium text-white/80">
                {t.yourLang}
              </label>
              <LanguageSelect id="lang" value={lang} onChange={setLang} label={t.yourLang} />
            </div>

            {error && (
              <p role="alert" className="text-sm text-red-400">
                {error}
              </p>
            )}

            <button
              type="submit"
              disabled={busy || !isFirebaseConfigured}
              className="flex h-12 w-full items-center justify-center gap-2 rounded-xl bg-mine text-base font-semibold text-white transition active:scale-[0.98] disabled:opacity-50"
            >
              <LogIn className="h-5 w-5" aria-hidden="true" />
              {busy ? t.joining : t.join}
            </button>
          </form>

          <p className="mt-5 flex gap-2 text-[13px] leading-snug text-muted">
            <Lock className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>{t.privacyNote}</span>
          </p>

          <InstallHint t={t} className="mt-6" />
        </div>
      </main>
    </div>
  );
}
