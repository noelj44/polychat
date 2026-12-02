"use client";

import { useState, useSyncExternalStore } from "react";
import { useLocalStore } from "@/lib/localStore";
import { sessionStore } from "@/lib/session";
import { useVisualViewport } from "@/lib/useVisualViewport";
import { normalizeRoomName } from "@/lib/crypto";
import { MAX_ROOM_NAME_LENGTH } from "@/lib/languages";
import JoinScreen from "./JoinScreen";
import ChatScreen from "./ChatScreen";
import AppLogo from "./AppLogo";

const noopSubscribe = () => () => {};

function readInviteRoom(): string | null {
  const room = new URLSearchParams(window.location.search).get("room");
  const clean = room?.trim().slice(0, MAX_ROOM_NAME_LENGTH);
  return clean ? clean : null;
}

export default function ChatApp() {
  useVisualViewport();
  const session = useLocalStore(sessionStore);
  const inviteRoom = useSyncExternalStore(noopSubscribe, readInviteRoom, () => null);
  const [inviteDismissed, setInviteDismissed] = useState(false);

  if (session === undefined) {
    // Server render / hydration: neutral splash, real UI appears instantly after hydration.
    return (
      <div className="app-shell items-center justify-center" aria-busy="true">
        <AppLogo className="h-16 w-16 opacity-90" />
      </div>
    );
  }

  const invitedElsewhere =
    session &&
    inviteRoom &&
    !inviteDismissed &&
    normalizeRoomName(inviteRoom) !== normalizeRoomName(session.roomName);

  if (!session || invitedElsewhere) {
    return (
      <JoinScreen
        inviteRoom={inviteRoom}
        currentRoom={invitedElsewhere ? session.roomName : null}
        onBackToCurrent={() => {
          window.history.replaceState(null, "", "/");
          setInviteDismissed(true);
        }}
        onJoined={(s) => {
          window.history.replaceState(null, "", "/");
          setInviteDismissed(true);
          sessionStore.set(s);
        }}
      />
    );
  }

  return <ChatScreen key={session.roomHash} session={session} />;
}
