/** Client-side join keyframes. The relay already rate-limits these; keep a wider 1.05 s gap between sends. */
export const KEYFRAME_ON_JOIN_DELAYS_MS = [250, 1300, 2400] as const;
export const KEYFRAME_ON_JOIN_MIN_GAP_MS = 1050;

type Timer = ReturnType<typeof setTimeout>;
export type KeyframeClock = {
  now(): number;
  setTimeout(fn: () => void, ms: number): Timer;
  clearTimeout(timer: Timer): void;
};

const systemClock: KeyframeClock = {
  now: () => Date.now(),
  setTimeout: (fn, ms) => setTimeout(fn, ms),
  clearTimeout: (timer) => clearTimeout(timer),
};

/** One scheduler per media leg. A new leg starts with no rendered remote frame. */
export class KeyframeOnJoin {
  private transportUp = false;
  private peerPresent = false;
  private rendered = false;
  private stopped = false;
  private targets: number[] = [];
  private timer: Timer | null = null;
  private lastSent = -Infinity;

  constructor(private send: () => void, private clock: KeyframeClock = systemClock) {}

  /** Transport and peer presence are independent inputs; only both together arm the schedule. */
  update(transportUp: boolean, peerPresent: boolean) {
    this.transportUp = transportUp;
    this.peerPresent = peerPresent;
    if (!transportUp || !peerPresent) this.cancelSchedule();
    this.arm();
  }

  /** A peer video-on transition requests an extra keyframe, still respecting the relay spacing. */
  peerVideoOn() {
    if (this.stopped || this.rendered || !this.transportUp || !this.peerPresent) return;
    this.targets.push(this.clock.now());
    this.schedule();
  }

  remoteFrame() {
    this.rendered = true;
    this.cancelSchedule();
  }

  stop() {
    this.stopped = true;
    this.cancelSchedule();
  }

  private arm() {
    if (this.stopped || this.rendered || !this.transportUp || !this.peerPresent || this.targets.length) return;
    const start = this.clock.now();
    this.targets = KEYFRAME_ON_JOIN_DELAYS_MS.map((delay) => start + delay);
    this.schedule();
  }

  private cancelSchedule() {
    if (this.timer !== null) this.clock.clearTimeout(this.timer);
    this.timer = null;
    this.targets = [];
  }

  private schedule() {
    if (this.timer !== null) this.clock.clearTimeout(this.timer);
    this.timer = null;
    if (this.stopped || this.rendered || !this.transportUp || !this.peerPresent || !this.targets.length) return;
    this.targets.sort((a, b) => a - b);
    const target = this.targets[0];
    const now = this.clock.now();
    const wait = Math.max(0, target - now, this.lastSent + KEYFRAME_ON_JOIN_MIN_GAP_MS - now);
    this.timer = this.clock.setTimeout(() => {
      this.timer = null;
      if (this.stopped || this.rendered || !this.transportUp || !this.peerPresent) return;
      this.targets.shift();
      this.lastSent = this.clock.now();
      this.send();
      this.schedule();
    }, wait);
  }
}
