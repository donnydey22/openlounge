import { test } from "node:test";
import assert from "node:assert/strict";
import { KeyframeOnJoin, type KeyframeClock } from "../../src/lib/calls/keyframeOnJoin";

class FakeClock implements KeyframeClock {
  private time = 0;
  now() { return this.time; }
  private seq = 0;
  private tasks = new Map<number, { at: number; fn: () => void }>();
  setTimeout(fn: () => void, ms: number) {
    const id = ++this.seq;
    this.tasks.set(id, { at: this.time + ms, fn });
    return id as unknown as ReturnType<typeof setTimeout>;
  }
  clearTimeout(timer: ReturnType<typeof setTimeout>) { this.tasks.delete(timer as unknown as number); }
  advance(to: number) {
    for (;;) {
      const next = [...this.tasks.entries()].filter(([, task]) => task.at <= to).sort((a, b) => a[1].at - b[1].at)[0];
      if (!next) break;
      this.tasks.delete(next[0]); this.time = next[1].at; next[1].fn();
    }
    this.time = to;
  }
}

test("transport + peer presence schedules join keyframes at 250/1300/2400 ms", () => {
  const clock = new FakeClock(); const sent: number[] = [];
  const scheduler = new KeyframeOnJoin(() => sent.push(clock.now()), clock);
  scheduler.update(true, true);
  clock.advance(2400);
  assert.deepEqual(sent, [250, 1300, 2400]);
  clock.advance(6000);
  assert.deepEqual(sent, [250, 1300, 2400]);
  scheduler.stop();
});

test("first remote frame cancels remaining requests and peer absence sends none", () => {
  const clock = new FakeClock(); const sent: number[] = [];
  const scheduler = new KeyframeOnJoin(() => sent.push(clock.now()), clock);
  scheduler.update(true, false); clock.advance(3000);
  assert.deepEqual(sent, []);
  scheduler.update(true, true); clock.advance(3250);
  scheduler.remoteFrame(); clock.advance(6000);
  assert.deepEqual(sent, [3250]);
  scheduler.stop();
});

test("peer video-on requests once without violating the 1.05 s relay spacing", () => {
  const clock = new FakeClock(); const sent: number[] = [];
  const scheduler = new KeyframeOnJoin(() => sent.push(clock.now()), clock);
  scheduler.update(true, true);
  clock.advance(2400);
  assert.deepEqual(sent, [250, 1300, 2400]);
  scheduler.peerVideoOn();
  clock.advance(3000);
  assert.deepEqual(sent, [250, 1300, 2400]);
  clock.advance(3450);
  assert.deepEqual(sent, [250, 1300, 2400, 3450]);
  assert.ok(sent.every((at, i) => i === 0 || at - sent[i - 1] >= 1050));
  scheduler.stop();
});

test("an immediate video-on request does not discard pending join requests", () => {
  const clock = new FakeClock(); const sent: number[] = [];
  const scheduler = new KeyframeOnJoin(() => sent.push(clock.now()), clock);
  scheduler.update(true, false); clock.advance(5000);
  scheduler.update(true, true); clock.advance(5250);
  assert.deepEqual(sent, [5250]);
  scheduler.peerVideoOn(); clock.advance(6300);
  assert.deepEqual(sent, [5250, 6300]);
  clock.advance(6550);
  assert.deepEqual(sent, [5250, 6300]);
  clock.advance(7350);
  assert.deepEqual(sent, [5250, 6300, 7350]);
  scheduler.stop();
});
