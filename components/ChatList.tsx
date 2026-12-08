"use client";

import { useEffect, useMemo, useSyncExternalStore } from "react";
import { AtSign, Loader2, MessageSquarePlus, UserRound, Users } from "lucide-react";
import AppLogo from "./AppLogo";
import ChatAvatar from "./ChatAvatar";
import InstallHint from "./InstallHint";
import type { Profile } from "@/lib/account";
import { UI_LOCALE, type Strings, type UiLang } from "@/lib/i18n";
import type { LangCode } from "@/lib/languages";
import { MEDIA_EMOJI } from "@/lib/mediaLabels";
import { translator, type TranslationState } from "@/lib/translator";
import type { ChatListItem } from "@/lib/useChatList";

// Relative day labels ("today", "yesterday") re-evaluated every minute.
function subscribeMinute(cb: () => void) {
  const id = setInterval(cb, 60_000);
  return () => clearInterval(id);
}
const getMinute = () => Math.floor(Date.now() / 60_000);

function startOfDay(ts: number) {
  const d = new Date(ts);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

interface Props {
  t: Strings;
  uiLang: UiLang;
  items: ChatListItem[];
  loading: boolean;
  /** Signed-in account with profile (else null). */
  me: { uid: string; profile: Profile } | null;
  accountLoading: boolean;
  /** Target language per chat (rooms: the room's, 1:1: the account's). */
  langFor: (item: ChatListItem) => LangCode;
  notice?: string | null;
  onDismissNotice?: () => void;
  onOpen: (key: string) => void;
  onNewChat: () => void;
  onJoinRoom: () => void;
  onSignIn: () => void;
  onAccount: () => void;
}

export default function ChatList({
  t,
  uiLang,
  items,
  loading,
  me,
  accountLoading,
  langFor,
  notice,
  onDismissNotice,
  onOpen,
  onNewChat,
  onJoinRoom,
  onSignIn,
  onAccount,
}: Props) {
  const minute = useSyncExternalStore(subscribeMinute, getMinute, () => 0);
  const formatTime = useMemo(() => {
    const locale = UI_LOCALE[uiLang];
    const time = new Intl.DateTimeFormat(locale, { hour: "2-digit", minute: "2-digit" });
    const weekday = new Intl.DateTimeFormat(locale, { weekday: "short" });
    const date = new Intl.DateTimeFormat(locale, { day: "2-digit", month: "2-digit", year: "2-digit" });
    const today = startOfDay(minute * 60_000);
    return (ts: number) => {
      const daysAgo = Math.round((today - startOfDay(ts)) / 86_400_000); // rounding absorbs DST shifts
      if (daysAgo <= 0) return time.format(ts);
      if (daysAgo === 1) return t.yesterday;
      if (daysAgo < 7) return weekday.format(ts);
      return date.format(ts);
    };
  }, [uiLang, minute, t.yesterday]);

  const welcome = !me && !accountLoading && items.length === 0;

  return (
    <div className="app-shell" data-testid="chat-list">
      <header className="safe-top safe-x z-20 shrink-0 border-b border-white/[0.06] bg-bar">
        <div className="flex h-14 items-center gap-2 pl-4 pr-1.5">
          <AppLogo className="h-7 w-7" />
          <h1 className="flex-1 text-[20px] font-semibold tracking-tight">{t.chats}</h1>
          <button
            type="button"
            onClick={me ? onAccount : onSignIn}
            aria-label={me ? t.account : t.signIn}
            title={me ? `@${me.profile.username}` : t.signIn}
            className="flex h-9 w-9 items-center justify-center rounded-full text-mine transition hover:bg-white/5 active:scale-90"
            data-testid="account-button"
          >
            {me ? <ChatAvatar title={me.profile.name} dm seed={me.uid} /> : <UserRound className="h-5 w-5" />}
          </button>
          <button
            type="button"
            onClick={onNewChat}
            aria-label={t.newChat}
            title={t.newChat}
            className="flex h-9 w-9 items-center justify-center rounded-full text-mine transition hover:bg-white/5 active:scale-90"
            data-testid="new-chat"
          >
            <MessageSquarePlus className="h-5 w-5" />
          </button>
        </div>
      </header>

      <main className="safe-x flex-1 overflow-y-auto overscroll-contain pb-[max(1rem,env(safe-area-inset-bottom))]">
        {notice && (
          <div role="status" className="mx-3 mt-3 flex items-start gap-3 rounded-2xl bg-amber-500/15 px-4 py-3 text-[13.5px] leading-snug text-amber-100">
            <span className="flex-1">{notice}</span>
            {onDismissNotice && (
              <button type="button" onClick={onDismissNotice} className="shrink-0 font-semibold text-amber-200">
                OK
              </button>
            )}
          </div>
        )}

        <InstallHint t={t} compact className="mx-3 mt-3" />

        {welcome ? (
          <div className="mx-auto flex max-w-sm flex-col items-center px-5 pt-10 text-center" data-testid="welcome">
            <AppLogo className="mb-4 h-20 w-20" />
            <h2 className="text-2xl font-semibold tracking-tight">PolyChat</h2>
            <p className="mt-1.5 text-[15px] text-muted">{t.appTagline}</p>
            <button
              type="button"
              onClick={onSignIn}
              className="mt-8 flex h-12 w-full items-center justify-center gap-2 rounded-xl bg-mine text-base font-semibold"
              data-testid="welcome-sign-in"
            >
              <AtSign className="h-5 w-5" aria-hidden="true" /> {t.signInOrUp}
            </button>
            <p className="mt-2 text-[13px] leading-snug text-muted">{t.signInCardText}</p>
            <button
              type="button"
              onClick={onJoinRoom}
              className="mt-6 flex h-12 w-full items-center justify-center gap-2 rounded-xl bg-white/[0.08] text-base font-semibold"
              data-testid="welcome-join-room"
            >
              <Users className="h-5 w-5" aria-hidden="true" /> {t.joinRoom}
            </button>
            <p className="mt-2 text-[13px] leading-snug text-muted">{t.joinRoomText}</p>
          </div>
        ) : (
          <>
            {!me && !accountLoading && (
              <button
                type="button"
                onClick={onSignIn}
                className="mx-3 mt-3 flex w-[calc(100%-1.5rem)] items-start gap-3 rounded-2xl bg-mine/15 px-4 py-3 text-left"
                data-testid="sign-in-card"
              >
                <AtSign className="mt-0.5 h-5 w-5 shrink-0 text-mine" aria-hidden="true" />
                <span>
                  <span className="block text-[15px] font-semibold text-white">{t.signInCardTitle}</span>
                  <span className="block text-[13px] leading-snug text-[#9fcbff]">{t.signInCardText}</span>
                </span>
              </button>
            )}

            <ul className="mt-1" aria-label={t.chats}>
              {items.map((item) => {
                const title = item.title || (item.partner === null ? t.contactUnavailable : "…");
                return (
                  <li key={item.key}>
                    <button
                      type="button"
                      onClick={() => onOpen(item.key)}
                      className="flex w-full items-center gap-3 px-4 py-2.5 text-left transition active:bg-white/[0.04]"
                      data-testid="chat-row"
                      data-kind={item.kind}
                      data-unread={item.unread ? "1" : "0"}
                    >
                      <ChatAvatar title={title} dm={item.kind === "dm"} seed={item.partnerUid ?? item.key} size="lg" />
                      <span className="min-w-0 flex-1 border-b border-white/[0.06] pb-2.5 pt-0.5">
                        <span className="flex items-baseline gap-2">
                          <span className="min-w-0 flex-1 truncate text-[16px] font-semibold" data-testid="chat-row-title">
                            {title}
                          </span>
                          {item.last && (
                            <span className={`shrink-0 text-xs ${item.unread ? "font-semibold text-mine" : "text-muted"}`}>
                              {formatTime(item.last.timestamp)}
                            </span>
                          )}
                        </span>
                        <span className="mt-0.5 flex items-center gap-2">
                          <span className="min-w-0 flex-1 truncate text-[14px] text-muted" data-testid="chat-row-preview">
                            {item.kind === "dm" && item.partner ? (
                              <span className="text-white/45">@{item.partner.username} · </span>
                            ) : item.kind === "room" ? (
                              <span className="text-white/45"># </span>
                            ) : null}
                            <PreviewText item={item} target={langFor(item)} t={t} />
                          </span>
                          {item.unread && <span className="h-2.5 w-2.5 shrink-0 rounded-full bg-mine" aria-label="unread" />}
                        </span>
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>

            {items.length === 0 &&
              (loading || accountLoading ? (
                <div className="flex justify-center py-10">
                  <Loader2 className="h-6 w-6 animate-spin text-white/40" aria-hidden="true" />
                </div>
              ) : (
                <div className="mx-auto flex max-w-xs flex-col items-center px-6 pt-14 text-center" data-testid="chats-empty">
                  <MessageSquarePlus className="mb-3 h-10 w-10 text-white/25" aria-hidden="true" />
                  <p className="font-semibold text-white/80">{t.chatsEmptyTitle}</p>
                  <p className="mt-1 text-sm text-muted">{t.chatsEmptyText}</p>
                  <button
                    type="button"
                    onClick={onNewChat}
                    className="mt-5 flex h-11 items-center justify-center gap-2 rounded-xl bg-mine px-5 text-[15px] font-semibold"
                  >
                    <MessageSquarePlus className="h-4 w-4" aria-hidden="true" /> {t.newChat}
                  </button>
                </div>
              ))}
          </>
        )}
      </main>
    </div>
  );
}

const noTranslation = (): TranslationState | undefined => undefined;

/**
 * Newest message of a chat, in the reader's language like the chat itself. Uses the shared
 * translator: the result is cached, so opening the chat afterwards costs no further API call.
 */
function PreviewText({ item, target, t }: { item: ChatListItem; target: LangCode; t: Strings }) {
  const last = item.last;
  const needs = Boolean(last && !last.media && !last.mine && last.sourceLang !== target);
  const state = useSyncExternalStore(
    translator.subscribe,
    () => (needs && last ? translator.get(last.id, target, last.text) : undefined),
    noTranslation,
  );
  const id = last?.id;
  const text = last?.text;
  const sourceLang = last?.sourceLang;
  useEffect(() => {
    if (needs && id && text !== undefined && sourceLang) translator.request({ id, text, sourceLang }, target, item.key);
  }, [needs, id, text, sourceLang, target, item.key]);

  if (!last) return <>{item.kind === "room" ? t.room : ""}</>;
  const body = last.media
    ? `${MEDIA_EMOJI[last.media]} ${last.media === "image" ? t.photo : t.video}`
    : state?.status === "done"
      ? state.text
      : last.text;
  return <>{last.mine ? `${t.you}: ${body}` : body}</>;
}
