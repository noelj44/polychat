"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Bell, BellOff, Link2, LogOut, WifiOff, X } from "lucide-react";
import CameraScreen from "./CameraScreen";
import Composer from "./Composer";
import InstallHint from "./InstallHint";
import LanguageSelect from "./LanguageSelect";
import MediaViewer from "./MediaViewer";
import MessageList from "./MessageList";
import PushPrompt from "./PushPrompt";
import { ReplyBar } from "./ReplyQuote";
import UnlockSheet from "./UnlockSheet";
import { computeRoomHash } from "@/lib/crypto";
import { STRINGS, UI_LOCALE, uiLangFor } from "@/lib/i18n";
import { getLanguage, type LangCode } from "@/lib/languages";
import { useLocalStore } from "@/lib/localStore";
import { MediaContext, type MediaCtx } from "@/lib/mediaContext";
import { deriveRoomKey } from "@/lib/photoCrypto";
import { removePush } from "@/lib/push";
import { mutedStore, prefsStore, pushPromptStore, sessionStore, type ChatSession } from "@/lib/session";
import { unlockAudio } from "@/lib/sound";
import { usePush } from "@/lib/usePush";
import { useRoom, type ChatMessage, type OutgoingMedia } from "@/lib/useRoom";
import { useRoomKey } from "@/lib/useRoomKey";

async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    // Fallback for older iOS / insecure contexts.
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.setAttribute("readonly", "");
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.select();
    let ok = false;
    try {
      ok = document.execCommand("copy");
    } catch {
      ok = false;
    }
    ta.remove();
    return ok;
  }
}

function IconButton({
  label,
  onClick,
  children,
  testId,
}: {
  label: string;
  onClick: () => void;
  children: React.ReactNode;
  testId?: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={label}
      title={label}
      data-testid={testId}
      className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-mine transition hover:bg-white/5 active:scale-90"
    >
      {children}
    </button>
  );
}

export default function ChatScreen({ session }: { session: ChatSession }) {
  const { messages, status, connected, pendingIds, send, sendMedia, openedIds, hasMore, loadingOlder, loadOlder } = useRoom(
    session.roomHash,
  );
  const { key: roomKey, setKey } = useRoomKey(session.roomHash);
  const muted = useLocalStore(mutedStore) ?? false;
  const uiLang = uiLangFor(session.lang);
  const t = STRINGS[uiLang];
  const lang = getLanguage(session.lang);
  const [toast, setToast] = useState<{ id: number; text: string } | null>(null);
  const push = usePush(session.roomHash, session.lang, muted);
  const pushPromptDismissed = useLocalStore(pushPromptStore);
  const showPushPrompt = push.status === "default" && pushPromptDismissed === false;
  const [replyingTo, setReplyingTo] = useState<ChatMessage | null>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const [cameraOpen, setCameraOpen] = useState(false);
  // PIN sheet; `then` = what to do once unlocked (e.g. open the camera).
  const [unlock, setUnlock] = useState<{ then?: () => void } | null>(null);
  const [viewer, setViewer] = useState<{ msg: ChatMessage; blob: Blob } | null>(null);
  const timeFmt = useMemo(() => new Intl.DateTimeFormat(UI_LOCALE[uiLang], { hour: "2-digit", minute: "2-digit" }), [uiLang]);

  const mediaCtx = useMemo<MediaCtx>(
    () => ({
      roomHash: session.roomHash,
      roomKey,
      openedIds,
      openViewer: (msg, blob) => setViewer({ msg, blob }),
      requestUnlock: () => setUnlock({}),
    }),
    [session.roomHash, roomKey, openedIds],
  );

  function openCamera() {
    if (roomKey === undefined) return; // key still loading (a few ms)
    if (roomKey === null) setUnlock({ then: () => setCameraOpen(true) });
    else setCameraOpen(true);
  }

  async function handleUnlock(pin: string): Promise<boolean> {
    if ((await computeRoomHash(session.roomName, pin)) !== session.roomHash) return false;
    await setKey(await deriveRoomKey(session.roomName, pin));
    const then = unlock?.then;
    setUnlock(null);
    then?.();
    return true;
  }

  async function handleSendMedia(media: OutgoingMedia, viewOnce: boolean, onProgress: (f: number) => void) {
    if (!roomKey) throw new Error("no key");
    await sendMedia(session.name, session.lang, media, viewOnce, roomKey, replyingTo, onProgress);
    setReplyingTo(null);
    setCameraOpen(false);
  }

  // Swipe/tap on a message → quote it above the input and open the keyboard
  // (focus inside the gesture handler, otherwise iOS keeps the keyboard closed).
  const handleReply = useCallback((msg: ChatMessage) => {
    setReplyingTo(msg);
    inputRef.current?.focus();
  }, []);

  const showToast = useCallback((text: string) => setToast({ id: Date.now(), text }), []);

  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(null), 2600);
    return () => clearTimeout(timer);
  }, [toast]);

  function changeLang(next: LangCode) {
    sessionStore.set({ ...session, lang: next });
    prefsStore.set({ ...prefsStore.get(), lang: next });
  }

  async function copyInvite() {
    const url = `${window.location.origin}/?room=${encodeURIComponent(session.roomName)}`;
    showToast((await copyText(url)) ? t.inviteCopied : t.copyFailed);
  }

  function leave() {
    if (!window.confirm(t.leaveConfirm)) return;
    void removePush(session.roomHash);
    sessionStore.set(null);
  }

  async function handleEnablePush() {
    const result = await push.enable();
    if (result === "ok") showToast(t.pushEnabled);
    else if (result === "denied") showToast(t.pushBlocked);
    else if (result === "failed") showToast(t.pushFailed);
  }

  function handleSend(text: string) {
    send(session.name, text, session.lang, replyingTo).catch(() => showToast(t.sendFailed));
    setReplyingTo(null);
  }

  return (
    <div className="app-shell" data-testid="chat-screen">
      <header className="safe-top safe-x z-20 shrink-0 border-b border-white/[0.06] bg-bar">
        <div className="flex h-14 items-center gap-1.5 pl-3 pr-1.5">
          <div
            aria-hidden="true"
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-[#3a9bff] to-[#5e5ce6] text-[15px] font-semibold uppercase"
          >
            {session.roomName.trim().charAt(0) || "#"}
          </div>
          <div className="ml-1 min-w-0 flex-1">
            <h1 className="truncate text-[16px] font-semibold leading-tight" data-testid="room-title">
              {session.roomName}
            </h1>
            <p className="truncate text-xs leading-tight text-muted">
              {connected ? (
                <>
                  {lang.flag} {lang.label} · {session.name}
                </>
              ) : (
                t.connecting
              )}
            </p>
          </div>
          <LanguageSelect variant="compact" value={session.lang} onChange={changeLang} label={t.changeLang} />
          <IconButton label={t.copyInvite} onClick={copyInvite} testId="copy-invite">
            <Link2 className="h-5 w-5" />
          </IconButton>
          <IconButton
            label={muted ? t.muteOff : t.muteOn}
            testId="mute-toggle"
            onClick={() => {
              unlockAudio();
              mutedStore.set(!muted);
              showToast(muted ? t.unmutedToast : t.mutedToast);
            }}
          >
            {muted ? <BellOff className="h-5 w-5" /> : <Bell className="h-5 w-5" />}
          </IconButton>
          <IconButton label={t.leave} onClick={leave} testId="leave">
            <LogOut className="h-5 w-5" />
          </IconButton>
        </div>
        {!connected && (
          <p className="flex items-center gap-2 bg-amber-500/15 px-4 py-1.5 text-xs text-amber-200">
            <WifiOff className="h-3.5 w-3.5 shrink-0" aria-hidden="true" /> {t.offline}
          </p>
        )}
      </header>

      {showPushPrompt ? (
        <PushPrompt
          t={t}
          onEnable={handleEnablePush}
          onDismiss={() => pushPromptStore.set(true)}
          className="ml-[max(0.5rem,env(safe-area-inset-left))] mr-[max(0.5rem,env(safe-area-inset-right))] mt-2 shrink-0"
        />
      ) : (
        <InstallHint
          t={t}
          compact
          className="ml-[max(0.5rem,env(safe-area-inset-left))] mr-[max(0.5rem,env(safe-area-inset-right))] mt-2 shrink-0"
        />
      )}

      <MediaContext value={mediaCtx}>
      <MessageList
        messages={messages}
        status={status}
        pendingIds={pendingIds}
        hasMore={hasMore}
        loadingOlder={loadingOlder}
        onLoadOlder={loadOlder}
        targetLang={session.lang}
        roomHash={session.roomHash}
        uiLang={uiLang}
        t={t}
        onReply={handleReply}
      />
      </MediaContext>

      <Composer
        onSend={handleSend}
        onOpenCamera={openCamera}
        t={t}
        inputRef={inputRef}
        onEscape={replyingTo ? () => setReplyingTo(null) : undefined}
        top={
          replyingTo && (
            <ReplyBar
              quote={replyingTo}
              targetLang={session.lang}
              roomHash={session.roomHash}
              onCancel={() => setReplyingTo(null)}
              cancelIcon={<X className="h-4 w-4" />}
              t={t}
            />
          )
        }
      />

      {cameraOpen && roomKey && <CameraScreen t={t} onClose={() => setCameraOpen(false)} onSend={handleSendMedia} />}
      {viewer && (
        <MediaViewer msg={viewer.msg} blob={viewer.blob} time={timeFmt.format(viewer.msg.timestamp)} t={t} onClose={() => setViewer(null)} />
      )}
      {unlock && <UnlockSheet t={t} onCancel={() => setUnlock(null)} onUnlock={handleUnlock} />}

      {toast && (
        <div
          key={toast.id}
          role="status"
          className="toast-in pointer-events-none toast-pos absolute inset-x-0 z-30 flex justify-center px-4"
          data-testid="toast"
        >
          <span className="rounded-full bg-white px-4 py-2 text-sm font-medium text-black shadow-xl">{toast.text}</span>
        </div>
      )}
    </div>
  );
}
