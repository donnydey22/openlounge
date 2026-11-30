// Stale page guard (Donny t6333u, Nov 29 2026): the native apps keep one WebView page alive for days, so after a web
// deploy a phone could keep running old call code (Keiko's phone still showed the pre-round-4 "Couldn't open the call
// room" error hours after the fix went live). The page remembers the server build it loaded from and, when the app
// comes back to the foreground or the socket reconnects, reloads itself if the server build changed. Never during a
// call or while a call screen is up; never more than once per build.
import { NATIVE_VISIBILITY_EVENT } from "@/lib/realtime";

export const VERSION_PATH = "/api/version";
const KEY = "ol:stale-reload";

async function serverBuild(): Promise<string | null> {
  try {
    const r = await fetch(VERSION_PATH, { cache: "no-store", credentials: "omit" });
    if (!r.ok) return null;
    const j = (await r.json()) as { build?: unknown };
    return typeof j.build === "string" && j.build ? j.build : null;
  } catch {
    return null;
  }
}

/** Pure decision (unit-tested): reload only when both builds are known, they differ, no call UI is up, and this
 *  build has not already triggered a reload (a deploy that keeps flapping can't loop the page). */
export function shouldReload(loaded: string | null, current: string | null, inCall: boolean, alreadyFor: string | null): boolean {
  return !!loaded && !!current && loaded !== current && !inCall && alreadyFor !== current;
}

export function installStaleReload(inCall: () => boolean): { dispose: () => void; check: () => void } {
  if (typeof window === "undefined") return { dispose: () => {}, check: () => {} };
  let loaded: string | null = null;
  let checking = false;
  void serverBuild().then((b) => { loaded = b; });
  const check = async () => {
    if (checking || document.visibilityState === "hidden") return;
    checking = true;
    try {
      if (!loaded) { loaded = await serverBuild(); return; }
      const current = await serverBuild();
      let already: string | null = null;
      try { already = sessionStorage.getItem(KEY); } catch { /* private mode */ }
      if (!shouldReload(loaded, current, inCall(), already)) return;
      try { sessionStorage.setItem(KEY, current!); } catch { /* private mode */ }
      window.location.reload();
    } finally {
      checking = false;
    }
  };
  const onVis = () => { if (document.visibilityState === "visible") void check(); };
  const onNative = (e: Event) => { if ((e as CustomEvent<{ visible?: boolean }>).detail?.visible !== false) void check(); };
  document.addEventListener("visibilitychange", onVis);
  window.addEventListener(NATIVE_VISIBILITY_EVENT, onNative);
  window.addEventListener("online", onVis);
  return {
    // check() is also called on every socket reconnect: a deploy restarts the server, so every client reconnects.
    check: () => void check(),
    dispose: () => {
      document.removeEventListener("visibilitychange", onVis);
      window.removeEventListener(NATIVE_VISIBILITY_EVENT, onNative);
      window.removeEventListener("online", onVis);
    },
  };
}
