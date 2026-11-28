import test from "node:test";
import assert from "node:assert/strict";
import { CallEngine } from "../../src/lib/calls/engine";

const OLD = { id: "revoked_room", callerId: "a", calleeId: "b", phase: "ended", video: true, link: true,
  roomRevoked: true, caller: { name: "A" }, callee: { name: "B" } };
const CURRENT = { id: "current_room", callerId: "a", calleeId: "b", phase: "calling", video: true, link: true,
  caller: { name: "A" }, callee: { name: "B" } };
const MEDIA = { url: "wss://media", token: "fresh" };

function fixture(handler: (event: string, data: any) => Promise<any> | any, meId = "a") {
  const e = new CallEngine() as any;
  e.meId = meId;
  e.socket = { request: (event: string, data: any) => Promise.resolve().then(() => handler(event, data)) };
  e.netLog = () => {}; e.diag = () => {}; e.connect = async () => {};
  e.attachRawVideo = () => {}; e.ensureCamPreview = async () => ({});
  return e;
}

async function fastDelays(run: () => Promise<void>) {
  const original = CallEngine.LINK_RETRY_DELAYS_MS;
  (CallEngine as any).LINK_RETRY_DELAYS_MS = [1, 2, 3];
  try { await run(); } finally { (CallEngine as any).LINK_RETRY_DELAYS_MS = original; }
}

test("header get-or-create retries transient resolve failures, then joins the fresh room with ring intent", async () => {
  await fastDelays(async () => {
    let resolves = 0; const joins: any[] = [];
    const e = fixture((event, data) => {
      if (event === "call:link") {
        resolves++;
        if (resolves === 1) throw new Error("socket recycled");
        if (resolves === 2) return { url: "/call/revoked_room", call: OLD };
        return { url: "/call/current_room", call: CURRENT };
      }
      if (event === "call:join") { joins.push(data); return { ok: true, call: CURRENT, media: MEDIA }; }
      throw new Error(event);
    });
    const result = await e.openPeerLink("b", true);
    assert.deepEqual(result, { ok: true, offline: false, url: "/call/current_room" });
    assert.equal(resolves, 3);
    assert.equal(joins.length, 1); assert.equal(joins[0].callId, "current_room"); assert.equal(joins[0].ring, true);
    assert.notEqual(e.s.error, "Couldn't open the call room. Try again.");
  });
});

test("revoked URL opened by a pair member resolves the current room and never surfaces the former room error", async () => {
  await fastDelays(async () => {
    const events: string[] = [];
    const e = fixture((event) => {
      events.push(event);
      if (event === "call:get") return { ok: false, error: "This call link was revoked", call: OLD };
      if (event === "call:link") return { url: "/call/current_room", call: CURRENT };
      if (event === "call:join") return { ok: true, call: CURRENT, media: MEDIA };
      throw new Error(event);
    });
    const result = await e.openFromLink(OLD.id, false);
    assert.deepEqual(result, { peerId: "b", ended: false });
    assert.deepEqual(events, ["call:get", "call:link", "call:join"]);
  });
});

test("an outside holder's revoked URL is not recovered by the client", async () => {
  const e = fixture((event) => {
    if (event === "call:get") return { ok: false, error: "This call link was revoked", call: OLD };
    throw new Error(`unexpected ${event}`);
  }, "c");
  const result = await e.openFromLink(OLD.id, false);
  assert.equal(result.ended, true); assert.equal(result.error, "This call link was revoked");
});

test("confirmed offline entry makes no request and reports only offline", async () => {
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, "navigator");
  Object.defineProperty(globalThis, "navigator", { configurable: true, value: { onLine: false } });
  try {
    let requests = 0;
    const e = fixture(() => { requests++; return { ok: true }; });
    assert.deepEqual(await e.openPeerLink("b", true), { ok: false, offline: true });
    assert.equal(requests, 0);
  } finally {
    if (descriptor) Object.defineProperty(globalThis, "navigator", descriptor);
    else delete (globalThis as any).navigator;
  }
});

test("non-transient room decisions are not retried", async () => {
  await fastDelays(async () => {
    let resolves = 0;
    const e = fixture((event) => {
      if (event === "call:link") { resolves++; return { url: "/call/current_room", call: CURRENT }; }
      if (event === "call:join") return { ok: false, error: "This call is full (2 people max right now)" };
      throw new Error(event);
    });
    assert.deepEqual(await e.openPeerLink("b", true), { ok: false, offline: false });
    assert.equal(resolves, 1);
  });
});

test("Android and iOS native entry policies feed the same retry loop", async () => {
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, "window");
  try {
    Object.defineProperty(globalThis, "window", { configurable: true, value: {
      OpenLoungeNative: { callEntryOnline: () => false },
    } });
    assert.deepEqual(await (new CallEngine() as any).callEntryPolicy(), { online: false, delays: CallEngine.LINK_RETRY_DELAYS_MS });
    Object.defineProperty(globalThis, "window", { configurable: true, value: {
      OpenLoungeNativeMedia: { capabilities: ["nativeMedia"], msReply() {}, nativeMedia: async (cmd: any) => {
        assert.equal(cmd.op, "callEntry"); return { online: true, retryMs: [300, 1000, 2000], offlineMessage: "You're offline" };
      } },
    } });
    assert.deepEqual(await (new CallEngine() as any).callEntryPolicy(), { online: true, delays: [300, 1000, 2000] });
  } finally {
    if (descriptor) Object.defineProperty(globalThis, "window", descriptor);
    else delete (globalThis as any).window;
  }
});
