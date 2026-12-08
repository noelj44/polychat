"use client";

import { useState, type FormEvent } from "react";
import { ArrowLeft, Eye, EyeOff, Info, Loader2 } from "lucide-react";
import AppLogo from "./AppLogo";
import { authErrorCode, MIN_PASSWORD_LENGTH, resetPassword, signIn, signUp, type AuthErrorCode } from "@/lib/account";
import { isFirebaseConfigured } from "@/lib/firebase";
import type { Strings } from "@/lib/i18n";

type Mode = "signIn" | "signUp" | "reset";

export const fieldClass =
  "h-12 w-full rounded-xl bg-field px-4 text-base text-white placeholder:text-white/35 outline-none ring-mine/60 focus:ring-2";
export const labelClass = "mb-1.5 block text-sm font-medium text-white/80";
export const primaryButtonClass =
  "flex h-12 w-full items-center justify-center gap-2 rounded-xl bg-mine text-base font-semibold text-white transition active:scale-[0.98] disabled:opacity-50";

function errorText(t: Strings, code: AuthErrorCode): string {
  const map: Record<AuthErrorCode, string> = {
    emailInUse: t.errEmailInUse,
    invalidEmail: t.errInvalidEmail,
    wrongCredentials: t.errWrongCredentials,
    weakPassword: t.errWeakPassword,
    tooManyRequests: t.errTooMany,
    network: t.errNetwork,
    disabled: t.errDisabled,
    unknown: t.errUnknown,
  };
  return map[code];
}

/** Email + password sign-in / sign-up / password reset. */
export default function AuthScreen({
  t,
  inviteUsername,
  onBack,
  onSignedIn,
}: {
  t: Strings;
  /** Opened from a profile link (?u=name) → explain why an account is needed. */
  inviteUsername: string | null;
  onBack: () => void;
  onSignedIn: (result: { keysReset: boolean }) => void;
}) {
  const [mode, setMode] = useState<Mode>(inviteUsername ? "signUp" : "signIn");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [resetSent, setResetSent] = useState(false);

  function switchMode(next: Mode) {
    setMode(next);
    setError(null);
    setResetSent(false);
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!/^\S+@\S+\.\S+$/.test(email.trim())) return setError(t.errInvalidEmail);
    if (mode !== "reset" && password.length < (mode === "signUp" ? MIN_PASSWORD_LENGTH : 1)) {
      return setError(t.errWeakPassword);
    }
    setBusy(true);
    setError(null);
    try {
      if (mode === "reset") {
        await resetPassword(email);
        setResetSent(true);
      } else if (mode === "signUp") {
        await signUp(email, password);
        onSignedIn({ keysReset: false });
        return;
      } else {
        onSignedIn(await signIn(email, password));
        return;
      }
    } catch (err) {
      const code = authErrorCode(err);
      // Don't reveal whether an account exists when resetting.
      if (mode === "reset" && (code === "wrongCredentials" || code === "unknown")) setResetSent(true);
      else setError(errorText(t, code));
    }
    setBusy(false);
  }

  const title = mode === "signUp" ? t.signUp : mode === "reset" ? t.forgotPassword : t.signIn;

  return (
    <div className="app-shell" data-testid="auth-screen">
      <main className="flex flex-1 flex-col items-center overflow-y-auto overscroll-contain pl-[max(1.25rem,env(safe-area-inset-left))] pr-[max(1.25rem,env(safe-area-inset-right))] pb-[max(1.5rem,env(safe-area-inset-bottom))] pt-[max(1.25rem,env(safe-area-inset-top))]">
        <div className="w-full max-w-sm">
          <button type="button" onClick={onBack} className="inline-flex items-center gap-1.5 py-2 text-sm text-mine">
            <ArrowLeft className="h-4 w-4" aria-hidden="true" /> {t.back}
          </button>
        </div>
        <div className="my-auto w-full max-w-sm py-4">
          <div className="mb-7 flex flex-col items-center text-center">
            <AppLogo className="mb-4 h-16 w-16" />
            <h1 className="text-2xl font-semibold tracking-tight">{title}</h1>
            {mode !== "reset" && <p className="mt-1.5 text-[15px] text-muted">{t.signInCardText}</p>}
          </div>

          {inviteUsername && mode !== "reset" && (
            <p className="mb-4 rounded-xl bg-mine/15 px-4 py-3 text-sm text-[#9fcbff]" data-testid="invite-sign-in">
              {t.inviteSignIn.replace("{name}", inviteUsername)}
            </p>
          )}

          <form onSubmit={submit} noValidate className="space-y-4" aria-label={title}>
            <div>
              <label htmlFor="email" className={labelClass}>
                {t.email}
              </label>
              <input
                id="email"
                type="email"
                className={fieldClass}
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder={t.emailPh}
                autoComplete={mode === "signUp" ? "email" : "username"}
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                inputMode="email"
                enterKeyHint="next"
                required
              />
            </div>
            {mode !== "reset" && (
              <div>
                <label htmlFor="password" className={labelClass}>
                  {t.password}
                </label>
                <div className="relative">
                  <input
                    id="password"
                    type={showPassword ? "text" : "password"}
                    className={`${fieldClass} pr-12`}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder={mode === "signUp" ? t.passwordPhNew : undefined}
                    autoComplete={mode === "signUp" ? "new-password" : "current-password"}
                    autoCapitalize="none"
                    autoCorrect="off"
                    spellCheck={false}
                    enterKeyHint="go"
                    required
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((v) => !v)}
                    aria-label={showPassword ? t.hidePassword : t.showPassword}
                    className="absolute right-1 top-1/2 flex h-10 w-10 -translate-y-1/2 items-center justify-center rounded-lg text-muted"
                  >
                    {showPassword ? <EyeOff className="h-5 w-5" /> : <Eye className="h-5 w-5" />}
                  </button>
                </div>
              </div>
            )}

            {mode === "reset" && (
              <p className="flex gap-2 text-[13px] leading-snug text-muted">
                <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span>{t.resetNote}</span>
              </p>
            )}
            {resetSent && (
              <p role="status" className="rounded-xl bg-white/[0.06] px-4 py-3 text-sm text-white/85">
                {t.resetSent}
              </p>
            )}
            {error && (
              <p role="alert" className="text-sm text-red-400">
                {error}
              </p>
            )}

            <button type="submit" disabled={busy || !isFirebaseConfigured} className={primaryButtonClass} data-testid="auth-submit">
              {busy && <Loader2 className="h-5 w-5 animate-spin" aria-hidden="true" />}
              {mode === "signUp"
                ? busy
                  ? t.creatingAccount
                  : t.signUp
                : mode === "reset"
                  ? t.sendResetLink
                  : busy
                    ? t.signingIn
                    : t.signIn}
            </button>
          </form>

          <div className="mt-5 flex flex-col items-center gap-3 text-sm">
            {mode === "signIn" && (
              <button type="button" onClick={() => switchMode("reset")} className="text-muted">
                {t.forgotPassword}
              </button>
            )}
            <button
              type="button"
              onClick={() => switchMode(mode === "signUp" ? "signIn" : "signUp")}
              className="font-medium text-mine"
              data-testid="auth-switch"
            >
              {mode === "signUp" ? t.toSignIn : t.toSignUp}
            </button>
          </div>

          <p className="mt-6 flex gap-2 text-[13px] leading-snug text-muted">
            <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>{t.accountNote}</span>
          </p>
        </div>
      </main>
    </div>
  );
}
