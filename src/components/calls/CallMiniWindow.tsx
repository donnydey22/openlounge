"use client";
// Donny t6349u: a minimized Open Lounge room is a small floating, draggable window (their video, or their avatar
// when their camera is off). Tapping it restores the full room. Display only: the room's media keeps flowing (the
// engine's audio and video tracks are untouched; this tile just borrows the remote video feed). This is NOT the
// deleted green in-call bar (t6333u).
import { useEffect, useRef, useState } from "react";
import { Avatar } from "@/components/Avatar";
import { callEngine, type CallSnapshot } from "@/lib/calls/engine";

const W = 112, H = 160, M = 12;

export function CallMiniWindow({ s }: { s: CallSnapshot }) {
  const c = s.call!;
  const p = s.role === "caller" ? c.callee : c.caller;
  const vid = useRef<HTMLVideoElement>(null);
  const [pos, setPos] = useState<{ x: number; y: number } | null>(null);
  const drag = useRef<{ dx: number; dy: number; sx: number; sy: number; moved: boolean } | null>(null);
  const showVideo = s.remoteCam && !s.nativeVideo;
  useEffect(() => {
    if (!showVideo) return;
    const el = vid.current;
    callEngine.attachVideo("remote", el);
    return () => callEngine.attachVideo("remote", null);
  }, [showVideo]);
  useEffect(() => {
    const place = () => setPos((q) => {
      const vw = window.innerWidth, vh = window.innerHeight;
      const x = q ? Math.min(Math.max(M, q.x), vw - W - M) : vw - W - M;
      const y = q ? Math.min(Math.max(M, q.y), vh - H - M) : Math.max(M, vh - H - 96);
      return { x, y };
    });
    place();
    window.addEventListener("resize", place);
    return () => window.removeEventListener("resize", place);
  }, []);
  return (
    <div
      role="button"
      tabIndex={0}
      aria-label={`Return to the call with ${p.name}`}
      data-testid="call-mini-window"
      className="fixed z-[80] touch-none select-none overflow-hidden rounded-2xl bg-[#0b1220] shadow-2xl ring-1 ring-white/15"
      style={{ width: W, height: H, left: pos?.x ?? -9999, top: pos?.y ?? -9999 }}
      onPointerDown={(e) => {
        if (!pos) return;
        drag.current = { dx: e.clientX - pos.x, dy: e.clientY - pos.y, sx: e.clientX, sy: e.clientY, moved: false };
        (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
      }}
      onPointerMove={(e) => {
        const d = drag.current;
        if (!d) return;
        if (Math.abs(e.clientX - d.sx) + Math.abs(e.clientY - d.sy) > 6) d.moved = true;
        if (d.moved) setPos({ x: Math.min(Math.max(M, e.clientX - d.dx), window.innerWidth - W - M), y: Math.min(Math.max(M, e.clientY - d.dy), window.innerHeight - H - M) });
      }}
      onPointerUp={() => {
        const d = drag.current;
        drag.current = null;
        if (d && !d.moved) callEngine.minimize(false);
      }}
      onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") callEngine.minimize(false); }}
    >
      {showVideo ? (
        <video ref={vid} autoPlay playsInline muted controls={false} disablePictureInPicture className="h-full w-full object-cover" data-testid="call-mini-video" />
      ) : (
        <div className="grid h-full w-full place-items-center" data-testid="call-mini-avatar">
          <Avatar name={p.name} color={p.color} photo={p.photoUrl} size="lg" />
        </div>
      )}
    </div>
  );
}
