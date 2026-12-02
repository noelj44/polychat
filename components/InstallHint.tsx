"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import { Download, Share, X } from "lucide-react";
import { useLocalStore } from "@/lib/localStore";
import { installHintStore } from "@/lib/session";
import type { Strings } from "@/lib/i18n";

type Platform = "ios" | "android" | "other" | "standalone";

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
}

function detectPlatform(): Platform {
  const nav = window.navigator as Navigator & { standalone?: boolean };
  if (window.matchMedia("(display-mode: standalone)").matches || nav.standalone) return "standalone";
  const ua = nav.userAgent;
  const iOS = /iPad|iPhone|iPod/.test(ua) || (ua.includes("Macintosh") && nav.maxTouchPoints > 1);
  if (iOS) return "ios";
  if (/Android/i.test(ua)) return "android";
  return "other";
}

const noopSubscribe = () => () => {};

/** Dismissible "install as app" hint (iOS: Share → Add to Home Screen). */
export default function InstallHint({
  t,
  className = "",
  compact = false,
}: {
  t: Strings;
  className?: string;
  compact?: boolean;
}) {
  const platform = useSyncExternalStore<Platform | null>(noopSubscribe, detectPlatform, () => null);
  const dismissed = useLocalStore(installHintStore);
  const [deferred, setDeferred] = useState<BeforeInstallPromptEvent | null>(null);

  useEffect(() => {
    const onPrompt = (e: Event) => {
      e.preventDefault();
      setDeferred(e as BeforeInstallPromptEvent);
    };
    const onInstalled = () => installHintStore.set(true);
    window.addEventListener("beforeinstallprompt", onPrompt);
    window.addEventListener("appinstalled", onInstalled);
    return () => {
      window.removeEventListener("beforeinstallprompt", onPrompt);
      window.removeEventListener("appinstalled", onInstalled);
    };
  }, []);

  if (!platform || platform === "standalone" || dismissed !== false) return null;
  if (platform === "other" && !deferred) return null; // desktop without install support: stay quiet

  const text = platform === "ios" ? t.installIos : t.installAndroid;

  return (
    <aside
      aria-label={t.installTitle}
      className={`relative flex gap-3 rounded-2xl bg-bar/90 ${
        compact ? "items-center px-3 py-2" : "items-start p-4"
      } text-sm ring-1 ring-white/5 ${className}`}
    >
      <div
        className={`flex shrink-0 items-center justify-center rounded-full bg-mine/20 text-mine ${
          compact ? "h-7 w-7" : "mt-0.5 h-8 w-8"
        }`}
      >
        {platform === "ios" ? <Share className="h-4 w-4" /> : <Download className="h-4 w-4" />}
      </div>
      <div className="min-w-0 flex-1 pr-6">
        {compact ? (
          <p className="text-[13px] leading-snug text-muted">
            <span className="font-semibold text-white">{t.installTitle}: </span>
            {text}
          </p>
        ) : (
          <>
            <p className="font-semibold text-white">{t.installTitle}</p>
            <p className="mt-0.5 leading-snug text-muted">{text}</p>
          </>
        )}
        {deferred && (
          <button
            type="button"
            className="mt-2 rounded-full bg-mine px-3.5 py-1.5 text-sm font-semibold text-white"
            onClick={async () => {
              await deferred.prompt();
              const choice = await deferred.userChoice;
              if (choice.outcome === "accepted") installHintStore.set(true);
              setDeferred(null);
            }}
          >
            {t.installButton}
          </button>
        )}
      </div>
      <button
        type="button"
        aria-label={t.close}
        onClick={() => installHintStore.set(true)}
        className="absolute right-1.5 top-1.5 flex h-8 w-8 items-center justify-center rounded-full text-muted hover:bg-white/5"
      >
        <X className="h-4 w-4" />
      </button>
    </aside>
  );
}
