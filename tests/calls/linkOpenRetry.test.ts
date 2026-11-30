// Cold /call/<id> entry retries only connection/authentication failures. A durable link then joins immediately:
// opening the URL is the Accept gesture, with no link-level prejoin or second ringing gate.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { CallEngine } from "../../src/lib/calls/engine";

const LINK = { id: "L1", callerId: "u_a", calleeId: "u_b", phase: "calling", video: true, link: { expiresAt: 0 }, caller: { name: "Sam" }, callee: { name: "Jordan" } };
const MEDIA = { url: "wss://x", token: "t" };

function engine(onRequest: (ev: string) => Promise<unknown>) {
  const e = new CallEngine() as any;
  e.meId = "u_b";
  e.socket = { on() {}, off() {}, request: (ev: string) => onRequest(ev) };
  e.netLog = () => {};
  e.diag = () => {};
  e.connect = async () => {};
  return e;
}

test("openFromLink retries a recycled socket, then joins the durable room directly", async () => {
  let gets = 0; let joins = 0;
  const e = engine((ev) => {
    if (ev === "call:get") return ++gets === 1 ? Promise.reject(new Error("Not connected")) : gets === 2 ? Promise.resolve({ ok: false, error: "Not signed in" }) : Promise.resolve({ ok: true, call: LINK });
    if (ev === "call:join") return (joins++, Promise.resolve({ ok: true, call: LINK, media: MEDIA }));
    return Promise.resolve({ ok: true });
  });
  const r = await e.openFromLink("L1", false);
  assert.equal(gets, 3); assert.equal(joins, 1);
  assert.deepEqual(r, { peerId: "u_a", ended: false });
  assert.equal(e.s.ui, "connecting");
});

test("a failed direct join preserves a useful error and a later open retries the same room", async () => {
  let joins = 0;
  const e = engine((ev) => {
    if (ev === "call:get") return Promise.resolve({ ok: true, call: LINK });
    if (ev === "call:join") return ++joins === 1
      ? Promise.resolve({ ok: false, error: "Call room unavailable" })
      : Promise.resolve({ ok: true, call: LINK, media: MEDIA });
    return Promise.resolve({ ok: true });
  });
  const failed = await e.openFromLink("L1", false);
  assert.equal(failed.ended, true); assert.equal(failed.error, "Call room unavailable");
  assert.equal(e.s.ui, null); assert.equal(e.s.error, "Call room unavailable");
  const retried = await e.openFromLink("L1", false);
  assert.deepEqual(retried, { peerId: "u_a", ended: false });
  assert.equal(joins, 2); assert.equal(e.s.ui, "connecting");
});

test("a link tapped while already joining or in that room does not open a second media leg", async () => {
  let joins = 0;
  const e = engine((ev) => {
    if (ev === "call:get") return Promise.resolve({ ok: true, call: LINK });
    if (ev === "call:join") return (joins++, Promise.resolve({ ok: true, call: LINK, media: MEDIA }));
    return Promise.resolve({ ok: true });
  });
  await e.openFromLink("L1", false);
  e.roomPromise = Promise.resolve(null);
  const r = await e.openFromLink("L1", false);
  assert.equal(r.ended, false); assert.equal(joins, 1);
  assert.equal(e.s.ui, "connecting");
});

test("a real 'no such call' answer ends at once and retains the authoritative error", async () => {
  let gets = 0;
  const e = engine((ev) => (ev === "call:get" ? (gets++, Promise.resolve({ ok: false, error: "No such call" })) : Promise.resolve({ ok: true })));
  const r = await e.openFromLink("L1", false);
  assert.equal(gets, 1); assert.equal(r.ended, true); assert.equal(r.error, "No such call");
});

test("a joined durable link survives its own active state frames", async () => {
  const e = engine((ev) => {
    if (ev === "call:get") return Promise.resolve({ ok: true, call: LINK });
    if (ev === "call:join") return Promise.resolve({ ok: true, call: LINK, media: MEDIA });
    return Promise.resolve({ ok: true });
  });
  e.teardownMedia = () => {};
  await e.openFromLink("L1", false);
  e.onState({ call: { ...LINK, phase: "active" } });
  assert.notEqual(e.s.ui, null, "a joined invitee is not 'answered elsewhere'");
  assert.equal(e.s.call.id, "L1");
});

test("load-time resume neither joins nor drops a link while direct entry is in flight", async () => {
  let joins = 0;
  const e = engine((ev) => {
    if (ev === "call:get") return new Promise((r) => setTimeout(() => r({ ok: true, call: LINK }), 5));
    if (ev === "call:current") return Promise.resolve({ ok: true, call: { ...LINK, phase: "active" } });
    if (ev === "call:join") return (joins++, Promise.resolve({ ok: true, call: LINK, media: MEDIA }));
    return Promise.resolve({ ok: true });
  });
  let connects = 0; e.connect = async () => { connects++; };
  await Promise.all([e.openFromLink("L1", false), e.resume()]);
  assert.equal(e.s.ui, "connecting"); assert.equal(e.s.call.id, "L1");
  assert.equal(joins, 1); assert.equal(connects, 1);
});

test("a tapped link is not replaced by a quiet resume of another durable room", async () => {
  const OLD = { ...LINK, id: "L0", phase: "active" };
  const e = engine((ev) => {
    if (ev === "call:current") return Promise.resolve({ ok: true, call: OLD });
    if (ev === "call:get") return new Promise((r) => setTimeout(() => r({ ok: true, call: LINK }), 5));
    if (ev === "call:join") return Promise.resolve({ ok: true, call: LINK, media: MEDIA });
    return Promise.resolve({ ok: true });
  });
  await Promise.all([e.openFromLink("L1", false), e.resume()]);
  assert.equal(e.s.ui, "connecting"); assert.equal(e.s.call.id, "L1");
});

test("a retried resume answering 'no call' cannot end direct link entry", async () => {
  let cur = 0;
  const e = engine((ev) => {
    if (ev === "call:current") return Promise.resolve(++cur === 1 ? { ok: false, error: "Not signed in" } : { ok: true, call: null });
    if (ev === "call:get") return Promise.resolve({ ok: true, call: LINK });
    if (ev === "call:join") return new Promise((r) => setTimeout(() => r({ ok: true, call: LINK, media: MEDIA }), 5));
    return Promise.resolve({ ok: true });
  });
  e.teardownMedia = () => {};
  await e.resume(); // first answer not ready: a retry is scheduled
  const opening = e.openFromLink("L1", false);
  await e.resume(1); // stale retry hears "no call" while the tapped link owns the UI
  await opening;
  assert.equal(e.s.ui, "connecting"); assert.equal(e.s.call.id, "L1");
});


test("Call ended no longer hides Try again for a non-revoked link", () => {
  const page = readFileSync("src/components/calls/CallLinkView.tsx", "utf8") /* round 6: /call/[id] and /r/[slug] share CallLinkView */;
  assert.match(page, /\!\/revoked\/i\.test\(failure\)/);
  assert.doesNotMatch(page, /revoked\|ended\|isn't available/);
  assert.equal(/revoked/i.test("Call ended"), false);
  assert.equal(/revoked/i.test("This call isn't available"), false);
  assert.equal(/revoked/i.test("This call link was revoked"), true);
});
