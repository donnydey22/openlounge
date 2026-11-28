// Native app call media (iOS OLRtcCall / Android RtcCallSession): when the app advertises the rtcP2P capability it owns
// the microphone, camera and the one WebRTC PeerConnection (RingRTC session model, OLX3DH-v1 keys held by the app).
// This page is UI + transport only: it relays the app's rc:* / rtc:* requests over its authenticated realtime socket
// (the old rc:msg / rtc:signal forwarding is removed, t6083u). No getUserMedia, no WebView media. There is no other native lane.
import type { CallMedia } from "@/lib/types";
import type { RealtimeClient } from "@/lib/realtime";

type NativeMediaBridge = {
  capabilities?: readonly string[];
  platform?: string;
  nativeMedia?(cmd: Record<string, unknown>): Promise<unknown>;
  msReply?(id: string, ok: boolean, result: unknown, error?: string): void;
};

function bridge(): NativeMediaBridge | null {
  if (typeof window === "undefined") return null;
  const w = window as unknown as { OpenLoungeNative?: NativeMediaBridge; OpenLoungeNativeMedia?: NativeMediaBridge };
  return w.OpenLoungeNativeMedia ?? w.OpenLoungeNative ?? null;
}

/** iOS / Android app build with native call media (capability flag injected before any page script). */
export function nativeMediaAvailable(): boolean {
  const b = bridge();
  return !!b && typeof b.nativeMedia === "function" && typeof b.msReply === "function" && !!b.capabilities?.includes("nativeMedia");
}
/** App build implements the P2P rtc contract (connect media+caller, op rtcSignal/rcMsg, rc:* + rtc:* relay). */
export const RTC_P2P_CAPABILITY = "rtcP2P";
export function nativeRtcP2PAvailable(): boolean {
  return nativeMediaAvailable() && !!bridge()?.capabilities?.includes(RTC_P2P_CAPABILITY);
}
export function nativeCallingProtocolAvailable():boolean {return nativeRtcP2PAvailable() && !!bridge()?.capabilities?.includes("ol-rc-v1")}
/** The app owns call media (audio and video) whenever it implements the P2P contract. Older builds: browser CallSession. */
export function useNativeMedia(): boolean {
  return nativeRtcP2PAvailable();
}
/** Android app (shim sets platform:'android'); the iOS bridge carries no platform */
export function nativeMediaIsAndroid(): boolean {
  return bridge()?.platform === "android";
}

export function nativeMediaCmd(cmd: Record<string, unknown>): Promise<unknown> {
  const b = bridge();
  if (!b?.nativeMedia) return Promise.reject(new Error("native media unavailable"));
  return b.nativeMedia(cmd);
}

/**
 * Page realtime socket (re)connected. The old peer-to-peer key exchange (OLX3DH rc:keys:publish / rc:keys:fetch,
 * sealed rc:msg, rtc:* relays) is removed from the call flow (Donny t6083u): native media is olcall only (the app
 * joins its leg with the CallMedia join token), so nothing is relayed or published here any more.
 */
export function nativeSignalConnected(_socket: RealtimeClient) {
  void _socket;
}

export class NativeMediaSession {
  private closed = false;

  constructor(
    private socket: RealtimeClient,
    private media: CallMedia,
    private opts: {
      callId: string;
      /** this device placed the call (offerer per rtc contract) */
      caller: boolean;
      /** a call link: the Android shell starts the mic foreground service before connecting (no Telecom) */
      link?: boolean;
      onState(state: "connected" | "disconnected" | "failed"): void;
      /** app-owned remote camera availability only; the native MediaStream never crosses this bridge */
      onRemoteVideo?(on: boolean): void;
      /** The app-owned renderer decoded its first remote video frame. */
      onRemoteFrame?(): void;
      onPeer?(present: boolean, left: boolean): void;
      onEarlyClose?(reason: string): void;
      onCameraUnavailable?(): void;
      log?(ev: string, d?: Record<string, unknown>): void;
    },
  ) {}


  private readonly onNativeEvent = (e: Event) => {
    if (this.closed) return;
    const d = (e as CustomEvent<{ state?: string; callId?: string; on?: boolean; online?: boolean; left?: boolean; reason?: string }>).detail;
    const s = d?.state;
    if (typeof d?.callId === "string" && d.callId !== this.opts.callId) return;
    if (s === "camera-unavailable") this.opts.onCameraUnavailable?.();
    else if (s === "peer") this.opts.onPeer?.(d.online === true, d.left === true);
    else if (s === "early-close") this.opts.onEarlyClose?.(d.reason ?? "ws-closed-before-media");
    else if (s === "remote-video") {
      if (typeof d?.callId === "string" && d.callId === this.opts.callId) this.opts.onRemoteVideo?.(d.on === true);
    } else if (s === "remote-frame") {
      if (typeof d?.callId === "string" && d.callId === this.opts.callId) this.opts.onRemoteFrame?.();
    } else if (s === "connected" || s === "disconnected" || s === "failed") this.opts.onState(s);
  };

  /** app → page relay requests: none remain (the rc:* / rtc:* peer-to-peer exchange is removed); always refused */
  private readonly relay = (id: string) => {
    bridge()?.msReply?.(id, false, null, "relay refused");
  };

  async connect(withVideo: boolean) {
    const w = window as unknown as { __olNativeMsReq?: NativeMediaSession["relay"]; __olNativeKeysRelay?: boolean };
    w.__olNativeMsReq = this.relay;
    w.__olNativeKeysRelay = false;
    window.addEventListener("openlounge:native-media", this.onNativeEvent);
    await nativeMediaCmd({ op: "connect", callId: this.opts.callId, iceServers: this.media.iceServers ?? [], media: this.media, caller: this.opts.caller, ...(this.opts.link ? { link: true } : {}), ...(withVideo ? { video: true } : {}) });
    if (this.closed) throw new Error("native media cancelled");
  }

  async setMuted(muted: boolean) { await nativeMediaCmd({ op: "mute", muted }).catch(() => {}); }
  async restartIce() { await nativeMediaCmd({ op: "restartIce" }).catch(() => {}); }
  async stats(): Promise<RTCStatsReport[]> {
    const raw = (await nativeMediaCmd({ op: "stats" }).catch(() => [])) as Array<Array<Record<string, unknown> & { id?: string }>>;
    return (Array.isArray(raw) ? raw : []).map((list) => new Map((list ?? []).map((s, i) => [String(s.id ?? i), s])) as unknown as RTCStatsReport);
  }
  async camera(on: boolean, facing?: string) { await nativeMediaCmd({ op: "camera", on, facing: facing === "environment" ? "environment" : "user" }); }

  close() {
    if (this.closed) return;
    this.closed = true;
    window.removeEventListener("openlounge:native-media", this.onNativeEvent);
    const w = window as unknown as { __olNativeMsReq?: unknown };
    if (w.__olNativeMsReq === this.relay) delete w.__olNativeMsReq; // next signalConnected re-installs the keys relay
    void nativeMediaCmd({ op: "close" }).catch(() => {});
  }
}
