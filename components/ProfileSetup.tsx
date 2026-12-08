"use client";

import { useEffect, useState, type FormEvent } from "react";
import { AtSign, Check, Loader2, LogOut } from "lucide-react";
import AppLogo from "./AppLogo";
import { fieldClass, labelClass, primaryButtonClass } from "./AuthScreen";
import LanguageSelect from "./LanguageSelect";
import {
  createProfile,
  hasPendingPassword,
  isValidUsername,
  lookupUsername,
  normalizeUsername,
  signOut,
} from "@/lib/account";
import { STRINGS, uiLangFor } from "@/lib/i18n";
import { MAX_NAME_LENGTH, type LangCode } from "@/lib/languages";

type Availability = "checking" | "free" | "taken" | "invalid" | null;

/** First step after sign-up: claim a unique @name, display name and language. */
export default function ProfileSetup({ defaultName, defaultLang }: { defaultName: string; defaultLang: LangCode }) {
  const [username, setUsername] = useState("");
  const [name, setName] = useState(defaultName);
  const [lang, setLang] = useState<LangCode>(defaultLang);
  // After a reload between sign-up and this step the password is no longer in memory.
  const [needsPassword] = useState(() => !hasPendingPassword());
  const [password, setPassword] = useState("");
  const [availability, setAvailability] = useState<Availability>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const t = STRINGS[uiLangFor(lang)];
  const normalized = normalizeUsername(username);

  // Live availability check (debounced, exact name only).
  useEffect(() => {
    if (!normalized) return;
    let alive = true;
    const timer = setTimeout(() => {
      if (!isValidUsername(normalized)) return setAvailability("invalid");
      setAvailability("checking");
      lookupUsername(normalized).then(
        (uid) => alive && setAvailability(uid ? "taken" : "free"),
        () => alive && setAvailability(null),
      );
    }, 350);
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [normalized]);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!isValidUsername(normalized)) return setError(t.usernameInvalid);
    if (!name.trim()) return setError(t.errName);
    if (needsPassword && !password) return setError(t.errPasswordNeeded);
    setBusy(true);
    setError(null);
    try {
      const result = await createProfile({ username: normalized, name, lang, ...(needsPassword ? { password } : {}) });
      if (!result) return; // profile listener takes over
      setError(
        result === "taken"
          ? t.usernameTaken
          : result === "invalid"
            ? t.usernameInvalid
            : result === "password"
              ? t.errPasswordNeeded
              : t.errUnknown,
      );
      if (result === "taken") setAvailability("taken");
    } catch {
      setError(t.errUnknown);
    }
    setBusy(false);
  }

  const hint =
    !normalized || availability === null
      ? t.usernameHint
      : availability === "checking"
        ? "…"
        : availability === "free"
          ? t.usernameFree
          : availability === "taken"
            ? t.usernameTaken
            : t.usernameInvalid;

  return (
    <div className="app-shell" data-testid="profile-setup">
      <main className="flex flex-1 flex-col items-center overflow-y-auto overscroll-contain pl-[max(1.25rem,env(safe-area-inset-left))] pr-[max(1.25rem,env(safe-area-inset-right))] pb-[max(1.5rem,env(safe-area-inset-bottom))] pt-[max(2rem,env(safe-area-inset-top))]">
        <div className="my-auto w-full max-w-sm py-4">
          <div className="mb-7 flex flex-col items-center text-center">
            <AppLogo className="mb-4 h-16 w-16" />
            <h1 className="text-2xl font-semibold tracking-tight">{t.setupTitle}</h1>
            <p className="mt-1.5 text-[15px] text-muted">{t.setupText}</p>
          </div>

          <form onSubmit={submit} noValidate className="space-y-4" aria-label={t.setupTitle}>
            <div>
              <label htmlFor="username" className={labelClass}>
                {t.usernameLabel}
              </label>
              <div className="relative">
                <AtSign className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-white/40" aria-hidden="true" />
                <input
                  id="username"
                  className={`${fieldClass} pl-9 pr-10`}
                  value={username}
                  onChange={(e) => {
                    // Shown as stored: lowercase, without the "@" the field already displays.
                    const next = normalizeUsername(e.target.value);
                    setUsername(next);
                    if (!next) setAvailability(null);
                  }}
                  placeholder={t.usernamePh}
                  maxLength={21}
                  autoComplete="username"
                  autoCapitalize="none"
                  autoCorrect="off"
                  spellCheck={false}
                  enterKeyHint="next"
                  aria-describedby="username-hint"
                  required
                />
                {availability === "free" && (
                  <Check className="absolute right-3.5 top-1/2 h-5 w-5 -translate-y-1/2 text-[#30d158]" aria-hidden="true" />
                )}
              </div>
              <p
                id="username-hint"
                data-testid="username-hint"
                className={`mt-1.5 text-[13px] ${
                  availability === "taken" || availability === "invalid"
                    ? "text-red-400"
                    : availability === "free"
                      ? "text-[#30d158]"
                      : "text-muted"
                }`}
              >
                {hint}
              </p>
            </div>
            <div>
              <label htmlFor="display-name" className={labelClass}>
                {t.yourName}
              </label>
              <input
                id="display-name"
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
              <label htmlFor="setup-lang" className={labelClass}>
                {t.yourLang}
              </label>
              <LanguageSelect id="setup-lang" value={lang} onChange={setLang} label={t.yourLang} />
            </div>
            {needsPassword && (
              <div>
                <label htmlFor="setup-password" className={labelClass}>
                  {t.confirmPassword}
                </label>
                <input
                  id="setup-password"
                  type="password"
                  className={fieldClass}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  autoComplete="current-password"
                  required
                />
              </div>
            )}

            {error && (
              <p role="alert" className="text-sm text-red-400">
                {error}
              </p>
            )}

            <button type="submit" disabled={busy || availability === "taken"} className={primaryButtonClass} data-testid="setup-submit">
              {busy && <Loader2 className="h-5 w-5 animate-spin" aria-hidden="true" />}
              {busy ? t.saving : t.continue}
            </button>
          </form>

          <button
            type="button"
            onClick={() => void signOut()}
            className="mx-auto mt-5 flex items-center gap-1.5 text-sm text-muted"
          >
            <LogOut className="h-4 w-4" aria-hidden="true" /> {t.signOut}
          </button>
        </div>
      </main>
    </div>
  );
}
