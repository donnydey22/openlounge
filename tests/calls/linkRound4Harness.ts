import { randomUUID } from "node:crypto";
import { CallService, type CallLinkRow } from "../../server/calls/service";
import type { CallMediaBackend } from "../../server/calls/mediaBackend";
import type { OlcallEvent, OlcallEventMeta, OlcallFireResult } from "../../server/calls/olcallToken";

export type LinkHook = (event: OlcallEvent, id: string, meta?: OlcallEventMeta) => Promise<OlcallFireResult>;
export const linkReply = (event: OlcallEvent, id: string): OlcallFireResult => {
  const state = event === "call:start" ? "ringing" : event === "call:accept" ? "answering" : event === "call:link" ? "idle" : "terminal";
  return { status: 200, legs: { caller: { callId: id, leg: "caller", state, seq: 1 }, callee: { callId: id, leg: "callee", state, seq: 1 } } };
};
const copy = <T extends object>(value: T): T => ({ ...value });

export function linkHarness(initialHook?: LinkHook) {
  const rows = new Map<string, CallLinkRow>();
  const events: { event: OlcallEvent; id: string; meta?: OlcallEventMeta }[] = [];
  const emitted: { userId: string; event: string; data: any }[] = [];
  const messages: any[] = [];
  const issued: { callId: string; userId: string; role: string; token: string }[] = [];
  const connected = new Set(["a", "b", "c"]);
  const foreground = new Set(["a", "b", "c"]);
  const blocked = new Set<string>();
  const pushes: string[] = [];
  const posts: boolean[] = [];
  const invites: { userId: string; callId: string; url: string }[] = [];
  const closed: string[] = [];
  const clock = { now: 1_700_000_000_000 };
  let sequence = 0;
  let hook: LinkHook = initialHook ?? (async (event, id) => linkReply(event, id));
  let terminations = 0;
  const canonical = (row: CallLinkRow) => row.canonicalId ? rows.get(row.canonicalId) : row;
  const backend = (): CallMediaBackend => ({
    provider: "p2p",
    issue: async ({ callId, userId, role }) => {
      const token = `${callId}:${userId}:${role}:${++sequence}`;
      issued.push({ callId, userId, role, token });
      return { provider: "p2p", url: "wss://media", token };
    },
    close: (callId) => { closed.push(callId); },
  });
  const service = new CallService({
    emitUser: (userId, event, data) => { emitted.push({ userId, event, data }); },
    isConnected: (userId) => connected.has(userId),
    isForeground: (userId) => foreground.has(userId),
    peer: (id) => ({ id, name: id === "b" ? "Sam" : id, color: "#000", photoUrl: null }),
    policy: (a, b) => blocked.has(`${a}>${b}`) || blocked.has(`${b}>${a}`) ? { ok: false, reason: "blocked", error: "Unavailable" } : { ok: true },
    inRoom: () => false,
    appendCallMessage: (meta, _to, opts) => { messages.push(meta); posts.push(opts?.fresh === true); },
    selectMedia: backend,
    now: () => clock.now,
    log: () => {},
    push: {
      incoming: (_u, c) => { pushes.push(`incoming:${c.invitationId}`); }, repush: (_u, c) => { pushes.push(`repush:${c.invitationId}`); }, cancel: () => {},
      // round 6 A: posted unique rooms only (invite on post, joined when the other member is backgrounded)
      invite: (u, c, _by, url) => { pushes.push(`invite:${u}:${c.id}`); invites.push({ userId: u, callId: c.id, url }); },
      joined: (u, c, by) => { pushes.push(`joined:${u}:${c.id}:${by.id}`); },
    },
    olcallEvent: ((event: OlcallEvent, id: string, meta?: OlcallEventMeta) => {
      events.push({ event, id, meta }); return hook(event, id, meta);
    }) as never,
    linkStore: {
      save: async (row) => { rows.set(row.id, copy(row)); },
      resolve: async (creatorId, peerId, createdAt) => {
        const pairKey = [creatorId, peerId].sort().join(":");
        const existing = [...rows.values()].find((row) => row.pairKey === pairKey && !row.canonicalId && !row.revokedAt);
        if (existing) return copy(existing);
        const row: CallLinkRow = { id: randomUUID(), callerId: creatorId, calleeId: peerId, createdAt, ownerId: creatorId, pairKey, canonicalId: null, revokedAt: null, revokedBy: null };
        rows.set(row.id, row); return copy(row);
      },
      load: async (id?: string) => {
        if (!id) return [...rows.values()].filter((row) => (!row.canonicalId || row.canonicalId === row.id) && !row.revokedAt).map(copy);
        const requested = rows.get(id); const found = requested ? canonical(requested) : undefined;
        return found ? [{ ...copy(found), ...(id !== found.id ? { requestedId: id } : {}) }] : [];
      },
      revoke: async (id, ownerId, revokedAt) => {
        const requested = rows.get(id); const found = requested ? canonical(requested) : undefined;
        if (!found || found.ownerId !== ownerId || found.revokedAt) return null;
        const next = { ...found, revokedAt, revokedBy: ownerId, revokeReason: "owner" }; rows.set(next.id, next); return copy(next);
      },
      terminate: async () => { terminations++; return null; },
    },
  });
  return {
    service, rows, events, emitted, messages, issued, connected, foreground, blocked, pushes, posts, invites, closed, clock,
    setHook: (next: LinkHook) => { hook = next; },
    terminations: () => terminations,
    flush: () => new Promise<void>((resolve) => setImmediate(resolve)),
    record: (id: string) => (service as any).calls.get(id),
  };
}
