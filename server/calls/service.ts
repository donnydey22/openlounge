// 1:1 audio/video calls (Signal/RingRTC session model). Call lifecycle over the OL WebSocket; media is P2P WebRTC with
// E2E-sealed signaling (rcRelay rc:msg) and short-lived OL ICE/TURN credentials (rtcIceConfig). No SFU in the path.
//
//
// Lifecycle: calling (caller sent call:start) → ringing (a callee device acked) → active (accepted) → ended.
// Outcomes: completed | missed (30 s ring timeout) | declined | cancelled (caller hung up first) | busy | failed.
// Every ended call leaves one service message in the DM (store.appendCallMessage).
import { OLCALL_EVENT_TIMEOUT_MS, phaseOfLeg, type OlcallEvent, type OlcallFireResult, type OlcallLegSnapshot } from "./olcallToken";
import { randomUUID } from "node:crypto";
import { isCallSlug, newCallSlug } from "./slug";
import type { CallInfo, CallMedia, CallMeta, CallOutcome, CallPeer, CallPhase, TurnIceServer } from "../../src/lib/types";
import type { CallMediaBackend } from "./mediaBackend";
import type { OlcallEventMeta } from "./olcallToken";

const num = (k: string, d: number) => {
  const v = Number(process.env[k]);
  return Number.isFinite(v) && v > 0 ? v : d;
};
export const CALL_RING_TIMEOUT_MS = num("CALL_RING_TIMEOUT_MS", 30_000); // = olcall RingTimeout (states.go), BaoTime ring expiry
/** No callee device acked call:incoming within this window → send the push anyway (unacked "foreground" socket). */
export const CALL_ACK_FALLBACK_MS = num("CALL_ACK_FALLBACK_MS", 4_000);
/** a call whose participants both lost every WebSocket for this long is over (LiveKit webhook usually ends it sooner) */
/** Pushed call still un-acked by any callee device after this → push once more to the non-VoIP surfaces (Android FCM,
 *  web push, iOS alert; same `call:<id>` tag, so it replaces rather than stacks). 51c135b3 / 51976b82: a backgrounded
 *  phone got one push and never rang. Past the slowest push-woken ack seen today (67078d15: 10.8 s). 0 = off. */
export const callRepushMs = () => {
  const v = Number(process.env.CALL_REPUSH_MS);
  return process.env.CALL_REPUSH_MS !== undefined && Number.isFinite(v) && v >= 0 ? v : 15_000;
};
export const CALL_ORPHAN_MS = num("CALL_ORPHAN_MS", 60_000);
/** caller lost their socket while it was still ringing → cancel after this */
export const CALL_CALLER_GONE_MS = num("CALL_CALLER_GONE_MS", 15_000);
/**
 * Mid-call reconnect grace: an ACTIVE call survives either participant losing every WebSocket for this long
 * (tunnel, elevator, Wi-Fi → cellular). 45 s because LiveKit's own client retry schedule (resume with ICE restart, then
 * full rejoin) runs ≈ 44–52 s and its server keeps a dropped participant ≈ 20 s for a resume; most real drops are
 * < 30 s; and past ~45 s the other person is better served by "Call ended · connection lost" + one-tap call back
 * than by more silence. The heartbeat notices a dead socket within ~10–20 s, so the wall-clock budget is ~55–65 s.
 */
export const CALL_RECONNECT_GRACE_MS = num("CALL_RECONNECT_GRACE_MS", 45_000);
/** answered but no first audio from either side yet, and one side went offline: end this soon (peer_unreachable)
 *  instead of a silent 45 s grace (call 67078d15: callee's socket died 4 s after a push-woken answer) */
export const CALL_UNREACHABLE_MS = num("CALL_UNREACHABLE_MS", 10_000);
/** Active call where one side is still online (other tab/device/socket) but no connection of theirs is in the call
 *  any more (call page closed, app killed while a chat socket lingers): end it so it can't block every new call. */
export const CALL_DETACHED_MS = num("CALL_DETACHED_MS", 60_000);
/** detached this long (≥ one sweep after detection) → the other side is told "reconnecting" */
export const CALL_DETACHED_NOTICE_MS = num("CALL_DETACHED_NOTICE_MS", 5_000);
/** t6350u: live-room presence tick (ping + check) and the silence after which the other side is told "disconnected". */
export const CALL_PRESENCE_MS = num("CALL_PRESENCE_MS", 1_000);
export const CALL_SILENT_MS = num("CALL_SILENT_MS", 4_500);
/** callee's app went to the background while ringing in the foreground (no push yet) → push after this, if still hidden */
export const CALL_BG_RING_PUSH_MS = num("CALL_BG_RING_PUSH_MS", 1_500);
export const CALL_MAX_PER_10MIN = num("CALL_MAX_PER_10MIN", 12);
/**
 * Lifetime of a call's LiveKit join token (the call's media credential). Short on purpose: it only has to cover
 * ring → accept → connect (ring ≤ 30 s). Once connected, LiveKit keeps the client on server-refreshed tokens (sent right
 * after join and every few minutes, ~10 min validity), so resume and LiveKit's own full reconnect work in calls of any
 * length (verified against livekit-server 1.13: /workspace/calls/token-ttl). Our own rejoin asks call:get, which re-mints
 * while the call is live. After the call ends nothing is re-minted, and a join with a still-valid refreshed token into an
 * ended call's room is kicked by the LiveKit webhook guard (calls/index.ts) — the credential dies with the call.
 */
export const CALL_TOKEN_TTL_S = num("CALL_TOKEN_TTL_S", 180);
/** ended calls answer call:get ("Call ended") — and keep the webhook guard armed — for a while: longer than a
 *  LiveKit-refreshed token stays valid (10 min) plus LiveKit's 1 min clock leeway */
const ENDED_KEEP_MS = 12 * 60_000;
/** An Accept younger than this may still be opening its media leg; older and still Answering = never reached media. */
const ACCEPT_MEDIA_GRACE_MS = num("CALL_ACCEPT_MEDIA_GRACE_MS", 1_500);
const METRIC_KEEP = 500;

/** one 5 s audio report from a participant's client (what THEY receive / send) */
export interface QualitySample { inKbps: number | null; outKbps: number | null; concealPct: number | null; }
export type QualityVerdict = "two-way" | "one-way" | "no-audio" | "no-data";
/** inbound Opus below this (kbps) counts as "receiving nothing" (DTX silence is ~1 kbps; speech 20–40) */
const QUALITY_SILENT_KBPS = 2;
const QUALITY_MAX_SAMPLES = 720; // 1 h of 5 s reports per participant

export interface CallDeps {
  /** Ask the olcall server (the only writer of call state) to apply an app-side event. Must never throw. For call:start
   *  the result gates the ring: the callee is rung (socket call:incoming, VoIP/FCM push) only after the call server's
   *  callee leg reports Ringing; anything else ends the call as Failed with no ring (Donny, Nov 18 2026, strict). */
  olcallEvent?(event: OlcallEvent, callId: string, meta?: OlcallEventMeta): Promise<OlcallFireResult> | void;
  /** public site origin for call links (default https://openlounge.app) */
  publicOrigin?: string;
  /** Platform-owned generic audio occupancy, atomically excludes room/call races. DO serializes starts. */
  claimAudio?(callerId:string, calleeId:string, callId:string):Promise<{ok:boolean;error?:string;reason?:string}>;
  releaseAudio?(callerId:string,calleeId:string,callId:string):void;
  emitUser(userId: string, ev: string, data: unknown): void;
  /** does the user have any open (authenticated) socket? */
  isConnected(userId: string): boolean;
  /** t6350u: ms since the user's freshest foreground socket last answered a ping or sent a frame (0 = unknown / a hidden
   *  socket is tolerated). A live-room occupant silent past CALL_SILENT_MS is told to the other side as offline at once. */
  silentMs?(userId: string): number;
  /** t6350u: ping this user's sockets now (live-room occupants only, every CALL_PRESENCE_MS) so silence shows in seconds. */
  pingUser?(userId: string): void;
  /** does the user have a visible app/tab? (otherwise we push) */
  isForeground(userId: string): boolean;
  peer(userId: string): CallPeer | null;
  policy(callerId: string, calleeId: string): { ok: true } | { ok: false; reason: string; error: string };
  /** in a live audio room right now */
  inRoom(userId: string): boolean;
  /** fresh: the middle ➕ "post a link" action — a new plain-link message at the end of the chat (unless the newest message
   *  already is this room's card). Otherwise the room's newest card is updated in place. */
  appendCallMessage(meta: CallMeta, calleeId: string, opts?: { fresh?: boolean }): void;
  /** Preferred backend for a NEW call. The selected instance is retained on the call record. */
  /** Chooses the media backend for a new call; receives both participants so a server-side test allowlist can opt them in. */
  selectMedia?(participants?: { callerId: string; calleeId: string; video?: boolean; iosNativeVideo?: boolean }): CallMediaBackend | null;
  closeMedia?(callId: string): void;
  /** why a user's last socket closed (close code/reason/cause), for "call peer offline" diagnostics */
  lastCloseOf?(userId: string): Record<string, unknown> | null;
  push?: {
    incoming(calleeId: string, call: CallInfo): void;
    /** second ring attempt (no VoIP push: a duplicate CallKit report is unsafe); optional */
    repush?(calleeId: string, call: CallInfo): void;
    cancel(calleeId: string, callId: string, reason: string, invitationId?: string): void;
    /** Posted unique link (Donny t6339u-t6341u): ordinary "X posted an Open Lounge call link — tap to join" alert.
     *  In-app copy when visible, ordinary push when not. Never VoIP, CallKit, an incoming-call screen or a ringer. */
    invite?(userId: string, call: CallInfo, by: CallPeer, url: string): void;
    /** Posted unique link: "X joined your Open Lounge call" ordinary push for a backgrounded pair member. Never a ring. */
    joined?(userId: string, call: CallInfo, by: CallPeer, at: number): void;
  };
  now?(): number;
  /** number of live sockets for a user (ring-delivery diagnostics only) */
  connCount?(userId: string): number;
  log?(msg: string, extra?: Record<string, unknown>): void;
  /** Durable call-link records (Donny t6082u): a backend restart / redeploy keeps every link joinable. */
  linkStore?: { save(l: CallLinkRow): Promise<void> | void; load(id?: string): Promise<CallLinkRow[]>; resolve?(creatorId:string,peerId:string,createdAt:number):Promise<CallLinkRow>; revoke?(id:string,ownerId:string,revokedAt:number):Promise<CallLinkRow|null>; terminate?(id:string,userId:string,endedAt:number):Promise<CallLinkRow|null> };
}

/** what survives a restart for a call link: who it is for and when it was made (no tokens, keys or media state) */
export interface CallLinkRow {
  id: string; callerId: string; calleeId: string; createdAt: number;
  ownerId: string; pairKey: string; canonicalId?: string | null; requestedId?: string;
  revokedAt?: number | null; revokedBy?: string | null;
  /** Why the row was revoked: "owner" (deliberate, denies everyone). Ring endings never revoke (migration 041). */
  revokeReason?: string | null;
}

interface InvitationRec {
  id: string; inviterId: string; inviteeId: string; createdAt: number;
  answeredAt: number | null; endedAt: number | null; outcome: CallOutcome | null;
  answeredConn?: string | null; platform?: "ios" | "android" | "web";
  qualityReported?: boolean;
  /** A terminal event for this invitation has already been sent to olcall. */
  relayEnded?: boolean;
}

interface CallRec {
  id: string;
  callerId: string;
  calleeId: string;
  video: boolean;
  /** video was used at any point (upgrade) → "Video call" in history */
  everVideo: boolean;
  phase: CallPhase;
  createdAt: number;
  ackAt: number | null;
  answeredAt: number | null;
  /** socket that answered (multi-device first-accept-wins) */
  answeredConn?: string | null;
  /** platform the answering device reported on accept ("ios" | "android" | "web"); absent = unknown */
  calleePlatform?: "ios" | "android" | "web";
  /** platform the calling device reported on call:start (iOS 75: Android→iPhone native audio lane); absent = unknown */
  callerPlatform?: "ios" | "android" | "web";
  /** Server-issued one-call grant; no caller platform or client capability is retained. */
  iosNativeVideo?: boolean;
  endedAt: number | null;
  outcome: CallOutcome | null;
  /** Durable room state. joined is occupancy only; invitation is the temporary ringing generation. */
  link?: { joined: Set<string>; hadPair: boolean; durationPosted: boolean };
  /** Actual relay slot for each current occupant, including a signed-in non-pair link holder. */
  slots: Map<string, "caller" | "callee">;
  sessionSeq: number;
  ownerId: string;
  pairKey: string;
  revokedAt?: number | null;
  revokedBy?: string | null;
  revokeReason?: string | null;
  invitation?: InvitationRec | null;
  /** The call server's latest leg snapshots (olcall/server/states.go). call:state relays only these. */
  fsm: { caller?: OlcallLegSnapshot; callee?: OlcallLegSnapshot };
  /** Seq is monotonic only inside one invitation; successor rings restart non-live legs at seq 1. */
  fsmGeneration: { caller?: string | null; callee?: string | null };
  /** per participant: the current backend credential (re-minted by media() once it's past half its lifetime) */
  tokens: Map<string, { p: Promise<CallMedia | null>; at: number }>;
  /** Captured once at call start (P2P/rcRelay only); never migrated mid-call. */
  backend: CallMediaBackend;
  timer: NodeJS.Timeout | null;
  pushed: boolean;
  orphanSince: number | null;
  /** active call: when each participant lost their last socket (reconnect grace) */
  goneSince: Map<string, number>;
  /** server-side quality: per participant, samples from the client's 5 s audio-levels report (call:diag) */
  quality?: Map<string, QualitySample[]>;
  /** first audio reported by either participant (call:metric) */
  audioAt?: number | null;
  /** per participant: when their last in-call connection closed while they stayed online elsewhere */
  detachedSince?: Map<string, number>;
  /** participants whose detachment the other side was told about (call:peer online:false, detached) */
  detachedNotified?: Set<string>;
  /** connections (socket ids) that are actually in this call per participant: bound by start/accept/get/media, dropped on close */
  conns: Map<string, Set<string>>;
}

export type StartResult =
  | { ok: true; call: CallInfo; media: CallMedia | null; ringFailed?: boolean; error?: string; reason?: string }
  | { ok: false; error: string; reason: string; call?: CallInfo };

export class CallService {
  private calls = new Map<string, CallRec>();
  private aliases = new Map<string,string>();
  private pairRooms = new Map<string,CallLinkRow>();
  private pairPending = new Map<string,Promise<CallLinkRow>>();
  private joinLocks = new Map<string,Promise<void>>();

  /** Serialize only the bounded join/ring transition for one room; media and different rooms remain concurrent. */
  private async withJoinLock<T>(roomId:string,fn:()=>Promise<T>):Promise<T>{
    const previous=this.joinLocks.get(roomId)??Promise.resolve();let release!:()=>void;
    const current=new Promise<void>((resolve)=>{release=resolve;});const tail=previous.then(()=>current);
    this.joinLocks.set(roomId,tail);await previous;
    try{return await fn();}finally{release();if(this.joinLocks.get(roomId)===tail)this.joinLocks.delete(roomId);}
  }
  /** userId → live (calling/ringing/active) call id */
  private live = new Map<string, string>();
  private rate = new Map<string, number[]>();
  private metrics: { acceptToAudioMs: number[]; ringMs: number[] } = { acceptToAudioMs: [], ringMs: [] };
  private verdicts: Record<QualityVerdict, number> = { "two-way": 0, "one-way": 0, "no-audio": 0, "no-data": 0 };
  private sweeper: NodeJS.Timeout;

  constructor(private d: CallDeps) {
    this.sweeper = setInterval(() => this.sweep(), num("CALL_SWEEP_MS", 5_000));
    this.sweeper.unref();
    // t6350u: a live room learns an app kill / network loss within seconds (socket close → next tick; silence → ~5 s),
    // not only at the 5 s sweep / 10-20 s heartbeat reap, and never from ICE alone.
    this.presenceTimer = setInterval(() => this.presenceTick(), CALL_PRESENCE_MS);
    this.presenceTimer.unref();
  }
  private presenceTimer: NodeJS.Timeout;
  private lastPing = 0;
  /** userId → when this presence watch started pinging them (silence counts only after a full window of our pings,
   *  so a socket whose last pong is from the slow 10 s heartbeat is never called "disconnected" right at join). */
  private presenceSince = new Map<string, number>();
  private presenceTick() {
    const now = this.now();
    const ping = now - this.lastPing >= 2_000;
    if (ping) this.lastPing = now;
    const watched = new Set<string>();
    for (const c of this.calls.values()) {
      if (c.phase === "ended" || !c.link || c.link.joined.size === 0) continue;
      for (const u of c.link.joined) {
        watched.add(u);
        if (!this.presenceSince.has(u)) this.presenceSince.set(u, now);
        if (ping) { try { this.d.pingUser?.(u); } catch { /* best effort */ } }
      }
      this.linkPresence(c, now);
    }
    for (const u of [...this.presenceSince.keys()]) if (!watched.has(u)) this.presenceSince.delete(u);
  }
  private silentFor(u: string, now: number) {
    const since = this.presenceSince.get(u);
    if (since === undefined || now - since <= CALL_SILENT_MS) return false;
    return (this.d.silentMs?.(u) ?? 0) > CALL_SILENT_MS;
  }

  private now() {
    return this.d.now?.() ?? Date.now();
  }

  private selectBackend(participants?: { callerId: string; calleeId: string; video?: boolean; iosNativeVideo?: boolean }) {
    return this.d.selectMedia?.(participants) ?? null;
  }

  dispose() {
    clearInterval(this.sweeper);
    clearInterval(this.presenceTimer);
    for (const c of this.calls.values()) if (c.timer) clearTimeout(c.timer);
  }

  /** rtcSession lookup: participants + phase of a call (null = unknown). */
  rtcCall(callId: string, userId?: string): { callerId: string; calleeId: string; phase: string; link?: boolean; role?: "caller" | "callee" } | null {
    const c = this.calls.get(this.aliases.get(callId)??callId);
    if (!c || c.revokedAt) return null;
    return { callerId: c.callerId, calleeId: c.calleeId, phase: c.phase, ...(c.link ? { link: true } : {}),
      ...(userId && c.slots.has(userId) ? { role: this.roleOf(c, userId) } : {}) };
  }

  /** Busy = already in a call (any phase) or in a live audio room. */
  isBusy(userId: string) {
    return this.busyReason(userId) !== null;
  }

  /**
   * Why a user is busy, healing stale state first (WhatsApp-style: a finished call must never make the next dial
   * "busy", faf1a89a). A live-map entry pointing at a missing or ended call is dropped; a never-answered call that is
   * past its ring timeout (+5 s slack: its timer was lost) is finished as missed.
   */
  busyReason(userId: string): { why: "call" | "room"; callId?: string; phase?: CallPhase; ageMs?: number } | null {
    const id = this.live.get(userId);
    if (id) {
      const c = this.calls.get(id);
      if (!c || c.phase === "ended") {
        this.live.delete(userId);
        this.d.log?.("call stale busy cleared", { callId: id, why: c ? "ended" : "missing" });
      } else if (c.link && !c.conns.get(userId)?.size) {
        // Links never expire (Donny t6066u): a link participant with no connection in it (app gone) is not busy. The live
        // entry stays so a reconnecting page still finds its link (call:current), and the link itself stays.
        return this.d.inRoom(userId) ? { why: "room" } : null;
      } else if (!c.link && c.phase !== "active" && this.now() - c.createdAt > CALL_RING_TIMEOUT_MS + 5_000) {
        this.d.log?.("call stale busy cleared", { callId: c.id, why: "ring-expired" });
        this.finish(c, "missed");
      } else return { why: "call", callId: c.id, phase: c.phase, ageMs: this.now() - c.createdAt };
    }
    return this.d.inRoom(userId) ? { why: "room" } : null;
  }

  liveCallOf(userId: string): CallInfo | null {
    const id = this.live.get(userId);
    const c = id ? this.calls.get(id) : undefined;
    return c ? this.info(c) : null;
  }

  info(c: CallRec): CallInfo {
    const anon = (id: string): CallPeer => ({ id, name: "Open Lounge user", color: "#64748B", photoUrl: null });
    return {
      id: c.id,
      callerId: c.callerId,
      calleeId: c.calleeId,
      video: c.video,
      phase: c.phase,
      createdAt: c.createdAt,
      answeredAt: c.answeredAt,
      endedAt: c.endedAt,
      outcome: c.outcome,
      expiresAt: c.invitation && !c.invitation.outcome ? c.invitation.createdAt + CALL_RING_TIMEOUT_MS : 0,
      ...(c.link ? { link: true } : {}),
      invitationId: c.invitation?.id ?? null,
      inviterId: c.invitation?.inviterId ?? c.callerId,
      inviteeId: c.invitation?.inviteeId ?? c.calleeId,
      invitationStartedAt: c.invitation?.createdAt ?? null,
      invitationOutcome: c.invitation?.outcome ?? null,
      sessionSeq: c.sessionSeq,
      ...(c.revokedAt ? { roomRevoked: true, revokedAt: c.revokedAt } : {}),
      caller: this.d.peer(c.callerId) ?? anon(c.callerId),
      callee: this.d.peer(c.calleeId) ?? anon(c.calleeId),
      inviter: this.d.peer(c.invitation?.inviterId??c.callerId) ?? anon(c.invitation?.inviterId??c.callerId),
      invitee: this.d.peer(c.invitation?.inviteeId??c.calleeId) ?? anon(c.invitation?.inviteeId??c.calleeId),
      ...(c.goneSince?.size ? { offline: [...c.goneSince.keys()] } : {}),
      ...(c.calleePlatform ? { calleePlatform: c.calleePlatform } : {}),
      ...(c.callerPlatform ? { callerPlatform: c.callerPlatform } : {}),
    };
  }

  private mint(c: CallRec, userId: string) {
    const t = { p: c.backend.issue({ callId: c.id, userId, name: this.d.peer(userId)?.name ?? "Guest", ttlSec: CALL_TOKEN_TTL_S, role: this.roleOf(c, userId) }).catch(() => null), at: this.now() };
    c.tokens.set(userId, t);
    return t;
  }

  /** media credential for a participant of a LIVE call (never for an ended one); fresh enough to connect with */
  private async media(c: CallRec, userId: string): Promise<CallMedia | null> {
    if (c.phase === "ended" || (!c.link && userId !== c.callerId && userId !== c.calleeId) || (c.link && !c.slots.has(userId))) return null;
    // The called party never receives call media/ICE credentials before explicitly accepting the call.
    if (userId === c.calleeId && c.phase !== "active" && !c.link) return null;
    // A link call: tapping the link is the consent. Nobody (creator included) gets media before joining it.
    if (c.link && c.phase !== "active" && !c.link.joined.has(userId)) return null;
    let t = c.tokens.get(userId);
    if (!t || this.now() - t.at > (CALL_TOKEN_TTL_S * 1000) / 2) t = this.mint(c, userId);
    const media = await t.p;
    if (!media || (c.phase as CallPhase) === "ended") return null;
    return media;
  }

  private limited(userId: string) {
    const now = this.now();
    const arr = (this.rate.get(userId) ?? []).filter((t) => now - t < 10 * 60_000);
    if (arr.length >= CALL_MAX_PER_10MIN) {
      this.rate.set(userId, arr);
      return true;
    }
    arr.push(now);
    this.rate.set(userId, arr);
    return false;
  }

  /**
   * call:state is relay-only (Donny, Nov 18 2026): each participant gets the phase of THEIR leg as the call server's
   * state machine last reported it, plus that snapshot as `state`. This record's own phase is internal (tokens, push
   * cancel, history) and is never emitted. No snapshot for a leg -> nothing is sent to that participant.
   * Without an olcallEvent hook there is no call server (unit tests only) and the internal view is sent as before.
   */
  private relayState(c: CallRec, users: string[], extra: Record<string, unknown> = {}) {
    // Terminal work may finish after a successor ring has started. Preserve the generation captured by that terminal
    // transition in both the CallInfo and the frame so clients can reject it without rejecting the successor.
    const generated = (call: CallInfo) => ({
      ...call,
      ...("invitationId" in extra ? { invitationId: (extra.invitationId as string | null) ?? null } : {}),
      ...("sessionSeq" in extra ? { sessionSeq: Number(extra.sessionSeq) } : {}),
    });
    for (const u of users) {
      const generation={invitationId:c.invitation?.id??null,sessionSeq:c.sessionSeq};
      if (!this.d.olcallEvent) { this.d.emitUser(u, "call:state", { call: generated(this.info(c)), ...generation, ...extra }); continue; }
      const p = this.statePayload(c, u);
      if (!p) { this.d.log?.("call state not relayed: no call-server snapshot", { callId: c.id, leg: u === c.callerId ? "caller" : "callee" }); continue; }
      this.d.emitUser(u, "call:state", { ...p, call: generated(p.call), ...generation, ...extra });
    }
  }

  private statePayload(c: CallRec, userId: string): { call: CallInfo; state: OlcallLegSnapshot } | null {
    const role=this.roleOf(c,userId);const snap=c.fsm[role];
    // A response from an earlier invitation must never be stamped with the successor's generation.
    if(!snap||c.fsmGeneration[role]!==(c.invitation?.id??null))return null;
    return { call: { ...this.info(c), phase: phaseOfLeg(snap) }, state: snap };
  }

  /** Compare seq only inside one generation. Only an authoritative successor start may replace a different generation. */
  private absorb(c: CallRec, r: OlcallFireResult, generation: string | null = c.invitation?.id ?? null, successor = false) {
    for (const k of ["caller", "callee"] as const) {
      const n = r.legs[k];if(!n||n.callId!==c.id)continue;
      const previous=c.fsm[k];const sameGeneration=c.fsmGeneration[k]===generation;
      if(successor||!previous||(sameGeneration&&n.seq>=previous.seq)){
        c.fsm[k]=n;c.fsmGeneration[k]=generation;
      }
    }
  }

  /** Ask the call server to apply one event, then relay what it returned to `users`. Never throws. */
  private fireAndRelay(c: CallRec, event: OlcallEvent, users: string[], extra: Record<string, unknown> = {}) {
    if (!this.d.olcallEvent) { this.relayState(c, users, extra); return; }
    let p: Promise<OlcallFireResult> | void;
    const inv=c.invitation;const generation=inv?.id??null;const meta=inv&&event!=="call:link"?{invitationId:inv.id,ringTo:this.roleOf(c,inv.inviteeId)}:{};
    try { p = this.d.olcallEvent(event, c.id, meta); } catch { p = undefined; }
    void Promise.resolve(p).catch(() => undefined).then((r) => {
      if (r) this.absorb(c, r, generation);
      if (!r || r.status !== 200) this.d.log?.("call event not applied by call server", { callId: c.id, event, status: r ? r.status : 0 });
      this.relayState(c, users, extra);
    });
  }

  private bind(c: CallRec, userId: string, connId?: string) {
    if (!connId || c.phase === "ended") return;
    let set = c.conns.get(userId);
    if (!set) c.conns.set(userId, (set = new Set()));
    set.add(connId);
  }

  /** A socket closed: it is no longer in any call. */
  connClosed(connId: string, userId: string) {
    const id = this.live.get(userId);
    const c = id ? this.calls.get(id) : undefined;
    c?.conns.get(userId)?.delete(connId);
    // t6350u: an app kill closes the socket; tell the other occupant now (after the hub drops this socket), not at the sweep.
    if (c?.link && c.phase !== "ended" && c.link.joined.has(userId)) {
      const t = setTimeout(() => { if (c.phase !== "ended" && c.link?.joined.has(userId)) this.linkPresence(c, this.now()); }, 0);
      t.unref?.();
    }
  }

  /** An ACTIVE call whose other participant once joined from a connection and has none left in the call (page/app gone,
   *  possibly already back with a fresh page that doesn't know the call). Re-dialing must not re-attach to it. */
  private staleFor(c: CallRec, userId: string) {
    if (c.link || c.phase !== "active") return false;
    const other = c.callerId === userId ? c.calleeId : c.callerId;
    const set = c.conns.get(other);
    return !!set && set.size === 0;
  }

  /** Legacy direct-call API and the new entry points share the same durable pair room. */
  async start(callerId: string, calleeId: string, video: boolean, connId?: string, _iosNativeVideo?: unknown, platform?: unknown): Promise<StartResult> {
    const room=await this.createLink(callerId,calleeId,video);
    if(!room.ok)return {ok:false,error:room.error,reason:room.reason??"unknown"};
    const joined=await this.joinLink(room.call.id,callerId,connId,platform,video,true);
    if(!joined.ok)return joined;
    return {ok:true,call:joined.call,media:joined.media,...(joined.ringFailed?{ringFailed:true,error:joined.error,reason:joined.reason}:{})};
  }

  /** One ring retry when no callee device acked a pushed call (still "calling" — never after ring ack/answer/end). */
  private armRepush(c: CallRec, info: CallInfo) {
    const repush = this.d.push?.repush;
    const ms = callRepushMs();
    if (!repush || !(ms > 0)) return;
    const generation=info.invitationId;
    const t = setTimeout(() => {
      const inv=c.invitation;if(!inv||inv.outcome||inv.id!==generation||c.phase!=="calling")return;
      this.d.log?.("call repush", { callId: c.id, calleeSockets: this.d.connCount?.(inv.inviteeId) ?? null });
      repush(inv.inviteeId, {...this.info(c),invitationId:inv.id,expiresAt:inv.createdAt+CALL_RING_TIMEOUT_MS});
    }, ms);
    t.unref?.();
  }

  /**
   * A user's foreground state changed (presence:visible). A call that started ringing on a VISIBLE callee got no push;
   * if that callee now backgrounds the app / hides the tab mid-ring, the in-page ring is out of sight. After a short
   * debounce (quick app switches) push once on the non-VoIP surfaces (Android FCM full-screen, web push, iOS alert —
   * the same `repush` path: a late VoIP/CallKit report is unsafe and the native layer is left alone).
   */
  visibilityChanged(userId: string) {
    const id = this.live.get(userId);
    // An invitee is not occupant-busy before Accept, so their ringing room is not necessarily in live[].
    const c = (id ? this.calls.get(id) : undefined)?.invitation?.inviteeId === userId
      ? this.calls.get(id!)
      : [...this.calls.values()].filter((x) => x.invitation?.inviteeId === userId && !x.invitation.outcome && !x.revokedAt)
        .sort((a, b) => b.invitation!.createdAt - a.invitation!.createdAt)[0];
    if (!c || c.invitation?.inviteeId !== userId || c.invitation.outcome || c.pushed) return;
    if (this.d.isForeground(userId) || !this.d.push) return;
    const recentlyAcked=()=>!!c.ackAt&&this.now()-c.ackAt<=CALL_RING_TIMEOUT_MS&&this.d.isConnected(userId);
    // A connected device that acknowledged this exact generation is already ringing; an overlay-induced hidden
    // transition must not add FCM on top of its in-app/native banner.
    if(recentlyAcked())return;
    const generation=c.invitation.id;
    const t = setTimeout(() => {
      if (!c.invitation||c.invitation.id!==generation||c.invitation.outcome||c.invitation.inviteeId!==userId||c.pushed||!this.d.push||this.d.isForeground(userId)||recentlyAcked()) return;
      c.pushed = true;
      this.d.log?.("call ring backgrounded push", { callId: c.id, phase: c.phase });
      const info = this.info(c);
      (this.d.push.repush ?? this.d.push.incoming)(userId, info);
    }, CALL_BG_RING_PUSH_MS);
    t.unref?.();
  }

  /** Ended-call view for a participant (null while live/unknown): lets a client stuck on a finished call clear itself. */
  /** A participant still reporting on an ended call gets the ended call:state again: the call server's snapshot. */
  endedFor(callId: unknown, userId: string): { id: string; payload: Record<string, unknown> } | null {
    const c = this.get(callId, userId);
    if (!c || c.phase !== "ended" || (c.revokedAt && c.link && userId !== c.callerId && userId !== c.calleeId)) return null;
    if (!this.d.olcallEvent) return { id: c.id, payload: { call: this.info(c) } };
    const p = this.statePayload(c, userId);
    return p ? { id: c.id, payload: p } : null;
  }

  private get(callId: unknown, userId: string) {
    const requested=typeof callId==="string"?callId:"";
    const c=this.calls.get(this.aliases.get(requested)??requested);
    // A link id is a capability for any signed-in holder. Non-link calls remain pair-only; join/get/room also
    // enforce the existing pair-member block policy before revealing or admitting a third-party holder.
    if (!c || (!c.link && c.callerId !== userId && c.calleeId !== userId)) return null;
    return c;
  }

  private linkAllowed(c:CallRec,userId:string):{ok:true}|{ok:false;error:string;reason:string}{
    for(const member of [c.callerId,c.calleeId])if(member!==userId){const p=this.d.policy(member,userId);if(!p.ok&&p.reason==="blocked")return {ok:false,error:p.error,reason:"blocked"};}
    return {ok:true};
  }

  /** participant view of a call without minting media (decline-token checks, server/calls/api.ts) */
  peek(callId: unknown, userId: string): CallInfo | null {
    const c = this.get(callId, userId);
    return c ? this.info(c) : null;
  }

  /** A callee device got call:incoming and is ringing → caller switches "Calling…" to "Ringing…". */
  ack(callId: unknown, userId: string, invitationId?: string) {
    const c = this.get(callId, userId);
    if (!c || c.invitation?.inviteeId !== userId || c.invitation.outcome || (invitationId && c.invitation.id !== invitationId)) return { ok: false as const, error: "No such invitation" };
    if(this.now()-c.invitation.createdAt>CALL_RING_TIMEOUT_MS){void this.endRing(c,"missed",c.invitation.inviterId).catch(e=>this.logRingEnd(c,e));return {ok:false as const,error:"Invitation ended"};}
    if (c.phase === "calling") {
      c.phase = "ringing";
      c.ackAt = this.now();
      this.d.log?.("call ring ack", { callId: c.id, ms: c.ackAt - c.createdAt });
      this.metrics.ringMs.push(c.ackAt - c.createdAt);
      if (this.metrics.ringMs.length > METRIC_KEEP) this.metrics.ringMs.shift();
      this.relayState(c, [c.invitation.inviterId, c.invitation.inviteeId]);
    }
    return { ok: true as const, call: this.info(c) };
  }

  /** Authoritative Accept: no active state or media until the single-writer call server acknowledges. */
  async accept(callId: unknown, userId: string, connId?: string, platform?: unknown) {
    await this.ensureLink(callId);const c=this.get(callId,userId);const inv=c?.invitation;
    if(!c||!inv||inv.inviteeId!==userId)return {ok:false as const,error:"No such invitation",reason:"unknown"};
    if(c.revokedAt)return {ok:false as const,error:"This call link was revoked",reason:"revoked",call:this.info(c)};
    if(!inv.outcome&&this.now()-inv.createdAt>CALL_RING_TIMEOUT_MS)await this.endRing(c,"missed",inv.inviterId);
    if(inv.outcome&&inv.outcome!=="completed")return {ok:false as const,error:"Invitation ended",reason:"ended",call:this.info(c)};
    if(inv.outcome==="completed"&&inv.answeredAt&&this.now()-inv.answeredAt<=CALL_RING_TIMEOUT_MS&&connId&&inv.answeredConn&&inv.answeredConn!==connId&&c.conns.get(userId)?.has(inv.answeredConn))
      return {ok:false as const,error:"Answered on another device",reason:"answered_elsewhere",call:this.info(c)};
    if(inv.outcome!=="completed"){
      const ringTo=this.roleOf(c,userId);const r=await this.eventGate("call:accept",c.id,{invitationId:inv.id,ringTo});this.absorb(c,r);
      if(c.revokedAt)return {ok:false as const,error:"This call link was revoked",reason:"revoked",call:this.info(c)};
      if(r.status!==200)return {ok:false as const,error:"Couldn't answer yet. Try again.",reason:"calling_unavailable",call:this.info(c)};
      if(c.invitation?.id!==inv.id)return {ok:false as const,error:"Invitation ended",reason:"ended",call:this.info(c)};
      // Two devices can await the same relay acknowledgement. The first continuation owns the answer; a later one
      // must not overwrite answeredConn or join a second media leg for this invitation.
      if(inv.outcome==="completed"&&inv.answeredConn&&inv.answeredConn!==connId)
        return {ok:false as const,error:"Answered on another device",reason:"answered_elsewhere",call:this.info(c)};
      if(inv.outcome)return {ok:false as const,error:"Invitation ended",reason:"ended",call:this.info(c)};
      inv.answeredAt=this.now();inv.answeredConn=connId??null;inv.outcome="completed";
      if(platform==="ios"||platform==="android"||platform==="web")inv.platform=platform;
      c.answeredAt=inv.answeredAt;c.outcome="completed";c.endedAt=null;
      if(c.timer)clearTimeout(c.timer);c.timer=null;
      if(c.pushed)this.d.push?.cancel(inv.inviteeId,c.id,"answered",inv.id);
    }
    if(c.link){const allowed=this.linkAllowed(c,userId);if(!allowed.ok)return allowed;const role=this.assignSlot(c,userId);if(!role)return {ok:false as const,error:"This call is full (2 people max right now)",reason:"room_full",call:this.info(c)};c.slots.set(userId,role);}
    const wasJoined=!!c.link?.joined.has(userId);
    this.live.set(userId,c.id);this.bind(c,userId,connId);c.link?.joined.add(userId);c.phase=c.link?(c.link.joined.size===2?"active":"calling"):"active";
    if(c.link?.joined.size===2&&!wasJoined){c.sessionSeq++;c.answeredAt??=this.now();c.outcome="completed";c.endedAt=null;c.link.hadPair=true;c.link.durationPosted=false;}
    this.postRoom(c,"completed");this.relayState(c,[...c.link?.joined??[c.callerId,c.calleeId]]);
    c.tokens.delete(userId);return {ok:true as const,call:this.info(c),media:await this.media(c,userId)};
  }

  /** Declining an unanswered ring terminates its pre-seeded link; established-call leaving remains occupancy-only. */
  async decline(callId: unknown, userId: string, invitationId?: string) {
    const c=this.get(callId,userId);const inv=c?.invitation;
    if(!c||!inv||inv.inviteeId!==userId)return {ok:false as const,error:"No such invitation"};
    if(invitationId&&invitationId!==inv.id)return {ok:false as const,error:"Invitation ended"};
    if(inv.outcome)return {ok:true as const,call:this.info(c)};
    if(c.link?.joined.has(userId))return this.leaveLink(c,userId);
    await this.endRing(c,"declined",userId);return {ok:true as const,call:this.info(c)};
  }

  private roomUrl(id:string){const o=this.d.publicOrigin ?? "https://openlounge.app";return isCallSlug(id)?`${o}/r/${id}`:`${o}/call/${id}`;}
  /** A posted unique room (middle ➕): its id is a fresh 3-4-3 code, never the pair's canonical room. */
  private isPost(c:CallRec){return isCallSlug(c.id);}

  private postRoom(c:CallRec,outcome:CallOutcome="pending",inviterId?:string,inviteeId?:string,fresh=false){
    const inv=c.invitation;const from=inviterId??inv?.inviterId??c.callerId;const to=inviteeId??inv?.inviteeId??(from===c.callerId?c.calleeId:c.callerId);
    // Completed room bubbles use session timestamps; an earlier missed invitation must not truncate a later session.
    const answered=outcome==="completed"?c.answeredAt:(inv?.answeredAt??c.answeredAt);
    const ended=outcome==="completed"?(c.endedAt??this.now()):(inv?.endedAt??this.now());
    this.d.appendCallMessage({id:c.id,callerId:from,video:c.everVideo,outcome,durationSec:answered&&outcome==="completed"&&!(c.link&&c.link.joined.size>0)?Math.max(0,Math.round((ended-answered)/1000)):0, // t6349u: a live room (someone still in) has no final duration yet
      
      url:this.roomUrl(c.id),...(inv?{invitationId:inv.id,invitationStartedAt:inv.createdAt,...(inv.endedAt?{invitationEndedAt:inv.endedAt}:{})}:{}),
      ...(c.revokedAt?{roomRevoked:true,...(inv?.outcome&&inv.outcome!=="completed"?{ringTerminated:true}:{})}:{})},to,fresh?{fresh:true}:undefined);
  }

  private async resolvePair(creatorId:string,peerId:string):Promise<CallLinkRow>{
    const key=[creatorId,peerId].sort().join(":");
    const pending=this.pairPending.get(key);if(pending)return pending;
    const p=Promise.resolve().then(async()=>{
      // The production resolver locks both user rows in one transaction, then returns the live canonical row or inserts
      // its replacement. The per-pair promise also serializes save/load-only development stores within this process.
      if(this.d.linkStore?.resolve){const row=await this.d.linkStore.resolve(creatorId,peerId,this.now());this.pairRooms.set(key,row);return row;}
      const old=this.pairRooms.get(key);if(old&&!old.revokedAt)return old;
      const row:CallLinkRow={id:randomUUID(),callerId:creatorId,calleeId:peerId,createdAt:this.now(),ownerId:creatorId,pairKey:key,canonicalId:null,revokedAt:null,revokedBy:null};
      // Atomic stores persist inside resolve(). Save/load-only stores (including restart tests) need this explicit write.
      await this.d.linkStore?.save?.(row);this.pairRooms.set(key,row);return row;
    }).finally(()=>this.pairPending.delete(key));
    this.pairPending.set(key,p);return p;
  }

  // COS-120 fix 4: a posted /r/ code is its own room; an ended session leaves it rejoinable (links are always alive).
  // Only a revocation makes it dead. Pair rooms and ring calls are unchanged.
  private deadLink(c:CallRec){return !!c.revokedAt||(c.phase==="ended"&&!(c.link&&this.isPost(c)));}
  private ownerRevoked(c:CallRec){return !!c.revokedAt&&c.revokeReason==="owner";}

  /** Live revocation check at resolution (Donny t6288u): the current call_links row decides, never only the cached or
   *  boot-time copy. A row revoked elsewhere (another instance, an operator) is adopted before access is decided.
   *  Store errors keep the cached state; registration and media stay the fail-closed boundaries. */
  private async liveRevocation(callId:unknown){
    if(typeof callId!=="string"||!this.d.linkStore)return;
    let row:CallLinkRow|undefined;try{[row]=await this.d.linkStore.load(callId);}catch{return;}
    if(!row?.revokedAt)return;
    const c=this.calls.get(row.id);if(!c||c.revokedAt)return;
    c.revokedAt=row.revokedAt;c.revokedBy=row.revokedBy??null;c.revokeReason=row.revokeReason??null;
    if(this.pairRooms.get(c.pairKey)?.id===c.id)this.pairRooms.delete(c.pairKey);
  }

  private revokedResult(c:CallRec){return {ok:false as const,error:"This call link was revoked",reason:"revoked",call:this.info(c)};}

  /** A dead URL is recoverable only by a signed-in member of its pair. Never install a global alias to the replacement:
   *  an outside holder of the revoked capability must keep seeing that room as revoked. */
  private async recoverPairLink(c:CallRec,userId:string):Promise<CallRec|null>{
    if(!c.link||(userId!==c.callerId&&userId!==c.calleeId)||!this.deadLink(c))return c;
    if(this.ownerRevoked(c))return null; // a deliberate owner revocation is final, pair members included (Donny t6288u)
    if(this.isPost(c))return null; // a posted code never re-points to the pair's canonical room
    const peerId=userId===c.callerId?c.calleeId:c.callerId;
    const row=await this.resolvePair(userId,peerId);if(row.revokedAt)return null;
    const current=this.adoptLink(row);return current&&!this.deadLink(current)?current:null;
  }

  /** Resolve + durably save + register + post one canonical bubble. Ringing happens only when someone enters. */
  async createLink(creatorId: string, peerId: string, video=true, opts: { post?: boolean } = {}): Promise<{ ok: true; call: CallInfo; url: string } | { ok: false; error: string; reason?: string }> {
    const pol = this.d.policy(creatorId, peerId);
    if (!pol.ok) return { ok: false, error: pol.error, reason: pol.reason };
    if (this.limited(creatorId)) return { ok: false, error: "Slow down a little. Try again in a few minutes.", reason: "rate" };
    if (opts.post === true) return this.createPostLink(creatorId, peerId, video);
    // Resolve/get-or-create is also the recovery boundary. A revoke racing registration retries the pair lookup; it
    // never turns a dead stored link into a caller-facing error. Other failures retain their original semantics.
    for(let attempt=0;attempt<4;attempt++){
      let row:CallLinkRow;
      try{row=await this.resolvePair(creatorId,peerId);}catch(e){this.d.log?.("call room resolve failed",{err:String((e as Error)?.message??e).slice(0,120)});return {ok:false,error:"Call room unavailable",reason:"persistence_unavailable"};}
      if(row.revokedAt)continue;
      const c=this.adoptLink(row);if(!c)return {ok:false,error:"Calls aren't available right now",reason:"media_unavailable"};
      const result=await this.withJoinLock(c.id,async()=>{
        if(this.deadLink(c))return {ok:false as const,error:"Room changed",reason:"revoked" as const};
        c.video=video;c.everVideo=video;
        const r=await this.eventGate("call:link",c.id);this.absorb(c,r);
        if(this.deadLink(c))return {ok:false as const,error:"Room changed",reason:"revoked" as const};
        if(r.status!==200){this.d.log?.("call link refused",{callId:c.id,status:r.status});return {ok:false as const,error:"Calls aren't available right now",reason:"calling_unavailable" as const};}
        this.postRoom(c,"pending",creatorId,peerId); // canonical room: card updated in place (posts never reach here)
        return {ok:true as const,call:this.info(c),url:this.roomUrl(c.id)};
      });
      if(result.ok||result.reason!=="revoked")return result;
    }
    return {ok:false,error:"Calls aren't available right now",reason:"calling_unavailable"};
  }

  /** Middle ➕ (Donny t6339u/t6341u): EVERY post is a brand-new room with a fresh Meet-style code
   *  (openlounge.app/r/abc-defg-hij), a plain full-URL text message at the end of the DM, and ONE ordinary invite notification
   *  to the peer (in-app when visible, push when not). It never joins the poster, rings, or sends VoIP/CallKit.
   *  Stored as a call_links row whose canonical_id is itself: excluded from the one-live-room-per-pair index and from
   *  the pair resolver, so the header ring's canonical room is untouched; loaded on demand by id. */
  private async createPostLink(creatorId:string,peerId:string,video:boolean):Promise<{ ok: true; call: CallInfo; url: string } | { ok: false; error: string; reason?: string }>{
    const pairKey=[creatorId,peerId].sort().join(":");
    for(let draw=0;draw<6;draw++){
      const id=newCallSlug();
      if(this.calls.has(id)||this.aliases.has(id))continue;
      try{const have=await this.d.linkStore?.load(id);if(have?.length)continue;}
      catch(e){this.d.log?.("call post link lookup failed",{err:String((e as Error)?.message??e).slice(0,120)});return {ok:false,error:"Call room unavailable",reason:"persistence_unavailable"};}
      const row:CallLinkRow={id,callerId:creatorId,calleeId:peerId,createdAt:this.now(),ownerId:creatorId,pairKey,canonicalId:id,revokedAt:null,revokedBy:null};
      try{await this.d.linkStore?.save(row);}
      catch(e){this.d.log?.("call post link save failed",{err:String((e as Error)?.message??e).slice(0,120)});return {ok:false,error:"Call room unavailable",reason:"persistence_unavailable"};}
      const c=this.adoptLink(row);if(!c)return {ok:false,error:"Calls aren't available right now",reason:"media_unavailable"};
      return this.withJoinLock(c.id,async()=>{
        c.video=video;c.everVideo=video;
        const r=await this.eventGate("call:link",c.id);this.absorb(c,r);
        if(r.status!==200){this.d.log?.("call link refused",{callId:c.id,status:r.status});return {ok:false as const,error:"Calls aren't available right now",reason:"calling_unavailable" as const};}
        this.postRoom(c,"pending",creatorId,peerId,true);
        const url=this.roomUrl(c.id);const by=this.d.peer(creatorId)??{id:creatorId,name:"Open Lounge user",color:"#64748B",photoUrl:null};
        this.d.log?.("call link posted",{callId:c.id,by:creatorId,to:peerId});
        this.d.push?.invite?.(peerId,this.info(c),by,url);
        return {ok:true as const,call:this.info(c),url};
      });
    }
    return {ok:false,error:"Calls aren't available right now",reason:"calling_unavailable"};
  }

  private adoptLink(l: CallLinkRow): CallRec | null {
    if(l.requestedId&&l.requestedId!==l.id)this.aliases.set(l.requestedId,l.id);
    if(!l.canonicalId){if(l.revokedAt){if(this.pairRooms.get(l.pairKey)?.id===l.id)this.pairRooms.delete(l.pairKey);}else this.pairRooms.set(l.pairKey,l);}
    const have = this.calls.get(l.id);
    if (have) {if(l.revokedAt){have.revokedAt=l.revokedAt;have.revokedBy=l.revokedBy;have.revokeReason=l.revokeReason??null;}return have;}
    const backend = this.selectBackend({ callerId: l.callerId, calleeId: l.calleeId, video: true, iosNativeVideo: false });
    if (!backend) return null;
    const c: CallRec = {
      id: l.id, callerId: l.callerId, calleeId: l.calleeId, video: true, everVideo: true, phase: "calling",
      createdAt: l.createdAt, ackAt: null, answeredAt: null, endedAt: null, outcome: null, fsm: {}, fsmGeneration: {}, tokens: new Map(), backend,
      timer: null, pushed: false, orphanSince: null, goneSince: new Map(), conns: new Map(),
      link: { joined: new Set(), hadPair:false, durationPosted:false },slots:new Map(),sessionSeq:0,ownerId:l.ownerId,pairKey:l.pairKey,revokedAt:l.revokedAt??null,revokedBy:l.revokedBy??null,revokeReason:l.revokeReason??null,invitation:null,
    };
    this.calls.set(c.id, c);return c;
  }

  async restoreLinks() {
    try {const rows=(await this.d.linkStore?.load())??[];let n=0;for(const l of rows)if(!this.calls.has(l.id)&&this.adoptLink(l))n++;
      this.d.log?.("call links restored",{count:n});return n;
    }catch(e){this.d.log?.("call links restore failed",{err:String((e as Error)?.message??e).slice(0,120)});return 0;}
  }

  private async ensureLink(callId: unknown) {
    if(typeof callId!=="string"||this.calls.has(callId)||this.aliases.has(callId)||!this.d.linkStore)return;
    try{const [l]=await this.d.linkStore.load(callId);if(l)this.adoptLink(l);}catch{/* unknown stays unknown */}
  }

  private roleOf(c:CallRec,userId:string):"caller"|"callee"{return c.slots.get(userId)??(userId===c.callerId?"caller":"callee");}

  private async ring(c:CallRec,inviterId:string,inviteeId:string):Promise<boolean>{
    if(this.busyReason(inviteeId)&&this.live.get(inviteeId)!==c.id)return false;
    const previous=c.invitation;
    const now=this.now();const inv:InvitationRec={id:randomUUID(),inviterId,inviteeId,createdAt:now,answeredAt:null,endedAt:null,outcome:null,answeredConn:null};
    c.invitation=inv;c.sessionSeq++;c.outcome=null;c.endedAt=null;c.answeredAt=null;c.ackAt=null;c.phase="calling";c.pushed=false;c.everVideo=c.video;
    c.quality=undefined;c.audioAt=null; // telemetry belongs to this invitation, not earlier uses of the durable room
    if(c.timer)clearTimeout(c.timer);c.timer=setTimeout(()=>this.timeout(c.id,inv.id),CALL_RING_TIMEOUT_MS);c.timer.unref?.();
    const ringTo=this.roleOf(c,inviteeId);
    let r=await this.eventGate("call:start",c.id,{invitationId:inv.id,ringTo});
    if(r.status===409&&previous?.id&&previous.id!==inv.id){
      // An accepted invitee that never reached media leaves olcall unfinished for up to 60 s. Close exactly that
      // generation once, then retry the successor once; a delayed old snapshot is never absorbed into this ring.
      await this.eventGate("call:hangup",c.id,{invitationId:previous.id,ringTo:this.roleOf(c,previous.inviteeId)});
      r=await this.eventGate("call:start",c.id,{invitationId:inv.id,ringTo});
    }
    if(r.status===200)this.absorb(c,r,inv.id,true);
    if(c.invitation?.id!==inv.id||inv.outcome||c.revokedAt)return false;
    if(r.status!==200||r.legs[ringTo]?.state!=="ringing"){
      inv.outcome="failed";inv.endedAt=this.now();c.outcome="failed";c.endedAt=inv.endedAt;this.postRoom(c,"failed");return false;
    }
    const info=this.info(c);this.d.emitUser(inviteeId,"call:incoming",{call:info,media:null});
    this.relayState(c,[inviterId,inviteeId]);
    if(!this.d.isForeground(inviteeId)&&this.d.push){c.pushed=true;this.d.push.incoming(inviteeId,info);this.armRepush(c,info);}
    else if(this.d.push){
      // A foreground socket can still be a dead WebView. If no device acknowledges the generation, fall back to one
      // ordinary push; Ack, Accept, terminal transitions, and successor invitations all invalidate this timer.
      const fallback=setTimeout(()=>{
        if(c.invitation?.id!==inv.id||inv.outcome||c.phase!=="calling"||c.pushed||!this.d.push)return;
        c.pushed=true;this.d.log?.("call ack fallback push",{callId:c.id,invitationId:inv.id});
        (this.d.push.repush??this.d.push.incoming)(inviteeId,this.info(c));
      },CALL_ACK_FALLBACK_MS);fallback.unref?.();
    }
    this.postRoom(c,"pending");return true;
  }

  /** Full media join/rejoin: durable registration must succeed and credentials are always freshly minted.
   *  Ordinary link entry never rings. ringPeer is set only by the DM header video-icon action. */
  async joinLink(callId: unknown, userId: string, connId?: string, platform?: unknown, video=true, ringPeer=false) {
    for(let attempt=0;attempt<4;attempt++){
      await this.ensureLink(callId);await this.liveRevocation(callId);let room=this.get(callId,userId);
      if(room?.link&&this.ownerRevoked(room))return this.revokedResult(room);
      if(room?.link&&this.deadLink(room)){
        try{room=await this.recoverPairLink(room,userId)??null;}catch(e){this.d.log?.("call room recovery failed",{err:String((e as Error)?.message??e).slice(0,120)});return {ok:false as const,error:"Call room unavailable",reason:"persistence_unavailable"};}
      }
      if(!room||!room.link)return {ok:false as const,error:"This call isn't available",reason:"unknown"};
      const result=await this.withJoinLock(room.id,()=>this.joinLinkLocked(room!,userId,connId,platform,video,ringPeer));
      // A pair member's old URL follows only that member to the current room. Non-members never cross this boundary.
      if(result.ok||result.reason!=="revoked"||(userId!==room.callerId&&userId!==room.calleeId))return result;
    }
    return {ok:false as const,error:"Calls aren't available right now",reason:"calling_unavailable"};
  }

  /** Pair members retain their fixed relay roles. A holder outside the pair may borrow only a slot whose owner is out. */
  private assignSlot(c:CallRec,userId:string):"caller"|"callee"|null{
    const link=c.link;if(!link)return null;
    if(link.joined.has(userId))return this.roleOf(c,userId);
    if(link.joined.size>=2)return null;
    const wanted:"caller"|"callee"|null=userId===c.callerId?"caller":userId===c.calleeId?"callee":null;
    const occupied=(role:"caller"|"callee")=>[...link.joined].some(u=>this.roleOf(c,u)===role);
    if(wanted)return occupied(wanted)?null:wanted;
    // Prefer the callee slot for an outside holder when both owners are absent; either borrowed slot remains revocable
    // on the next full-room check, and pair owners always retain their fixed role.
    for(const role of ["callee","caller"] as const){const owner=role==="caller"?c.callerId:c.calleeId;if(!link.joined.has(owner)&&!occupied(role))return role;}
    return null;
  }

  private async joinLinkLocked(c:CallRec,userId:string,connId?:string,platform?:unknown,video=true,ringPeer=false){
    const link=c.link;if(!link)return {ok:false as const,error:"This call isn't available",reason:"unknown"};
    if(c.revokedAt)return {ok:false as const,error:"This call link was revoked",reason:"revoked",call:this.info(c)};
    const allowed=this.linkAllowed(c,userId);if(!allowed.ok)return allowed;
    const current=c.invitation;
    if(current?.inviteeId===userId&&current.outcome==="completed"&&current.answeredAt&&this.now()-current.answeredAt<=CALL_RING_TIMEOUT_MS&&current.answeredConn&&connId&&current.answeredConn!==connId&&c.conns.get(userId)?.has(current.answeredConn))
      return {ok:false as const,error:"Answered on another device",reason:"answered_elsewhere",call:this.info(c)};
    const mine=this.live.get(userId);if(mine&&mine!==c.id&&this.busyReason(userId))return {ok:false as const,error:"You're already in a call",reason:"self_busy"};
    if(this.d.inRoom(userId))return {ok:false as const,error:"Leave the room you're in to join the call",reason:"self_busy"};
    const registered=await this.eventGate("call:link",c.id);
    if(c.revokedAt)return {ok:false as const,error:"This call link was revoked",reason:"revoked",call:this.info(c)};
    if(registered.status!==200)return {ok:false as const,error:"Call room unavailable",reason:"calling_unavailable"};
    // Donny t6288u: an Accept that never reached media is a dismissed ring. The call server's current leg (returned by
    // this registration) is authoritative: still Answering after the grace means no media leg ever joined. Clear that
    // invitation and the never-present occupancy before admission, so it is neither counted as present nor as a pair.
    const other=userId===c.callerId?c.calleeId:userId===c.calleeId?c.callerId:null;
    if(other&&this.staleAcceptedOccupant(c,other,registered)){
      await this.endAcceptedWithoutMedia(c,other,true);
      this.releaseLinkOccupant(c,other,true);
      this.d.log?.("call accepted without media cleared",{callId:c.id,who:this.roleOf(c,other)});
    }
    // Re-registration is not a lifecycle transition and must not overwrite the peer's current relay snapshot.
    const role=this.assignSlot(c,userId);
    if(!role)return {ok:false as const,error:"This call is full (2 people max right now)",reason:"room_full",call:this.info(c)};
    c.slots.set(userId,role);

    // A live invitee's link tap is Accept. Notify the single-writer relay, but never make room admission depend on
    // that notification: registration above is the only fail-closed join boundary.
    const answering=c.invitation&&!c.invitation.outcome&&c.invitation.inviteeId===userId?c.invitation:null;
    if(answering){
      const accepted=await this.eventGate("call:accept",c.id,{invitationId:answering.id,ringTo:role});this.absorb(c,accepted);
      if(c.invitation?.id===answering.id&&!answering.outcome){
        answering.answeredAt=this.now();answering.answeredConn=connId??null;answering.outcome="completed";
        if(platform==="ios"||platform==="android"||platform==="web")answering.platform=platform;
        c.answeredAt=answering.answeredAt;c.outcome="completed";c.endedAt=null;
        if(c.timer)clearTimeout(c.timer);c.timer=null;
        if(c.pushed)this.d.push?.cancel(answering.inviteeId,c.id,"answered",answering.id);
      }
    }
    const wasJoined=link.joined.has(userId);
    this.live.set(userId,c.id);this.bind(c,userId,connId);link.joined.add(userId);
    c.video=video;c.everVideo=video;c.phase=link.joined.size===2?"active":"calling";
    if(link.joined.size===2&&!wasJoined){
      c.sessionSeq++;c.answeredAt=answering?.answeredAt??this.now();c.outcome="completed";c.endedAt=null;
      link.hadPair=true;link.durationPosted=false;
    }
    this.postRoom(c,c.invitation?.outcome??(link.joined.size===2?"completed":"pending"));
    // Donny t6333u-t6335u: entering the pair's canonical room never notifies the other person. Posted unique rooms
    // (t6339u-t6341u) do: the other pair member gets an in-app "X joined" notice (call:joined, which also plays the
    // join chime) and, when backgrounded, an ordinary push. Never a ring, VoIP push or incoming-call screen.
    if(this.isPost(c)&&!wasJoined&&(userId===c.callerId||userId===c.calleeId)){
      const other=userId===c.callerId?c.calleeId:c.callerId;const at=this.now();
      const by=this.d.peer(userId)??{id:userId,name:"Open Lounge user",color:"#64748B",photoUrl:null};
      this.d.emitUser(other,"call:joined",{callId:c.id,by:userId,name:by.name,at,url:this.roomUrl(c.id),inRoom:link.joined.has(other)});
      if(!this.d.isForeground(other))this.d.push?.joined?.(other,this.info(c),by,at);
    }
    for(const other of link.joined)if(other!==userId)this.d.emitUser(other,"call:peer",{callId:c.id,userId,online:true});
    c.tokens.delete(userId); // no cached credential on a full join/rejoin
    const media=await this.media(c,userId);
    // Only the explicit header video-icon request may notify the pair peer. Persistent-link admission, including
    // middle-row, chat-bubble and shared-URL entry, ends here without an invitation, ring, push or busy notice.
    // Ringing remains layered on an admitted join and its delivery never changes the joiner's session.
    let ringFailed=false;
    if(ringPeer&&(userId===c.callerId||userId===c.calleeId)){
      const other=userId===c.callerId?c.calleeId:c.callerId;
      const otherHere=link.joined.has(other)&&this.live.get(other)===c.id;
      if(!otherHere&&(!c.invitation||!!c.invitation.outcome||c.invitation.inviteeId!==other)){
        const peerBusy=this.busyReason(other);
        if(peerBusy&&this.live.get(other)!==c.id){this.d.log?.("call busy",{callId:c.id,userId:other,reason:peerBusy.why});this.postRoom(c,"busy",userId,other);}
        else{
          try{ringFailed=!(await this.ring(c,userId,other));if(ringFailed)this.d.log?.("call notify not delivered",{callId:c.id,userId:other});}
          catch(e){ringFailed=true;this.d.log?.("call notify failed",{callId:c.id,err:String((e as Error)?.message??e).slice(0,120)});}
        }
      }
    }
    return {ok:true as const,call:this.info(c),media,...(ringFailed?{ringFailed:true,reason:"ring_failed",error:"Couldn't ring the other person"}:{})};
  }

  private async eventGate(event: OlcallEvent, callId: string, meta:OlcallEventMeta={}): Promise<OlcallFireResult> {
    const none: OlcallFireResult = { status: 0, legs: {} };let t: ReturnType<typeof setTimeout> | undefined;
    // Standalone service tests may omit the relay hook entirely (relayState has the same explicit unit-test mode).
    // Production always wires olcallEvent; an unconfigured/unreachable configured relay still fails closed below.
    if(!this.d.olcallEvent){
      const state:OlcallLegSnapshot["state"]=event==="call:link"?"idle":event==="call:start"?"ringing":event==="call:accept"?"answering":"terminal";
      return {status:200,legs:{caller:{callId,leg:"caller",state,seq:1},callee:{callId,leg:"callee",state,seq:1}}};
    }
    try{const p=this.d.olcallEvent(event,callId,meta);if(!p)return none;
      return await Promise.race([p.catch(()=>none),new Promise<OlcallFireResult>((res)=>{t=setTimeout(()=>res(none),OLCALL_EVENT_TIMEOUT_MS);})]);
    }catch{return none;}finally{if(t)clearTimeout(t);}
  }

  async revoke(callId:unknown,userId:string){
    await this.ensureLink(callId);const c=this.get(callId,userId);
    if(!c||!c.link)return {ok:false as const,error:"This call isn't available",reason:"unknown"};
    if(c.ownerId!==userId)return {ok:false as const,error:"Only the link owner can revoke it",reason:"forbidden"};
    return this.withJoinLock(c.id,async()=>{
      if(c.revokedAt)return {ok:false as const,error:"This call link was already revoked or is unavailable",reason:"revoked"};
      const row=await this.d.linkStore?.revoke?.(c.id,userId,this.now());
      if(this.d.linkStore?.revoke&&!row)return {ok:false as const,error:"This call link was already revoked or is unavailable",reason:"revoked"};
      c.revokedAt=row?.revokedAt??this.now();c.revokedBy=userId;c.revokeReason="owner";c.phase="ended";c.outcome="cancelled";c.endedAt=c.revokedAt;
      if(this.pairRooms.get(c.pairKey)?.id===c.id)this.pairRooms.delete(c.pairKey);
      if(c.timer)clearTimeout(c.timer);c.timer=null;c.tokens.clear();
      const occupants=[...new Set([...c.link!.joined,c.callerId,c.calleeId])];c.link!.joined.clear();c.slots.clear();
      for(const u of occupants){if(this.live.get(u)===c.id)this.live.delete(u);c.conns.delete(u);}
      this.fireAndRelay(c,"call:end",occupants,{reason:"revoked",invitationId:c.invitation?.id??null,sessionSeq:c.sessionSeq});c.backend.close(c.id);this.postRoom(c,"cancelled");
      return {ok:true as const,call:this.info(c)};
    });
  }

  /** Cancelling an unanswered ring ends only its invitation; leaving a room releases only this occupant. */
  async hangup(callId: unknown, userId: string) {
    const c=this.get(callId,userId);if(!c)return {ok:false as const,error:"No such call"};
    if(c.revokedAt)return {ok:true as const,call:this.info(c)};
    const inv=c.invitation;
    if(inv&&!inv.outcome&&!c.link?.joined.has(userId)&&(inv.inviterId===userId||inv.inviteeId===userId)){
      await this.endRing(c,inv.inviterId===userId?"cancelled":"declined",userId);return {ok:true as const,call:this.info(c)};
    }
    if(c.link){
      if(!c.link.joined.has(userId)&&userId!==c.callerId&&userId!==c.calleeId)return {ok:false as const,error:"No such call"};
      return this.leaveLink(c,userId);
    }
    if(c.phase==="active")this.finish(c,"completed",{by:userId});else this.finish(c,userId===c.callerId?"cancelled":"declined");
    return {ok:true as const,call:this.info(c)};
  }

  private reportFinishedInvitation(c:CallRec){
    const inv=c.invitation;if(!inv||inv.outcome!=="completed"||inv.qualityReported)return;
    inv.qualityReported=true;const duration=c.answeredAt&&c.endedAt?Math.max(0,Math.round((c.endedAt-c.answeredAt)/1000)):0;
    try{this.reportQuality(c,duration);}catch{/* telemetry only */}
  }

  /** Occupant admitted only by Accept whose call-server leg (fresh registration snapshot) never left Answering. */
  private staleAcceptedOccupant(c:CallRec,userId:string,registered:OlcallFireResult){
    const inv=c.invitation;const link=c.link;
    if(!this.d.olcallEvent||!link||!link.joined.has(userId)||!inv||inv.inviteeId!==userId||!inv.answeredAt||inv.outcome!=="completed")return false;
    if(this.now()-inv.answeredAt<ACCEPT_MEDIA_GRACE_MS)return false; // a real answer is still opening its media leg
    return registered.legs[this.roleOf(c,userId)]?.state==="answering";
  }

  /** An accepted callee that is still Answering in olcall never reached media. Leaving must finish that exact invitation. */
  private acceptedWithoutMedia(c:CallRec,userId:string){
    const inv=c.invitation;const role=this.roleOf(c,userId);
    // Standalone service tests intentionally have no relay. Their synthetic Accept is already a media join.
    return this.d.olcallEvent&&inv&&inv.inviteeId===userId&&inv.answeredAt&&!inv.relayEnded&&c.fsmGeneration[role]===inv.id&&c.fsm[role]?.state==="answering"?inv:null;
  }

  private async endAcceptedWithoutMedia(c:CallRec,userId:string,verified=false){
    // verified: the caller already proved Answering from a fresh call-server snapshot (the cache may be stale).
    const inv=verified?c.invitation:this.acceptedWithoutMedia(c,userId);if(!inv||inv.relayEnded)return;
    const role=this.roleOf(c,userId);inv.relayEnded=true;
    const r=await this.eventGate("call:hangup",c.id,{invitationId:inv.id,ringTo:role});
    if(c.invitation?.id===inv.id){
      this.absorb(c,r,inv.id);
      this.relayState(c,[inv.inviterId,inv.inviteeId],{invitationId:inv.id,sessionSeq:c.sessionSeq,invitationOnly:true});
    }
  }

  private releaseLinkOccupant(c:CallRec,userId:string,neverPresent=false){
    const link=c.link;if(!link||!link.joined.has(userId))return;
    if(this.acceptedWithoutMedia(c,userId))void this.endAcceptedWithoutMedia(c,userId).catch(e=>this.logRingEnd(c,e));
    const role=this.roleOf(c,userId);
    link.joined.delete(userId);c.conns.delete(userId);c.goneSince.delete(userId);c.tokens.delete(userId);c.slots.delete(userId);c.detachedNotified?.delete(userId);c.detachedSince?.delete(userId);
    if(this.live.get(userId)===c.id)this.live.delete(userId);
    // A never-present occupant (Accept without media) had no call: the peer still sees it leave, but no duration is posted.
    for(const other of link.joined)this.d.emitUser(other,"call:peer",{callId:c.id,userId,online:false,left:true});
    c.phase=link.joined.size===2?"active":"calling";
    // Donny t6349u room lifetime (Meet/Daily-style): one person leaving never closes the room — the other stays
    // connected and the leaver can rejoin from the card (still "Join"). The session closes (its completed card with the
    // duration) only once both members have left.
    if(!neverPresent&&link.joined.size===0&&link.hadPair&&!link.durationPosted){
      link.durationPosted=true;c.endedAt=this.now();
      this.postRoom(c,"completed");this.reportFinishedInvitation(c);
    }
    this.d.log?.("call link occupancy released",{callId:c.id,who:role});
  }

  private async leaveLink(c:CallRec,userId:string){
    const inv=c.invitation;
    if(inv&&!inv.outcome&&(inv.inviterId===userId||inv.inviteeId===userId))
      await this.endRing(c,inv.inviterId===userId?"cancelled":"declined",userId);
    if(this.acceptedWithoutMedia(c,userId))await this.endAcceptedWithoutMedia(c,userId);
    this.releaseLinkOccupant(c,userId);
    this.d.log?.("call link left",{callId:c.id,userId});
    return {ok:true as const,call:this.info(c)};
  }

  /** Ring endings are deliberately memory-only invitation transitions; only revoke() writes revoked_at. */
  private async endRing(c:CallRec,outcome:CallOutcome,userId:string){this.finishInvitation(c,outcome,userId);}

  private logRingEnd(c:CallRec,e:unknown){this.d.log?.("call ring end failed",{callId:c.id,err:String((e as Error)?.message??e).slice(0,120)});}

  private finishInvitation(c:CallRec,outcome:CallOutcome,_userId?:string){
    const inv=c.invitation;if(!inv||inv.outcome)return;
    inv.outcome=outcome;inv.endedAt=this.now();inv.relayEnded=true;c.outcome=outcome;c.endedAt=inv.endedAt;
    if(c.timer)clearTimeout(c.timer);c.timer=null;
    if(c.link)c.phase=c.link.joined.size===2?"active":"calling";
    if(c.pushed)this.d.push?.cancel(inv.inviteeId,c.id,outcome==="missed"?"timeout":"cancelled",inv.id);
    const ev:OlcallEvent=outcome==="declined"?"call:decline":outcome==="missed"?"call:timeout":"call:hangup";
    this.fireAndRelay(c,ev,[inv.inviterId,inv.inviteeId],{invitationId:inv.id,sessionSeq:c.sessionSeq,invitationOnly:true});
    this.postRoom(c,outcome);
  }

  /** Who is in a link's live room right now (read-only; the link join screen polls it). */
  room(callId: unknown, userId: string) {
    const c = this.get(callId, userId);
    if (!c || !c.link || c.phase === "ended") return { ok: false as const };
    const allowed=this.linkAllowed(c,userId);if(!allowed.ok)return {ok:false as const,error:allowed.error,reason:allowed.reason};
    const here = [...c.link.joined].filter((u) => this.live.get(u) === c.id && !!c.conns.get(u)?.size);
    return { ok: true as const, here };
  }

  /** Mid-call camera on/off ("upgrade to video"): relayed to the other side. */
  setVideo(callId: unknown, userId: string, on: boolean) {
    const c = this.get(callId, userId);
    if (!c || c.phase === "ended") return { ok: false as const, error: "No such call" };
    if (on) {
      c.video = true;
      c.everVideo = true;
    }
    const other = userId === c.callerId ? c.calleeId : c.callerId;
    this.d.emitUser(other, "call:video", { callId: c.id, from: userId, on: !!on });
    return { ok: true as const };
  }

  async get_(callId: unknown, userId: string, connId?: string, forceFreshMedia = false) {
    for(let attempt=0;attempt<4;attempt++){
      await this.ensureLink(callId);await this.liveRevocation(callId);let c=this.get(callId,userId);
      if(c?.link&&this.ownerRevoked(c))return this.revokedResult(c);
      if(c?.link&&this.deadLink(c)){
        try{c=await this.recoverPairLink(c,userId)??null;}catch(e){this.d.log?.("call room recovery failed",{err:String((e as Error)?.message??e).slice(0,120)});return {ok:false as const,error:"Call room unavailable",reason:"persistence_unavailable"};}
      }
      if (!c) return { ok: false as const, error: "This call isn't available", reason: "unknown" };
      if(this.deadLink(c))return {ok:false as const,error:"This call link was revoked",reason:"revoked",call:this.info(c)};
      if(c.link){const allowed=this.linkAllowed(c,userId);if(!allowed.ok)return allowed;}
      const fresh=!!c.link&&!!connId&&!c.conns.get(userId)?.has(connId);
      this.bind(c, userId, connId);
      if(fresh||(c.link&&forceFreshMedia))c.tokens.delete(userId);
      return { ok: true as const, call: this.info(c), media: c.phase === "ended" ? null : await this.media(c, userId) };
    }
    return {ok:false as const,error:"Calls aren't available right now",reason:"calling_unavailable"};
  }

  /** client-measured accept → first remote audio (ms) */
  metric(callId: unknown, userId: string, acceptToAudioMs: unknown) {
    const c = this.get(callId, userId);
    const v = Number(acceptToAudioMs);
    if (!c || !Number.isFinite(v) || v <= 0 || v > 60_000) return { ok: false as const };
    c.audioAt ??= this.now();
    this.metrics.acceptToAudioMs.push(Math.round(v));
    if (this.metrics.acceptToAudioMs.length > METRIC_KEEP) this.metrics.acceptToAudioMs.shift();
    this.d.log?.("call metric", { callId: c.id, acceptToAudioMs: Math.round(v), role: userId === c.calleeId ? "callee" : "caller" });
    return { ok: true as const };
  }

  /**
   * Server-side quality verification (no reliance on user reports): the clients already send an audio-levels report every
   * 5 s during a connected call (call:diag). Keep the numbers per participant; finish() turns them into a per-call
   * verdict + summary line ("call quality") and /metrics counters. Never affects the call itself.
   */
  qualitySample(callId: unknown, userId: string, r: Record<string, unknown>) {
    const c = this.get(callId, userId);
    // A holder may resolve a durable link, but only a joined occupant may contribute telemetry to its active session.
    if (!c || c.phase !== "active" || (c.link && !c.link.joined.has(userId))) return false;
    const n = (x: unknown) => {
      if (x === "" || x === null || x === undefined) return null;
      const v = Number(x);
      return Number.isFinite(v) && v >= 0 && v < 100_000 ? v : null;
    };
    const sample: QualitySample = { inKbps: n(r.inKbps), outKbps: n(r.outKbps), concealPct: n(r.concealPct) };
    if (sample.inKbps === null && sample.outKbps === null) return false;
    c.quality ??= new Map();
    const arr = c.quality.get(userId) ?? [];
    arr.push(sample);
    if (arr.length > QUALITY_MAX_SAMPLES) arr.shift();
    c.quality.set(userId, arr);
    return true;
  }

  /** summary of what one participant RECEIVED (null = no reports from them) */
  private static summarize(arr: QualitySample[] | undefined) {
    const vals = (k: keyof QualitySample) => (arr ?? []).map((x) => x[k]).filter((v): v is number => v !== null);
    const med = (a: number[]) => (a.length ? [...a].sort((x, y) => x - y)[Math.floor(a.length / 2)] : null);
    const inK = vals("inKbps");
    if (!arr?.length) return null;
    const silent = inK.filter((v) => v < QUALITY_SILENT_KBPS).length;
    return {
      samples: arr.length,
      inKbpsMedian: med(inK),
      outKbpsMedian: med(vals("outKbps")),
      concealPctMedian: med(vals("concealPct")),
      silentInPct: inK.length ? Math.round((silent / inK.length) * 100) : null,
      hears: inK.length ? (med(inK) ?? 0) >= QUALITY_SILENT_KBPS : null,
    };
  }

  /** verdict for a finished call from both sides' reports */
  static qualityOf(caller: ReturnType<typeof CallService.summarize>, callee: ReturnType<typeof CallService.summarize>): QualityVerdict {
    const h = [caller?.hears, callee?.hears].filter((x): x is boolean => typeof x === "boolean");
    if (!h.length) return "no-data";
    if (h.length === 2) return h[0] && h[1] ? "two-way" : h[0] || h[1] ? "one-way" : "no-audio";
    return h[0] ? "two-way" : "one-way"; // only one side reported: its own direction decides
  }

  private reportQuality(c: CallRec, durationSec: number) {
    if (!c.answeredAt) return;
    const caller = CallService.summarize(c.quality?.get(c.callerId));
    const callee = CallService.summarize(c.quality?.get(c.calleeId));
    // no reports at all from a very short call is expected (first report is at 5 s): don't count it as a failure
    if (!caller && !callee && durationSec < 10) return;
    const verdict = CallService.qualityOf(caller, callee);
    this.verdicts[verdict]++;
    this.d.log?.("call quality", { callId: c.id, verdict, durationSec, caller, callee, backend: c.backend.provider });
  }

  stats() {
    const pct = (a: number[], p: number) => {
      if (!a.length) return null;
      const s = [...a].sort((x, y) => x - y);
      return s[Math.min(s.length - 1, Math.floor((p / 100) * s.length))];
    };
    const a = this.metrics.acceptToAudioMs;
    return {
      live: [...this.calls.values()].filter((c) => c.phase !== "ended").length,
      acceptToAudio: { n: a.length, p50: pct(a, 50), p95: pct(a, 95) },
      ringAck: { n: this.metrics.ringMs.length, p50: pct(this.metrics.ringMs, 50) },
      quality: { ...this.verdicts },
    };
  }

  private timeout(callId: string, invitationId?: string) {
    const c = this.calls.get(callId);const inv=c?.invitation;
    if(c&&inv&&!inv.outcome&&(!invitationId||inv.id===invitationId)){
      this.d.log?.("call ring timeout",{callId:c.id,invitationId:inv.id,calleeSockets:this.d.connCount?.(inv.inviteeId)??null});
      if(c.link)void this.endRing(c,"missed",inv.inviterId).catch(e=>this.logRingEnd(c,e));else this.finish(c,"missed");
    }
  }

  private finish(c: CallRec, outcome: CallOutcome, opts: { by?: string; silentToCallee?: boolean; reason?: string } = {}) {
    if (c.phase === "ended") return;
    const wasRinging = c.phase !== "active";
    c.phase = "ended";
    c.outcome = outcome;
    c.endedAt = this.now();
    if (c.timer) clearTimeout(c.timer);
    c.timer = null;
    const inv=c.invitation;if(inv){inv.outcome??=outcome;inv.endedAt??=c.endedAt;}
    for (const u of [c.callerId, c.calleeId]) {
      if (this.live.get(u) === c.id) this.live.delete(u);
      if(c.link){c.link.joined.delete(u);c.conns.delete(u);}
    }
    c.tokens.clear(); // the media credential dies with the call: nothing is handed out or re-minted after this
    c.goneSince.clear();c.detachedSince?.clear();c.detachedNotified?.clear();
    const durationSec = c.answeredAt ? Math.max(0, Math.round((c.endedAt - c.answeredAt) / 1000)) : 0;
    // the call server ends its legs first; what it returns is what both sides are told
    const ev: OlcallEvent = outcome === "declined" && wasRinging ? "call:decline" : outcome === "missed" ? "call:timeout"
      : outcome === "cancelled" || (outcome === "completed" && opts.by && !opts.reason) || outcome === "declined" ? "call:hangup" : "call:end";
    if (!opts.silentToCallee) this.fireAndRelay(c, ev, [c.callerId, c.calleeId], { by: opts.by ?? null, ...(opts.reason ? { reason: opts.reason } : {}) });
    else this.fireAndRelay(c, ev, [c.callerId]);
    if (wasRinging && c.pushed) this.d.push?.cancel(c.calleeId, c.id, outcome === "missed" ? "timeout" : "cancelled");
    c.backend.close(c.id);
    if(c.link)this.postRoom(c,outcome);else this.d.appendCallMessage({ id: c.id, callerId: c.callerId, video: c.everVideo, outcome, durationSec }, c.calleeId);
    try {
      if(c.link)this.reportFinishedInvitation(c);else this.reportQuality(c, durationSec);
    } catch {
      /* telemetry only */
    }
    this.d.log?.("call end", { callId: c.id, outcome, durationSec, video: c.everVideo, by: opts.by === c.callerId ? "caller" : opts.by === c.calleeId ? "callee" : (opts.by ?? null), reason: opts.reason ?? null });
  }

  /** Per-occupant presence of a durable room (sweep, presence tick, socket close). Disconnect state is strictly per
   *  occupant: an offline notice at once when every socket is gone or silent, release past the reconnect grace. */
  private linkPresence(c: CallRec, now: number) {
    if (!c.link) return;
    for (const u of [...c.link.joined]) {
      const silent=this.silentFor(u,now); // t6350u: network loss without a socket close
      const attached=(c.conns.get(u)?.size??0)>0&&this.d.isConnected(u)&&!silent;
      if(attached){
        // A silent quick reconnect needs no synthetic recovery event; only answer an offline notice actually sent.
        if(c.detachedNotified?.has(u)){
          this.d.log?.("call peer back",{callId:c.id,who:u});
          for(const other of c.link.joined)if(other!==u)this.d.emitUser(other,"call:peer",{callId:c.id,userId:u,online:true});
        }
        c.goneSince.delete(u);c.detachedNotified?.delete(u);c.detachedSince?.delete(u);continue;
      }
      const first=!c.goneSince.has(u);const gone=c.goneSince.get(u)??now;const elapsed=now-gone;
      const connected=this.d.isConnected(u)&&!silent;c.goneSince.set(u,gone);
      if(((!connected&&first)||elapsed>=CALL_DETACHED_NOTICE_MS)&&!c.detachedNotified?.has(u)){
        (c.detachedNotified??=new Set()).add(u);
        // Round 7 item 5 (t6357u): the link-room offline notice is logged like the 1:1 one (it never was on 153 day)
        this.d.log?.("call peer offline",{callId:c.id,userId:u,link:true,detached:connected,silent:!!silent,elapsedMs:elapsed,...(this.d.lastCloseOf?.(u)??{})});
        for(const other of c.link.joined)if(other!==u)this.d.emitUser(other,"call:peer",{callId:c.id,userId:u,online:false,graceMs:CALL_RECONNECT_GRACE_MS,
          ...(connected?{detached:true}:{})});
      }
      if(elapsed<=CALL_RECONNECT_GRACE_MS)continue;
      this.d.log?.("call lost",{callId:c.id,userId:u,...(this.d.lastCloseOf?.(u)??{})});
      this.releaseLinkOccupant(c,u);
    }
    c.phase=c.link.joined.size===2?"active":"calling";
  }

  private sweep() {
    const now = this.now();
    for (const c of this.calls.values()) {
      if (c.phase === "ended") {
        if (c.endedAt && now - c.endedAt > ENDED_KEEP_MS) this.calls.delete(c.id);
        continue;
      }
      if (c.link) {
        // Invitations expire or cancel when their inviter vanishes; neither transition reaps the durable room.
        const pending=c.invitation;
        if(pending&&!pending.outcome&&now-pending.createdAt>CALL_RING_TIMEOUT_MS)this.timeout(c.id,pending.id);
        if(pending&&!pending.outcome){
          const attached=(c.conns.get(pending.inviterId)?.size??0)>0&&this.d.isConnected(pending.inviterId);
          if(!attached){
            c.orphanSince??=now;
            if(now-c.orphanSince>CALL_CALLER_GONE_MS){
              if(this.d.isConnected(pending.inviterId))this.d.log?.("call caller detached",{callId:c.id,invitationId:pending.id});
              void this.endRing(c,"cancelled",pending.inviterId).catch(e=>this.logRingEnd(c,e));
            }
          }else c.orphanSince=null;
        }else c.orphanSince=null;
        // Disconnect state is strictly per occupant. The other media leg is never closed by stale redial,
        // peer-unreachable or reconnect-grace processing.
        this.linkPresence(c, now);
        c.phase=c.link.joined.size===2?"active":"calling";
        continue;
      }
      // Legacy ringing calls retain their caller-vanished cancellation behavior.
      if (c.phase !== "active") {
        // Half-open ring: the caller is still "online" (another tab / device / a lingering chat socket) but every
        // connection that was in this call has closed (call page closed, WebView killed) and none re-attached
        // (a reloaded page re-binds via call:get within ~1 s). Cancel instead of ringing the callee for 30 s.
        const callerSet = c.conns.get(c.callerId);
        const callerDetached = !!callerSet && callerSet.size === 0;
        if (!this.d.isConnected(c.callerId) || callerDetached) {
          c.orphanSince ??= now;
          if (now - c.orphanSince > CALL_CALLER_GONE_MS) {
            if (callerDetached && this.d.isConnected(c.callerId)) this.d.log?.("call caller detached", { callId: c.id });
            this.finish(c, "cancelled", { reason: callerDetached ? "caller_detached" : undefined });
          }
        } else c.orphanSince = null;
        continue;
      }
      // active: each side may drop off (no socket) for CALL_RECONNECT_GRACE_MS; the other side is told so it can
      // show "Bea is reconnecting…". Past the grace the call ends as completed (duration kept), never as missed.
      let lost: string | null = null;
      let unreachable: string | null = null;
      for (const u of [c.callerId, c.calleeId]) {
        const other = u === c.callerId ? c.calleeId : c.callerId;
        if (!this.d.isConnected(u)) {
          if (!c.goneSince.has(u)) {
            c.goneSince.set(u, now);
            this.d.emitUser(other, "call:peer", { callId: c.id, userId: u, online: false, graceMs: CALL_RECONNECT_GRACE_MS });
            this.d.log?.("call peer offline", { callId: c.id, userId: u, who: u === c.callerId ? "caller" : "callee", ...(this.d.lastCloseOf?.(u) ?? {}) });
          } else if (now - c.goneSince.get(u)! > CALL_RECONNECT_GRACE_MS) lost ??= u;
          else if (!c.audioAt && now - c.goneSince.get(u)! > CALL_UNREACHABLE_MS) unreachable ??= u;
        } else if (c.goneSince.has(u)) {
          this.d.log?.("call peer back", { callId: c.id, userId: u, offlineMs: now - c.goneSince.get(u)! });
          c.goneSince.delete(u);
          this.d.emitUser(other, "call:peer", { callId: c.id, userId: u, online: true });
        }
      }
      if (!lost && unreachable) {
        this.d.log?.("call peer unreachable", { callId: c.id, who: unreachable === c.callerId ? "caller" : "callee" });
        this.finish(c, "completed", { by: unreachable, reason: "peer_unreachable" });
        continue;
      }
      if (lost) {
        this.d.log?.("call lost", { callId: c.id, userId: lost, ...(this.d.lastCloseOf?.(lost) ?? {}) });
        this.finish(c, "completed", { by: lost, reason: "connection_lost" });
        continue;
      }
      for (const u of [c.callerId, c.calleeId]) {
        const set = c.conns.get(u);
        const other = u === c.callerId ? c.calleeId : c.callerId;
        if (set && set.size === 0 && this.d.isConnected(u)) {
          if (!c.detachedSince) c.detachedSince = new Map();
          if (!c.detachedSince.has(u)) c.detachedSince.set(u, now);
          else if (now - c.detachedSince.get(u)! > CALL_DETACHED_MS) lost ??= u;
          else if (!c.detachedNotified?.has(u) && now - c.detachedSince.get(u)! >= CALL_DETACHED_NOTICE_MS) {
            // Still online but no connection in the call (page reload / WebView restart that hasn't re-joined yet):
            // tell the other side, like a socket drop, so it can show "Reconnecting…" (the client only shows it when
            // its own media has stalled) instead of silent dead air until CALL_DETACHED_MS.
            (c.detachedNotified ??= new Set()).add(u);
            this.d.emitUser(other, "call:peer", { callId: c.id, userId: u, online: false, graceMs: CALL_DETACHED_MS, detached: true });
            this.d.log?.("call peer detached", { callId: c.id, userId: u, ...(this.d.lastCloseOf?.(u) ?? {}) });
          }
        } else {
          if (c.detachedNotified?.delete(u)) {
            this.d.log?.("call peer reattached", { callId: c.id, detachedMs: now - (c.detachedSince?.get(u) ?? now) });
            if (this.d.isConnected(u)) this.d.emitUser(other, "call:peer", { callId: c.id, userId: u, online: true });
          }
          c.detachedSince?.delete(u);
        }
      }
      if (lost) {
        this.d.log?.("call detached", { callId: c.id });
        this.finish(c, "completed", { by: lost, reason: "connection_lost" });
        continue;
      }
      // belt and braces: neither side has a socket (both apps killed)
      if (!this.d.isConnected(c.callerId) && !this.d.isConnected(c.calleeId)) {
        c.orphanSince ??= now;
        if (now - c.orphanSince > CALL_ORPHAN_MS) this.finish(c, "completed");
      } else c.orphanSince = null;
    }
  }

  /** test hook */
  _sweep() {
    this.sweep();
  }
}
