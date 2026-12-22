// Wires the Notifier to the Store. Created after store.init() so migration 007 has run.
import { store } from "../store";
import { isSuspended } from "../adminModeration";
import { firebaseConfigured } from "../firebase";
import { Notifier, type InAppNotice } from "./notifier";
import { MemoryPushRepo, PgPushRepo, type PushRepo } from "./repo";
import { FcmSender, MemorySender, type PushSender } from "./sender";

let notifier: Notifier | null = null;
let isForeground: (userId: string) => boolean = () => false;

export function setForegroundCheck(fn: (userId: string) => boolean) {
  isForeground = fn;
}

/** realtime.ts plugs in the WebSocket fan-out for in-app notices ("notify:activity") */
let inAppSink: ((userId: string, n: InAppNotice) => boolean) | null = null;
export function setInAppSink(fn: ((userId: string, n: InAppNotice) => boolean) | null) {
  inAppSink = fn;
}

export function initPush(opts: { repo?: PushRepo; sender?: PushSender } = {}) {
  const repo = opts.repo ?? (process.env.DATABASE_URL ? new PgPushRepo(process.env.DATABASE_URL) : new MemoryPushRepo());
  const sender = opts.sender ?? (firebaseConfigured() ? new FcmSender() : new MemorySender());
  notifier = new Notifier({
    repo,
    sender,
    isForeground: (id) => isForeground(id),
    userName: (id) => store.users.get(id)?.name ?? null,
    userHandle: (id) => store.users.get(id)?.username ?? null,
    followerIds: (id) => store.followerIds(id),
    followingIds: (id) => store.followingIds(id),
    memberIds: function* () {
      for (const u of store.users.values()) if (!u.isBot && !isSuspended(u.id)) yield u.id;
    },
    isSuspended: (id) => isSuspended(id),
    usersWithPhones: function* () {
      for (const u of store.users.values()) if (!u.isBot && u.phone) yield [u.id, u.phone] as [string, string];
    },
    isBot: (id) => store.users.get(id)?.isBot ?? false,
    badgeCount: (id) => store.unreadDmCount(id),
    inApp: (id, n) => inAppSink?.(id, n) ?? false,
    blocked: (a, b) => store.isBlockedEither(a, b),
  });
  console.log(`[push] ${sender.name === "fcm" ? "FCM HTTP v1 (firebase-admin)" : "disabled (no FIREBASE_SERVICE_ACCOUNT_JSON) — pushes are recorded, not sent"}; storage ${repo instanceof PgPushRepo ? "Postgres" : "memory"}`);
  const purge = setInterval(() => void repo.purgeExpiredHashes().catch(() => {}), 3600_000);
  purge.unref();
  void repo.purgeExpiredHashes().catch(() => {});
  return notifier;
}

export function push(): Notifier | null {
  return notifier;
}

/** fire-and-forget: notifications never break the action that triggered them */
export function bg(p: Promise<unknown> | null | undefined) {
  p?.catch((err) => console.warn("[push] failed:", (err as Error).message));
}
