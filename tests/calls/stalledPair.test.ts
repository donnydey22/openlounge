// Donny t6289u: refined stalled-pair recovery (never a blind restart) + tracks attached at PC construction.
import test from "node:test";
import assert from "node:assert/strict";
import { CallSession, selectedPair, STATS_POLL_MS } from "../../src/lib/calls/rtc/CallSession";
import { NetworkRecovery, STALLED_PAIR_GRACE_MS } from "../../src/lib/calls/rtc/NetworkRecovery";

const flush = async () => { for (let i = 0; i < 6; i++) await new Promise((r) => setImmediate(r)); };

/** Minimal RTCPeerConnection fake: records the call order and serves scripted getStats rows. */
function fakePeer(responses: () => number | null) {
  const calls: string[] = []; const offers: any[] = [];
  const pc: any = {
    connectionState: "new", iceConnectionState: "new", signalingState: "stable", localDescription: null, remoteDescription: null,
    getConfiguration: () => ({}), setConfiguration: () => calls.push("setConfiguration"),
    addTrack: () => { calls.push("addTrack"); return {}; },
    addTransceiver: (kind: string, init: any) => { calls.push(`addTransceiver:${kind}:${init?.direction}`); return { direction: init?.direction, sender: { replaceTrack: async () => {} } }; },
    getTransceivers: () => [], getSenders: () => [],
    createOffer: async (o: any) => { calls.push("createOffer"); offers.push(o ?? {}); return { type: "offer", sdp: "v=0 " + offers.length }; },
    setLocalDescription: async (d: any) => { calls.push("setLocalDescription"); pc.localDescription = d; pc.signalingState = "have-local-offer"; },
    getStats: async () => {
      const n = responses(); const m = new Map<string, any>();
      if (n !== null) { m.set("T", { type: "transport", selectedCandidatePairId: "P" }); m.set("P", { type: "candidate-pair", id: "P", responsesReceived: n, bytesReceived: n > 0 ? 100 : 0 }); }
      return m;
    },
    close: () => {},
  };
  const connect = () => { pc.connectionState = "connected"; pc.onconnectionstatechange?.(); };
  return { pc, calls, offers, connect };
}

function session(peer: ReturnType<typeof fakePeer>) {
  const logs: string[] = [];
  const sock = { on() {}, off() {}, request: async <T,>() => ({ ok: true, config: { iceServers: [] } } as T) };
  const call = new CallSession(sock, { callId: "c", role: "caller", media: { provider: "olcall", url: "x", token: "" } as any, iceServers: async () => [],
    createPeer: () => peer.pc, log: (ev) => logs.push(ev) });
  (call as any).audio.open = async () => ({ kind: "audio", stop() {} });
  return { call, logs };
}

class FakeStream { constructor(public tracks: any[]) {} getTracks() { return this.tracks; } }

test("track and video transceiver are attached sendrecv at construction, before any SDP", async () => {
  (globalThis as any).MediaStream ??= FakeStream;
  const peer = fakePeer(() => 1); const { call } = session(peer);
  void call.start().catch(() => {}); await flush();
  const iOffer = peer.calls.indexOf("createOffer");
  assert.ok(iOffer > 0, "an offer was created");
  assert.ok(peer.calls.indexOf("addTrack") >= 0 && peer.calls.indexOf("addTrack") < iOffer, "audio track before createOffer");
  assert.ok(peer.calls.indexOf("addTransceiver:video:sendrecv") >= 0 && peer.calls.indexOf("addTransceiver:video:sendrecv") < iOffer, "video sendrecv before createOffer");
  assert.ok(call.t.tracksAttached <= call.t.localOffer);
  call.close();
});

test("stalled pair (connected, responsesReceived stays 0 past the grace window) restarts ICE exactly once", async (t) => {
  (globalThis as any).MediaStream ??= FakeStream;
  t.mock.timers.enable({ apis: ["setTimeout", "Date"] });
  const peer = fakePeer(() => 0); const { call, logs } = session(peer);
  try {
    void call.start().catch(() => {}); await flush();
    assert.equal(peer.offers.length, 1);
    peer.pc.signalingState = "stable";
    peer.connect(); await flush();
    for (let ms = 0; ms <= STALLED_PAIR_GRACE_MS + 4 * STATS_POLL_MS; ms += STATS_POLL_MS) { t.mock.timers.tick(STATS_POLL_MS); await flush(); }
    t.mock.timers.tick(0); await flush();
    assert.equal(logs.filter((l) => l === "stalled-pair").length, 1);
    assert.equal(peer.offers.length, 2, "one restart offer");
    assert.deepEqual(peer.offers[1], { iceRestart: true });
    // a second stalled epoch never restarts again (no loop)
    peer.pc.signalingState = "stable"; peer.pc.connectionState = "checking"; (call as any).probe = null;
    peer.connect(); await flush();
    for (let ms = 0; ms <= STALLED_PAIR_GRACE_MS + 4 * STATS_POLL_MS; ms += STATS_POLL_MS) { t.mock.timers.tick(STATS_POLL_MS); await flush(); }
    assert.equal(peer.offers.length, 2, "still exactly one restart");
  } finally { call.close(); t.mock.timers.reset(); }
});

test("slow but converging pair (first response inside the grace window) never restarts", async (t) => {
  (globalThis as any).MediaStream ??= FakeStream;
  t.mock.timers.enable({ apis: ["setTimeout", "Date"] });
  let polls = 0;
  const peer = fakePeer(() => (++polls >= 4 ? 1 : 0)); const { call, logs } = session(peer);
  try {
    void call.start().catch(() => {}); await flush();
    peer.pc.signalingState = "stable";
    peer.connect(); await flush();
    for (let ms = 0; ms <= STALLED_PAIR_GRACE_MS * 4; ms += STATS_POLL_MS) { t.mock.timers.tick(STATS_POLL_MS); await flush(); }
    assert.ok(polls >= 4);
    assert.equal(logs.filter((l) => l.startsWith("stalled-pair")).length, 0);
    assert.equal(peer.offers.length, 1, "no restart offer");
  } finally { call.close(); t.mock.timers.reset(); }
});

test("no selected pair / no stats is not evidence of a stall: no restart", async (t) => {
  (globalThis as any).MediaStream ??= FakeStream;
  t.mock.timers.enable({ apis: ["setTimeout", "Date"] });
  const peer = fakePeer(() => null); const { call, logs } = session(peer);
  try {
    void call.start().catch(() => {}); await flush();
    peer.pc.signalingState = "stable";
    peer.connect(); await flush();
    for (let ms = 0; ms <= STALLED_PAIR_GRACE_MS * 3; ms += STATS_POLL_MS) { t.mock.timers.tick(STATS_POLL_MS); await flush(); }
    assert.equal(logs.filter((l) => l.startsWith("stalled-pair")).length, 0);
    assert.equal(peer.offers.length, 1);
  } finally { call.close(); t.mock.timers.reset(); }
});

test("NetworkRecovery.onStalledPair fires once per call and goes through the single restart ladder", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const restarts: Array<[number, boolean]> = [];
  const r = new NetworkRecovery({ restart: async (n, relay) => { restarts.push([n, relay]); }, giveUp() {} });
  r.onConnected();
  assert.equal(r.onStalledPair(), true);
  assert.equal(r.onStalledPair(), false);
  t.mock.timers.tick(0); await flush();
  assert.deepEqual(restarts, [[1, false]]);
  r.stop(); t.mock.timers.reset();
});

test("selectedPair reads transport.selectedCandidatePairId, else the nominated succeeded pair", () => {
  const a = new Map<string, any>([["T", { type: "transport", selectedCandidatePairId: "P" }], ["P", { type: "candidate-pair", responsesReceived: 3 }]]);
  assert.equal(selectedPair(a).responsesReceived, 3);
  const b = new Map<string, any>([["Q", { type: "candidate-pair", nominated: true, state: "succeeded", responsesReceived: 0 }]]);
  assert.equal(selectedPair(b).responsesReceived, 0);
  assert.equal(selectedPair(new Map()), null);
});
