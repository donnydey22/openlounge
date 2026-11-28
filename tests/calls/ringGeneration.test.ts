import { test } from "node:test";
import assert from "node:assert/strict";
import { CallEngine } from "../../src/lib/calls/engine";
import { linkHarness } from "./linkRound4Harness";

const NOW = Date.now();
const call = (invitationId: string, sessionSeq: number, phase = "calling") => ({
  id: "L1", callerId: "a", calleeId: "b", inviterId: "a", inviteeId: "b", invitationId, sessionSeq,
  video: true, phase, link: true, createdAt: NOW - 1000, expiresAt: NOW + 29_000,
  answeredAt: null, endedAt: phase === "ended" ? NOW : null, outcome: phase === "ended" ? "missed" : null,
  caller: { id: "a", name: "Alex", color: "#000", photoUrl: null },
  callee: { id: "b", name: "Sam", color: "#000", photoUrl: null },
});

test("a late terminal invitation cannot kill the successor ring; the current one still can", async (t) => {
  const previousWindow = Object.getOwnPropertyDescriptor(globalThis, "window");
  const previousStorage = Object.getOwnPropertyDescriptor(globalThis, "sessionStorage");
  const posted: any[] = [];
  const storage = new Map<string, string>();
  const window = {
    __olNativeCalls: 1,
    OpenLoungeNative: { postMessage: (s: string) => posted.push(JSON.parse(s)) },
    addEventListener() {}, removeEventListener() {},
  };
  Object.defineProperty(globalThis, "window", { configurable: true, value: window });
  Object.defineProperty(globalThis, "sessionStorage", { configurable: true, value: {
    getItem: (k: string) => storage.get(k) ?? null, setItem: (k: string, v: string) => void storage.set(k, v), removeItem: (k: string) => void storage.delete(k),
  } });
  t.after(() => {
    if (previousWindow) Object.defineProperty(globalThis, "window", previousWindow); else delete (globalThis as any).window;
    if (previousStorage) Object.defineProperty(globalThis, "sessionStorage", previousStorage); else delete (globalThis as any).sessionStorage;
  });
  const e = new CallEngine() as any;
  e.meId = "b";
  e.socket = { request: () => Promise.resolve({ ok: true }), emit() {} };
  e.diag = () => {};
  e.onIncoming({ call: call("i2", 2), media: null });
  assert.equal(e.s.ui, "incoming");
  assert.equal((window as any).__olRing.kind, "incoming");

  e.onState({ call: call("i1", 1, "ended"), state: { callId: "L1", state: "terminal" }, reason: "missed" });
  assert.equal(e.s.ui, "incoming");
  assert.equal((window as any).__olRing.kind, "incoming");
  assert.equal(posted.filter((m) => m.type === "call:ended").length, 0);
  assert.equal(posted.filter((m) => m.type === "call:lifecycle").length, 0);

  e.onState({ call: call("i2", 2, "ended"), state: { callId: "L1", state: "terminal" }, reason: "missed" });
  assert.equal(e.s.ui, null);
  const ended = posted.find((m) => m.type === "call:ended");
  assert.equal(ended.invitationId, "i2"); assert.equal(ended.sessionSeq, 2);
});

test("server info and terminal frames preserve invitationId and monotonically increasing sessionSeq", async () => {
  const h = linkHarness();
  try {
    const made = await h.service.createLink("a", "b"); assert.ok(made.ok); if (!made.ok) return;
    const first = await h.service.joinLink(made.call.id, "a", "a1", "web", true, true); assert.ok(first.ok); if (!first.ok) return;
    await h.flush();
    const i1 = h.record(made.call.id).invitation.id as string;
    const seq1 = h.record(made.call.id).sessionSeq as number;
    assert.ok(i1); assert.ok(seq1 > 0);
    assert.equal(first.call.invitationId, i1); assert.equal(first.call.sessionSeq, seq1);

    const declined = await h.service.decline(made.call.id, "b", i1); assert.ok(declined.ok);
    await h.flush();
    const terminal = h.emitted.find((e) => e.event === "call:state" && e.data.invitationOnly && e.data.invitationId === i1);
    assert.ok(terminal);
    assert.equal(terminal.data.call.invitationId, i1);
    assert.equal(terminal.data.call.sessionSeq, seq1);
    assert.equal(terminal.data.sessionSeq, seq1);

    const again = await h.service.joinLink(made.call.id, "a", "a2", "web", true, true); assert.ok(again.ok);
    await h.flush();
    const next = h.record(made.call.id).invitation;
    assert.notEqual(next.id, i1);
    assert.ok(h.record(made.call.id).sessionSeq > seq1);
  } finally { h.service.dispose(); }
});
