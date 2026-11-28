import { MicOff } from "lucide-react";
import { fmt, type CallSnapshot } from "@/lib/calls/engine";

function peerOf(s: CallSnapshot) {
  const c = s.call!;
  return s.role === "caller" ? c.callee : c.caller;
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
    if (!s.remoteFrame) return "Connecting video…";
  }
  if (s.ui === "connecting") return "Connecting…";
  return s.connectedAt ? fmt(Math.max(0, Math.round((Date.now() - s.connectedAt) / 1000))) : "Connecting…";
}

/** Isolated from browser media so the exact stage copy can be server-rendered in tests. */
export function CallStageStatus({ s }: { s: CallSnapshot }) {
  const active = s.ui === "active" || s.ui === "connecting";
  return <>{statusText(s)}{s.remoteMuted && active && <MicOff className="h-4 w-4" aria-label="Muted" />}</>;
}
