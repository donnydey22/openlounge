// Clubhouse-style platform-wide public room broadcast notifications:
// - Every active member (including non-followers like Keiko) gets notified when a public room goes live
// - Both in-app (notify:activity) for online members and push (sender.send) for backgrounded/offline members
// - Host, bots, suspended accounts, and blocked relationships are strictly excluded
// - Private rooms NEVER broadcast
// - Rejoining / re-triggering roomStarted for the same roomId is deduplicated for 6 hours
// - Followers and recent room members are never double-notified
// - Bounded async batching works cleanly across 55+ members
import { test } from "node:test";
import assert from "node:assert/strict";
import { Notifier, PUBLIC_ROOM_DEDUPE_MS, PUBLIC_ROOM_RESTART_DEDUPE_MS, type InAppNotice } from "../../server/push/notifier";
import { MemoryPushRepo } from "../../server/push/repo";
import { MemorySender } from "../../server/push/sender";
import { DEFAULT_PREFS } from "../../server/push/prefs";

function setup(opts: {
  members: string[];
  followers?: Record<string, string[]>;
  bots?: Set<string>;
  suspended?: Set<string>;
  blockedPairs?: [string, string][];
  foreground?: Set<string>;
  online?: Set<string>;
  now?: () => number;
}) {
  const repo = new MemoryPushRepo();
  const sender = new MemorySender();
  const inAppEvents: { userId: string; notice: InAppNotice }[] = [];
  const names = new Map<string, string>(opts.members.map((id) => [id, `User ${id}`]));
  names.set("waqas", "Waqas Khan");
  names.set("donny", "Donny Dey");
  names.set("keiko", "Keiko");

  const blocked = (a: string, b: string) =>
    (opts.blockedPairs ?? []).some(([x, y]) => (x === a && y === b) || (x === b && y === a));

  const notifier = new Notifier({
    repo,
    sender,
    isForeground: (id) => opts.foreground?.has(id) ?? false,
    userName: (id) => names.get(id) ?? null,
    followerIds: (id) => opts.followers?.[id] ?? [],
    followingIds: () => [],
    memberIds: () => opts.members,
    usersWithPhones: () => [],
    isBot: (id) => opts.bots?.has(id) ?? false,
    isSuspended: (id) => opts.suspended?.has(id) ?? false,
    blocked,
    inApp: (userId, notice) => {
      if (!opts.online?.has(userId)) return false;
      inAppEvents.push({ userId, notice });
      return true;
    },
    now: opts.now,
  });
  return { repo, sender, inAppEvents, notifier };
}

test("DEFAULT_PREFS enables publicRoom by default for all members", () => {
  assert.equal(DEFAULT_PREFS.publicRoom, true);
});

test("public room start broadcasts to every active member (including non-followers), online in-app and offline push", async () => {
  const { notifier, sender, inAppEvents, repo } = setup({
    members: ["waqas", "donny", "keiko", "recentUser", "onlineMember", "bot1", "suspended1", "blocked1"],
    followers: { waqas: ["donny"] },
    bots: new Set(["bot1"]),
    suspended: new Set(["suspended1"]),
    blockedPairs: [["blocked1", "waqas"]],
    foreground: new Set(["onlineMember"]),
    online: new Set(["onlineMember"]),
  });

  await repo.noteRoomMember("waqas", "recentUser", Date.now());
  for (const id of ["waqas", "donny", "keiko", "recentUser", "onlineMember", "bot1", "suspended1", "blocked1"]) {
    await notifier.registerToken(id, `tok-${id}-${"x".repeat(24)}`, "android");
  }

  const out = await notifier.roomStarted("room-pub-1", "Late Night Hallway", "waqas", "public");

  // Non-follower offline member (Keiko) gets publicRoom push!
  assert.equal(out["keiko"], "sent");
  const keikoPush = sender.sent.filter((s) => s.tokens.some((t) => t.userId === "keiko"));
  assert.equal(keikoPush.length, 1);
  assert.equal(keikoPush[0].msg.type, "publicRoom");
  assert.equal(keikoPush[0].msg.title, "🔴 Waqas Khan is live");
  assert.equal(keikoPush[0].msg.body, "Late Night Hallway");
  assert.equal(keikoPush[0].msg.url, "/room/room-pub-1");

  // Online foreground non-follower gets in-app notify:activity banner (no duplicate push)
  assert.equal(out["onlineMember"], "in-app");
  assert.equal(inAppEvents.filter((e) => e.userId === "onlineMember").length, 1);
  assert.equal(inAppEvents[0].notice.type, "publicRoom");
  assert.equal(inAppEvents[0].notice.roomId, "room-pub-1");
  assert.equal(sender.sent.filter((s) => s.tokens.some((t) => t.userId === "onlineMember")).length, 0);

  // Follower (Donny) and recent member get exactly ONE notification (never double-notified)
  assert.equal(out["donny"], "sent");
  assert.equal(sender.sent.filter((s) => s.tokens.some((t) => t.userId === "donny")).length, 1);
  assert.equal(out["recentUser"], "sent");
  assert.equal(sender.sent.filter((s) => s.tokens.some((t) => t.userId === "recentUser")).length, 1);

  // Host, bot, suspended, blocked are all excluded
  assert.equal(out["waqas"], undefined);
  assert.equal(out["bot1"], undefined);
  assert.equal(out["suspended1"], "skip:suspended");
  assert.equal(out["blocked1"], "skip:blocked");
  for (const excluded of ["waqas", "bot1", "suspended1", "blocked1"]) {
    assert.equal(sender.sent.filter((s) => s.tokens.some((t) => t.userId === excluded)).length, 0);
  }
});

test("private room NEVER broadcasts to anyone", async () => {
  const { notifier, sender, inAppEvents } = setup({
    members: ["waqas", "donny", "keiko"],
    followers: { waqas: ["donny"] },
    online: new Set(["keiko"]),
  });
  for (const id of ["waqas", "donny", "keiko"]) {
    await notifier.registerToken(id, `tok-priv-${id}-${"x".repeat(24)}`, "android");
  }

  const out = await notifier.roomStarted("room-priv-1", "Private Drop-in", "waqas", "private");
  assert.deepEqual(out, {});
  assert.equal(sender.sent.length, 0);
  assert.equal(inAppEvents.length, 0);
});

test("rejoining or re-triggering roomStarted for the same roomId is deduplicated across 6 hours", async () => {
  let clock = 1_700_000_000_000;
  const { notifier, sender } = setup({
    members: ["waqas", "keiko"],
    now: () => clock,
  });
  await notifier.registerToken("keiko", `tok-dedupe-keiko-${"x".repeat(24)}`, "android");

  const first = await notifier.roomStarted("room-dedupe-1", "Hallway Chat", "waqas", "public");
  assert.equal(first["keiko"], "sent");
  assert.equal(sender.sent.length, 1);

  // Even 10 minutes later (well past the 60s default dedupe), rejoining the same room must not re-spam
  clock += 10 * 60_000;
  const second = await notifier.roomStarted("room-dedupe-1", "Hallway Chat", "waqas", "public");
  assert.equal(second["keiko"], "skip:dedupe");
  assert.equal(sender.sent.length, 1);

  // A brand-new room DOES notify
  const third = await notifier.roomStarted("room-dedupe-2", "Second Room", "waqas", "public");
  assert.equal(third["keiko"], "sent");
  assert.equal(sender.sent.length, 2);

  // Sanity check constant
  assert.equal(PUBLIC_ROOM_DEDUPE_MS, 6 * 3600_000);
});

test("member who disables publicRoom preference is respected", async () => {
  const { notifier, sender } = setup({ members: ["waqas", "keiko"] });
  await notifier.registerToken("keiko", `tok-pref-keiko-${"x".repeat(24)}`, "android");
  await notifier.updatePrefs("keiko", { publicRoom: false });

  const out = await notifier.roomStarted("room-pref-1", "Opt-out Check", "waqas", "public");
  assert.equal(out["keiko"], "skip:pref");
  assert.equal(sender.sent.length, 0);
});

test("batched async fan-out notifies 55+ members cleanly", async () => {
  const members = ["waqas", ...Array.from({ length: 55 }, (_, i) => `m${i}`)];
  const { notifier, sender } = setup({ members });
  for (const id of members) {
    await notifier.registerToken(id, `tok-batch-${id}-${"x".repeat(24)}`, "android");
  }

  const out = await notifier.roomStarted("room-batch-1", "Big Hallway", "waqas", "public");
  assert.equal(Object.keys(out).length, 55);
  assert.equal(sender.sent.length, 55);
  for (let i = 0; i < 55; i++) assert.equal(out[`m${i}`], "sent");
});

test("followers and recent room members who disabled followedRoom/roomMemberActivity still receive publicRoom when publicRoom is on", async () => {
  const { notifier, sender, repo } = setup({
    members: ["waqas", "donny", "recentUser", "mutedAll"],
    followers: { waqas: ["donny", "mutedAll"] },
  });
  await repo.noteRoomMember("waqas", "recentUser", Date.now());
  for (const id of ["donny", "recentUser", "mutedAll"]) {
    await notifier.registerToken(id, `tok-fb-${id}-${"x".repeat(24)}`, "ios");
  }
  await notifier.updatePrefs("donny", { followedRoom: false, publicRoom: true });
  await notifier.updatePrefs("recentUser", { roomMemberActivity: false, recentRoom: false, publicRoom: true });
  await notifier.updatePrefs("mutedAll", { followedRoom: false, publicRoom: false });

  const out = await notifier.roomStarted("room-fb-1", "Open Mic", "waqas", "public");
  assert.equal(out["donny"], "sent");
  assert.equal(out["recentUser"], "sent");
  assert.equal(out["mutedAll"], "skip:pref");
  assert.equal(sender.sent.filter((s) => s.tokens.some((t) => t.userId === "donny")).length, 1);
  assert.equal(sender.sent.filter((s) => s.tokens.some((t) => t.userId === "recentUser")).length, 1);
  assert.equal(sender.sent.filter((s) => s.tokens.some((t) => t.userId === "mutedAll")).length, 0);
});

test("restarting a public room with the same title within 5 minutes is deduplicated, while different titles or later restarts notify", async () => {
  let clock = 1_700_000_000_000;
  const { notifier, sender } = setup({
    members: ["waqas", "keiko"],
    now: () => clock,
  });
  await notifier.registerToken("keiko", `tok-rst-ios-${"x".repeat(24)}`, "ios");
  await notifier.registerToken("keiko", `tok-rst-and-${"x".repeat(24)}`, "android");

  const first = await notifier.roomStarted("room-r1", "Late Night Jazz", "waqas", "public");
  assert.equal(first["keiko"], "sent");
  assert.equal(sender.sent.length, 1);
  assert.equal(sender.sent[0].tokens.length, 2); // both iOS and Android devices receive the push
  assert.equal(sender.sent[0].msg.channel, "rooms");
  assert.equal(sender.sent[0].msg.url, "/room/room-r1");

  // Same host restarts with same title (different case/whitespace) 2 minutes later -> deduped
  clock += 2 * 60_000;
  const restart = await notifier.roomStarted("room-r2", "  late night jazz ", "waqas", "public");
  assert.deepEqual(restart, {});
  assert.equal(sender.sent.length, 1);

  // Different room title from same host within the window -> NOT blocked
  const other = await notifier.roomStarted("room-r3", "Morning Coffee", "waqas", "public");
  assert.equal(other["keiko"], "sent");
  assert.equal(sender.sent.length, 2);

  // Same title after the 5-minute restart window -> notifies again
  clock += PUBLIC_ROOM_RESTART_DEDUPE_MS + 1000;
  const later = await notifier.roomStarted("room-r4", "Late Night Jazz", "waqas", "public");
  assert.equal(later["keiko"], "sent");
  assert.equal(sender.sent.length, 3);
});
