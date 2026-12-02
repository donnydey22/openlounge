// Google-Meet-style room codes for the middle ➕ "Post an Open Lounge call link" (Donny t6339u/t6341u):
// https://openlounge.app/r/abc-defg-hij, three random lowercase segments (3-4-3), a NEW code for every post.
// The code is the room id itself (call_links.id, text PK), so it is never reused: the insert fails on a duplicate
// and the caller draws again. 26^10 ≈ 1.4e14 codes; crypto.randomInt is uniform (no modulo bias).
import { randomInt } from "node:crypto";

export const CALL_SLUG_RE = /^[a-z]{3}-[a-z]{4}-[a-z]{3}$/;
const A = "abcdefghijklmnopqrstuvwxyz";

const seg = (n: number, rnd: (max: number) => number) => Array.from({ length: n }, () => A[rnd(26)]).join("");

/** A fresh 3-4-3 code. `rnd` is injectable for tests only. */
export function newCallSlug(rnd: (max: number) => number = (max) => randomInt(max)): string {
  return `${seg(3, rnd)}-${seg(4, rnd)}-${seg(3, rnd)}`;
}

export const isCallSlug = (id: unknown): id is string => typeof id === "string" && CALL_SLUG_RE.test(id);

/** Full URL of a middle-➕ unique room (https://openlounge.app/r/abc-defg-hij), or null for a header-ring /call/<id>.
 *  Donny t6366u: these posts render as a plain autolinked text message, never the "Open Lounge call" card. */
export function postedCallLinkUrl(url: unknown): string | null {
  if (typeof url !== "string" || !url) return null;
  try {
    const raw = /^https?:\/\//i.test(url) ? url : `https://openlounge.app${url.startsWith("/") ? url : `/${url}`}`;
    const u = new URL(raw);
    const m = /^\/r\/([a-z]{3}-[a-z]{4}-[a-z]{3})\/?$/.exec(u.pathname);
    return m ? `https://openlounge.app/r/${m[1]}` : null;
  } catch {
    return null;
  }
}
