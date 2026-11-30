import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { linkHarness } from "./linkRound4Harness";

test("only header entry rings; all entries keep one durable id across decline, timeout, and cancel", async () => {
  const h = linkHarness();
  try {
    const bottom = await h.service.createLink("a", "b"); assert.ok(bottom.ok); if (!bottom.ok) return;
    const id = bottom.call.id, url = bottom.url;
    const same = async () => {
      const r = await h.service.createLink("a", "b"); assert.ok(r.ok); if (!r.ok) return;
      assert.equal(r.call.id, id); assert.equal(r.url, url);
      const bubble = await h.service.get_(id, "a"); assert.ok(bubble.ok); if (bubble.ok) assert.equal(bubble.call.id, id);
    };
    const rings = () => h.events.filter((e) => e.id === id && e.event === "call:start").length;
    const incoming = () => h.emitted.filter((e) => e.userId === "b" && e.event === "call:incoming" && e.data.call.id === id).length;
    const silentJoin = async (connId: string) => {
      const before = [rings(), incoming(), h.pushes.length];
      const joined = await h.service.joinLink(id, "a", connId); assert.ok(joined.ok); await h.flush();
      assert.deepEqual([rings(), incoming(), h.pushes.length], before);
    };

    const header = await h.service.joinLink(id, "a", "header-decline", undefined, true, true); assert.ok(header.ok);
    await h.flush();
    assert.equal(rings(), 1); assert.equal(incoming(), 1);
    const firstInvite = h.record(id).invitation.id as string;
    await h.service.decline(id, "b", firstInvite); await same();

    await silentJoin("middle");
    const timeoutHeader = await h.service.joinLink(id, "a", "header-timeout", undefined, true, true); assert.ok(timeoutHeader.ok);
    await h.flush(); assert.equal(rings(), 2); assert.equal(incoming(), 2);
    h.clock.now += 31_000; (h.service as any).sweep(); await h.flush(); await same();

    await silentJoin("bubble");
    const cancelHeader = await h.service.joinLink(id, "a", "header-cancel", undefined, true, true); assert.ok(cancelHeader.ok);
    await h.flush(); assert.equal(rings(), 3); assert.equal(incoming(), 3);
    await h.service.hangup(id, "a"); await same();
    assert.equal(h.rows.get(id)?.revokedAt ?? null, null);
  } finally { h.service.dispose(); }
});

test("middle row posts a link (t6334u) and the top drop-in button is byte-identical to 7e47324", () => {
  const source = readFileSync("src/components/rooms/DmRoomActions.tsx", "utf8");
  assert.match(source, /data-testid="dm-call-start"[\s\S]{0,900}Post an Open Lounge call link/);
  assert.match(source, /live audio \+ video room/);
  const sheet = source.indexOf('data-testid="dm-audio-sheet"');
  const start = source.indexOf("          <button\n", sheet);
  const end = source.indexOf("          </button>", start) + "          </button>".length;
  const top = source.slice(start, end);
  assert.ok(top.includes('data-testid="dm-dropin-start"'));
  assert.equal(createHash("sha256").update(top).digest("hex"), "679c19e08fd95b236780719894f8758d2dc4532067824591246f968e668bd453");
});
