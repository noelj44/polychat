"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import AccountSheet from "./AccountSheet";
import AppLogo from "./AppLogo";
import AuthScreen from "./AuthScreen";
import ChatList from "./ChatList";
import ChatScreen, { type ChatTarget } from "./ChatScreen";
import JoinScreen from "./JoinScreen";
import NewChatSheet from "./NewChatSheet";
import ProfileSetup from "./ProfileSetup";
import { isValidUsername, lookupUsername, normalizeUsername, setProfileLang, signOut, useAccount, type Profile } from "@/lib/account";
import { chatTag, dmIdFor, dmIdOf, dmKey, isDmKey, peerOf } from "@/lib/chatKey";
import { activeChatStore, addRoom, migrateLegacySession, readStore, removeRoom, roomsStore, updateRoom, type RoomEntry } from "@/lib/chats";
import { normalizeRoomName } from "@/lib/crypto";
import { STRINGS, uiLangFor, type Strings } from "@/lib/i18n";
import { detectBrowserLang, MAX_ROOM_NAME_LENGTH, type LangCode } from "@/lib/languages";
import { useLocalStore } from "@/lib/localStore";
import { removePush } from "@/lib/push";
import { mutedStore, prefsStore } from "@/lib/session";
import { useAccountPush } from "@/lib/usePush";
import { useChatList, type ChatListItem } from "@/lib/useChatList";
import { useProfile } from "@/lib/useProfiles";
import { useVisualViewport } from "@/lib/useVisualViewport";

type Overlay =
  | { type: "join"; room: string | null }
  | { type: "auth"; invite: string | null }
  | { type: "new" }
  | { type: "account" }
  | null;

/** Links into the app: ?room=<name> (room invite), ?u=<name> (profile link), ?open=<tag> (notification). */
interface LinkParams {
  room: string | null;
  user: string | null;
  open: string | null;
}

let linkParams: LinkParams | null = null;

/** Read once per page load (then removed from the address bar). */
function readLinkParams(): LinkParams {
  if (linkParams) return linkParams;
  const q = new URLSearchParams(window.location.search);
  const room = q.get("room")?.trim().slice(0, MAX_ROOM_NAME_LENGTH) || null;
  const user = normalizeUsername(q.get("u") ?? "");
  const open = q.get("open");
  if (room || user || open) window.history.replaceState(window.history.state, "", "/");
  linkParams = {
    room,
    user: isValidUsername(user) ? user : null,
    open: open && /^[A-Za-z0-9]{16}$/.test(open) ? open : null,
  };
  return linkParams;
}

/** Room invite for a room that is already in the list → open it instead of the join form. */
function findJoinedRoom(rooms: RoomEntry[], roomName: string): RoomEntry | undefined {
  const wanted = normalizeRoomName(roomName);
  return rooms.find((r) => normalizeRoomName(r.roomName) === wanted);
}

function Splash() {
  // Server render / hydration: neutral splash, real UI appears right after hydration.
  return (
    <div className="app-shell items-center justify-center" aria-busy="true">
      <AppLogo className="h-16 w-16 opacity-90" />
    </div>
  );
}

function Toast({ toast }: { toast: { id: number; text: string } | null }) {
  if (!toast) return null;
  return (
    <div key={toast.id} role="status" className="toast-in pointer-events-none toast-pos absolute inset-x-0 z-[60] flex justify-center px-4" data-testid="toast">
      <span className="rounded-full bg-white px-4 py-2 text-sm font-medium text-black shadow-xl">{toast.text}</span>
    </div>
  );
}

/** A 1:1 chat: loads the partner's public profile, then shows the regular chat screen. */
function DmChat({
  chatKey,
  me,
  t,
  onBack,
}: {
  chatKey: string;
  me: { uid: string; profile: Profile };
  t: Strings;
  onBack: () => void;
}) {
  const partnerUid = peerOf(dmIdOf(chatKey), me.uid);
  const partner = useProfile(partnerUid);
  const chat: ChatTarget = {
    key: chatKey,
    title: partner?.name ?? (partner === null ? t.contactUnavailable : "…"),
    myName: me.profile.name,
    lang: me.profile.lang,
    uid: me.uid,
    ownPub: me.profile.pub,
    partner: partner ? { uid: partnerUid, username: partner.username, pub: partner.pub } : partner,
  };
  return <ChatScreen chat={chat} onBack={onBack} onLangChange={(lang) => void setProfileLang(lang)} />;
}

export default function ChatApp() {
  useVisualViewport();
  // Client only (lazy initialisers don't run on the server): one-time move of the old
  // single-room session into the chat list, and links the app was opened with.
  const [link] = useState<LinkParams | null>(() => {
    if (typeof window === "undefined") return null;
    migrateLegacySession();
    return readLinkParams();
  });
  const account = useAccount();
  const rooms = useLocalStore(roomsStore);
  const active = useLocalStore(activeChatStore);
  const read = useLocalStore(readStore);
  const prefs = useLocalStore(prefsStore);
  const muted = useLocalStore(mutedStore) ?? false;
  const [overlay, setOverlay] = useState<Overlay>(() => {
    if (!link?.room) return null;
    const joined = findJoinedRoom(roomsStore.get(), link.room);
    if (!joined) return { type: "join", room: link.room };
    activeChatStore.set(joined.roomHash);
    return null;
  });
  // Profile link opened while signed out → sign-in first, then open the chat.
  const [pendingUser, setPendingUser] = useState<string | null>(link?.user ?? null);
  const pendingTagRef = useRef<string | null>(link?.open ?? null);
  const [notice, setNotice] = useState<string | null>(null);
  const [toast, setToast] = useState<{ id: number; text: string } | null>(null);

  const me =
    account.status === "signedIn" && account.profile ? { uid: account.uid, profile: account.profile } : null;
  const accountLoading = account.status === "loading" || (account.status === "signedIn" && account.profile === undefined);
  const lang: LangCode = me?.profile.lang ?? prefs?.lang ?? (typeof navigator === "undefined" ? "en" : detectBrowserLang());
  const t = STRINGS[uiLangFor(lang)];

  const { items, loading } = useChatList(rooms ?? [], me?.uid ?? null, read ?? {});
  useAccountPush(me?.uid ?? null, me?.profile.lang ?? null, muted);

  const showToast = useCallback((text: string) => setToast({ id: Date.now(), text }), []);
  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(null), 2600);
    return () => clearTimeout(timer);
  }, [toast]);

  // Opening a chat adds a history entry, so the system back gesture returns to the list.
  const showChat = useCallback((key: string) => {
    activeChatStore.set(key);
    try {
      window.history.pushState({ polychat: "chat" }, "");
    } catch {
      /* ignore */
    }
  }, []);
  const openChat = useCallback(
    (key: string) => {
      setOverlay(null);
      showChat(key);
    },
    [showChat],
  );
  const closeChat = useCallback(() => {
    if ((window.history.state as { polychat?: string } | null)?.polychat === "chat") window.history.back();
    else activeChatStore.set(null);
  }, []);
  useEffect(() => {
    const onPop = () => {
      if ((window.history.state as { polychat?: string } | null)?.polychat !== "chat") activeChatStore.set(null);
    };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);

  // Notification tapped: open its chat (cold start via ?open=, running app via a worker message).
  const itemsRef = useRef<ChatListItem[]>(items);
  useEffect(() => {
    itemsRef.current = items;
    const tag = pendingTagRef.current;
    const hit = tag ? items.find((i) => chatTag(i.key) === tag) : undefined;
    if (hit) {
      pendingTagRef.current = null;
      if (activeChatStore.get() !== hit.key) showChat(hit.key);
    }
  }, [items, showChat]);
  useEffect(() => {
    const sw = typeof navigator !== "undefined" ? navigator.serviceWorker : undefined;
    if (!sw) return;
    const onMessage = (e: MessageEvent) => {
      const data = e.data as { type?: string; room?: unknown } | null;
      if (data?.type !== "open-chat" || typeof data.room !== "string") return;
      const hit = itemsRef.current.find((i) => chatTag(i.key) === data.room);
      if (hit && activeChatStore.get() !== hit.key) {
        if (activeChatStore.get()) activeChatStore.set(hit.key);
        else showChat(hit.key);
      }
    };
    sw.addEventListener("message", onMessage);
    return () => sw.removeEventListener("message", onMessage);
  }, [showChat]);

  // Profile link (?u=name): once signed in with a profile, open the 1:1 chat.
  const meUid = me?.uid ?? null;
  useEffect(() => {
    if (!pendingUser || !meUid) return;
    let alive = true;
    lookupUsername(pendingUser).then(
      (partner) => {
        if (!alive) return;
        setPendingUser(null);
        if (!partner) showToast(t.userNotFound);
        else if (partner !== meUid) openChat(dmKey(dmIdFor(meUid, partner)));
      },
      () => alive && setPendingUser(null),
    );
    return () => {
      alive = false;
    };
  }, [pendingUser, meUid, openChat, showToast, t.userNotFound]);

  if (!link || rooms === undefined || read === undefined) return <Splash />;

  // Signed up, but no @name yet → that comes first.
  if (account.status === "signedIn" && account.profile === null) {
    return <ProfileSetup defaultName={prefs?.name ?? ""} defaultLang={lang} />;
  }

  const authInvite = overlay?.type === "auth" ? overlay.invite : pendingUser;
  if (account.status === "signedOut" && (overlay?.type === "auth" || pendingUser)) {
    return (
      <AuthScreen
        t={t}
        inviteUsername={authInvite}
        onBack={() => {
          setOverlay(null);
          setPendingUser(null);
        }}
        onSignedIn={({ keysReset }) => {
          setOverlay(null);
          if (keysReset) setNotice(t.keysResetNotice);
        }}
      />
    );
  }

  if (overlay?.type === "join") {
    return (
      <JoinScreen
        inviteRoom={overlay.room}
        defaultName={me?.profile.name}
        defaultLang={lang}
        onBack={() => setOverlay(null)}
        onJoined={(session) => {
          addRoom(session);
          openChat(session.roomHash);
        }}
      />
    );
  }

  // Rooms don't need the account → shown without waiting for it.
  const activeRoom: RoomEntry | undefined = active && !isDmKey(active) ? rooms.find((r) => r.roomHash === active) : undefined;

  if (activeRoom) {
    const chat: ChatTarget = {
      key: activeRoom.roomHash,
      title: activeRoom.roomName,
      myName: activeRoom.name,
      lang: activeRoom.lang,
      roomName: activeRoom.roomName,
      uid: me?.uid,
    };
    return (
      <ChatScreen
        key={chat.key}
        chat={chat}
        onBack={closeChat}
        onLangChange={(next) => {
          updateRoom(activeRoom.roomHash, { lang: next });
          prefsStore.set({ ...prefsStore.get(), lang: next });
        }}
        onLeave={() => {
          void removePush(activeRoom.roomHash);
          removeRoom(activeRoom.roomHash);
          closeChat();
        }}
      />
    );
  }

  if (active && isDmKey(active) && me && dmIdOf(active).split("_").includes(me.uid)) {
    return <DmChat key={active} chatKey={active} me={me} t={t} onBack={closeChat} />;
  }
  if (active && isDmKey(active) && accountLoading) return <Splash />;

  return (
    <>
      <ChatList
        t={t}
        uiLang={uiLangFor(lang)}
        items={items}
        loading={loading}
        me={me}
        accountLoading={accountLoading}
        langFor={(item) => (item.kind === "room" ? (rooms.find((r) => r.roomHash === item.key)?.lang ?? lang) : lang)}
        notice={notice}
        onDismissNotice={() => setNotice(null)}
        onOpen={openChat}
        onNewChat={() => setOverlay({ type: "new" })}
        onJoinRoom={() => setOverlay({ type: "join", room: null })}
        onSignIn={() => setOverlay({ type: "auth", invite: null })}
        onAccount={() => setOverlay({ type: "account" })}
      />
      {overlay?.type === "new" && (
        <NewChatSheet
          t={t}
          uid={me?.uid ?? null}
          onClose={() => setOverlay(null)}
          onOpenDm={(partner) => me && openChat(dmKey(dmIdFor(me.uid, partner)))}
          onJoinRoom={() => setOverlay({ type: "join", room: null })}
          onSignIn={() => setOverlay({ type: "auth", invite: null })}
          onShowCode={() => setOverlay({ type: "account" })}
        />
      )}
      {overlay?.type === "account" && me && (
        <AccountSheet
          t={t}
          uid={me.uid}
          profile={me.profile}
          email={account.status === "signedIn" ? account.email : null}
          onClose={() => setOverlay(null)}
          onToast={showToast}
          onSignOut={async () => {
            setOverlay(null);
            if (isDmKey(activeChatStore.get() ?? "")) activeChatStore.set(null);
            await signOut().catch(() => undefined);
          }}
        />
      )}
      <Toast toast={toast} />
    </>
  );
}
