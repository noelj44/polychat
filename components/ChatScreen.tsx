"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ArrowLeft, Bell, BellOff, Link2, LogOut, WifiOff, X } from "lucide-react";
import CameraScreen from "./CameraScreen";
import ChatAvatar from "./ChatAvatar";
import Composer from "./Composer";
import InstallHint from "./InstallHint";
import LanguageSelect from "./LanguageSelect";
import MediaViewer from "./MediaViewer";
import MessageList from "./MessageList";
import PushPrompt from "./PushPrompt";
import { ReplyBar } from "./ReplyQuote";
import UnlockSheet from "./UnlockSheet";
import { isDmKey } from "@/lib/chatKey";
import { markRead } from "@/lib/chats";
import { STRINGS, UI_LOCALE, uiLangFor } from "@/lib/i18n";
import { getLanguage, type LangCode } from "@/lib/languages";
import { useLocalStore } from "@/lib/localStore";
import { MediaContext, type MediaCtx } from "@/lib/mediaContext";
import { mutedStore, pushPromptStore } from "@/lib/session";
import { unlockAudio } from "@/lib/sound";
import { usePush } from "@/lib/usePush";
import { useChat, type ChatMessage, type OutgoingMedia } from "@/lib/useChat";
import { useMediaKey } from "@/lib/useMediaKey";

export async function copyText(text: string): Promise<boolean> {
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

export function IconButton({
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

/** What the chat screen shows: a room or a 1:1 chat. */
export interface ChatTarget {
  key: string;
  /** Room name or the partner's display name. */
  title: string;
  /** Own display name in this chat. */
  myName: string;
  lang: LangCode;
  /** Signed-in account (required for 1:1 chats). */
  uid?: string;
  /** Rooms: needed to unlock media with the PIN and for the invite link. */
  roomName?: string;
  /** 1:1 chats: own public key and the partner (null = account not available). */
  ownPub?: string;
  partner?: { uid: string; username: string; pub: string } | null;
}

interface Props {
  chat: ChatTarget;
  onBack: () => void;
  onLangChange: (lang: LangCode) => void;
  /** Rooms only: leave and remove from the chat list. */
  onLeave?: () => void;
}

export default function ChatScreen({ chat, onBack, onLangChange, onLeave }: Props) {
  const dm = isDmKey(chat.key);
  const { messages, status, connected, pendingIds, send, sendMedia, openedIds, hasMore, loadingOlder, loadOlder } = useChat(
    chat.key,
    dm ? chat.uid : undefined,
  );
  const mediaKey = useMediaKey({
    chatKey: chat.key,
    roomName: chat.roomName,
    uid: chat.uid,
    ownPub: chat.ownPub,
    partnerPub: chat.partner === undefined ? undefined : (chat.partner?.pub ?? null),
  });
  const muted = useLocalStore(mutedStore) ?? false;
  const uiLang = uiLangFor(chat.lang);
  const t = STRINGS[uiLang];
  const lang = getLanguage(chat.lang);
  const [toast, setToast] = useState<{ id: number; text: string } | null>(null);
  const push = usePush(chat.key, chat.lang, muted, chat.uid);
  const pushPromptDismissed = useLocalStore(pushPromptStore);
  const showPushPrompt = push.status === "default" && pushPromptDismissed === false;
  const [replyingTo, setReplyingTo] = useState<ChatMessage | null>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const [cameraOpen, setCameraOpen] = useState(false);
  // PIN/password sheet; `then` = what to do once unlocked (e.g. open the camera).
  const [unlock, setUnlock] = useState<{ then?: () => void } | null>(null);
  const [viewer, setViewer] = useState<{ msg: ChatMessage; blob: Blob } | null>(null);
  const timeFmt = useMemo(() => new Intl.DateTimeFormat(UI_LOCALE[uiLang], { hour: "2-digit", minute: "2-digit" }), [uiLang]);
  const key = mediaKey.key;

  const mediaCtx = useMemo<MediaCtx>(
    () => ({
      chatKey: chat.key,
      mediaKey: key,
      openedIds,
      openViewer: (msg, blob) => setViewer({ msg, blob }),
      requestUnlock: () => setUnlock({}),
    }),
    [chat.key, key, openedIds],
  );

  // Seen up to the newest message → no unread marker in the chat list.
  const newest = messages.length ? messages[messages.length - 1].timestamp : 0;
  useEffect(() => {
    if (!newest) return;
    const mark = () => {
      if (!document.hidden) markRead(chat.key, newest);
    };
    mark();
    document.addEventListener("visibilitychange", mark);
    return () => document.removeEventListener("visibilitychange", mark);
  }, [chat.key, newest]);

  const showToast = useCallback((text: string) => setToast({ id: Date.now(), text }), []);

  function openCamera() {
    if (mediaKey.unavailable) return showToast(t.noPartnerKey);
    if (key === undefined) return; // key still loading (a few ms)
    if (key === null) setUnlock({ then: () => setCameraOpen(true) });
    else setCameraOpen(true);
  }

  async function handleUnlock(secret: string): Promise<boolean> {
    if (!(await mediaKey.unlock(secret))) return false;
    const then = unlock?.then;
    setUnlock(null);
    then?.();
    return true;
  }

  async function handleSendMedia(media: OutgoingMedia, viewOnce: boolean, onProgress: (f: number) => void) {
    if (!key) throw new Error("no key");
    await sendMedia(chat.myName, chat.lang, media, viewOnce, key, replyingTo, onProgress);
    setReplyingTo(null);
    setCameraOpen(false);
  }

  // Swipe/tap on a message → quote it above the input and open the keyboard
  // (focus inside the gesture handler, otherwise iOS keeps the keyboard closed).
  const handleReply = useCallback((msg: ChatMessage) => {
    setReplyingTo(msg);
    inputRef.current?.focus();
  }, []);

  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(null), 2600);
    return () => clearTimeout(timer);
  }, [toast]);

  async function copyInvite() {
    if (!chat.roomName) return;
    const url = `${window.location.origin}/?room=${encodeURIComponent(chat.roomName)}`;
    showToast((await copyText(url)) ? t.inviteCopied : t.copyFailed);
  }

  function leave() {
    if (!onLeave || !window.confirm(t.leaveConfirm)) return;
    onLeave();
  }

  async function handleEnablePush() {
    const result = await push.enable();
    if (result === "ok") showToast(t.pushEnabled);
    else if (result === "denied") showToast(t.pushBlocked);
    else if (result === "failed") showToast(t.pushFailed);
  }

  function handleSend(text: string) {
    send(chat.myName, text, chat.lang, replyingTo).catch(() => showToast(t.sendFailed));
    setReplyingTo(null);
  }

  const subtitle = !connected
    ? t.connecting
    : dm
      ? // Own reading language is in the selector next to it; here it would read as the partner's.
        (chat.partner ? `@${chat.partner.username}` : "")
      : `${lang.flag} ${lang.label} · ${chat.myName}`;

  return (
    <div className="app-shell" data-testid="chat-screen">
      <header className="safe-top safe-x z-20 shrink-0 border-b border-white/[0.06] bg-bar">
        <div className="flex h-14 items-center gap-1 pl-1 pr-1.5">
          <IconButton label={t.back} onClick={onBack} testId="back">
            <ArrowLeft className="h-5 w-5" />
          </IconButton>
          <ChatAvatar title={chat.title} dm={dm} seed={dm ? (chat.partner?.uid ?? chat.key) : chat.key} />
          <div className="ml-1.5 min-w-0 flex-1">
            <h1 className="truncate text-[16px] font-semibold leading-tight" data-testid="room-title">
              {chat.title}
            </h1>
            <p className="truncate text-xs leading-tight text-muted" data-testid="chat-subtitle">
              {subtitle}
            </p>
          </div>
          <LanguageSelect variant="compact" value={chat.lang} onChange={onLangChange} label={t.changeLang} />
          {!dm && (
            <IconButton label={t.copyInvite} onClick={copyInvite} testId="copy-invite">
              <Link2 className="h-5 w-5" />
            </IconButton>
          )}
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
          {onLeave && (
            <IconButton label={t.leave} onClick={leave} testId="leave">
              <LogOut className="h-5 w-5" />
            </IconButton>
          )}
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
        targetLang={chat.lang}
        chatKey={chat.key}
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
              targetLang={chat.lang}
              chatKey={chat.key}
              onCancel={() => setReplyingTo(null)}
              cancelIcon={<X className="h-4 w-4" />}
              t={t}
            />
          )
        }
      />

      {cameraOpen && key && <CameraScreen t={t} onClose={() => setCameraOpen(false)} onSend={handleSendMedia} />}
      {viewer && (
        <MediaViewer msg={viewer.msg} blob={viewer.blob} time={timeFmt.format(viewer.msg.timestamp)} t={t} onClose={() => setViewer(null)} />
      )}
      {unlock && <UnlockSheet t={t} kind={mediaKey.unlockKind} onCancel={() => setUnlock(null)} onUnlock={handleUnlock} />}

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
