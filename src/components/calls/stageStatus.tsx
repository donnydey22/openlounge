import { MicOff } from "lucide-react";
import { fmt, type CallSnapshot } from "@/lib/calls/engine";

function peerOf(s: CallSnapshot) {
  const c = s.call!;
  return s.role === "caller" ? c.callee : c.caller;
}

/** Meet-style room (Donny 12:54 MST Nov 29): the DM header video caller (outgoing), an accepted ring (connecting) and
 *  every link join are the in-room UI (self-view, room controls, minimize). Display only; the engine FSM is unchanged. */
export function inRoomUi(ui: CallSnapshot["ui"]): boolean {
  return ui === "outgoing" || ui === "connecting" || ui === "active";
}
/** Only a ring pulses the avatar; an accepted call is the room, not a pulsing "Connecting…" card. */
export function ringPulse(ui: CallSnapshot["ui"]): boolean {
  return ui === "outgoing" || ui === "incoming";
}

export function statusText(s: CallSnapshot) {
  const c = s.call!;
  if (s.ui === "ended") return s.endedText ?? "Call ended";
  if (s.reconnecting && !s.connectedAt) return "Reconnecting…";
  if (s.ui === "incoming") return "Open Lounge video call";
  if (s.ui === "outgoing") return `Ringing ${(peerOf(s).name || "").split(" ")[0]}…`;
  if (c.link && (s.ui === "connecting" || s.ui === "active")) {
    const first = (peerOf(s).name || "someone").split(" ")[0];
    if (!s.peerPresent) return s.peerLeft ? `${first} left` : `Waiting for ${first}…`;
    // Donny t6318u "no more connecting video ever": present before their first frame = their photo tile and no words;
    // the timer starts with the video. Camera off: no frame is coming, so the timer shows over the tile.
    if (!s.remoteFrame) return s.remoteCam || !s.connectedAt ? "" : fmt(Math.max(0, Math.round((Date.now() - s.connectedAt) / 1000)));
  }
  // Meet-style room (Donny 12:54 MST Nov 29): an accepted ring is already the in-room UI, never a "Connecting…" screen.
  const waiting = `Waiting for ${(peerOf(s).name || "someone").split(" ")[0]}…`;
  if (s.ui === "connecting") return waiting;
  return s.connectedAt ? fmt(Math.max(0, Math.round((Date.now() - s.connectedAt) / 1000))) : waiting;
}

/** Isolated from browser media so the exact stage copy can be server-rendered in tests. */
export function CallStageStatus({ s }: { s: CallSnapshot }) {
  const active = s.ui === "active" || s.ui === "connecting";
  return <>{statusText(s)}{s.remoteMuted && active && <MicOff className="h-4 w-4" aria-label="Muted" />}</>;
}
