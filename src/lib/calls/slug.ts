// Client copy of server/calls/slug.ts's pattern: a posted (unique) call room id, openlounge.app/r/abc-defg-hij.
export const CALL_SLUG_RE = /^[a-z]{3}-[a-z]{4}-[a-z]{3}$/;
export const isCallSlug = (id: unknown): id is string => typeof id === "string" && CALL_SLUG_RE.test(id);

/** The one page path for a call room: posted unique rooms live at /r/<code>, the pair's ring room at /call/<id>. */
export const callPagePath = (id: string) => (isCallSlug(id) ? `/r/${id}` : `/call/${id}`);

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
