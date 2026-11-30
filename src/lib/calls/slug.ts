// Client copy of server/calls/slug.ts's pattern: a posted (unique) call room id, openlounge.app/r/abc-defg-hij.
export const CALL_SLUG_RE = /^[a-z]{3}-[a-z]{4}-[a-z]{3}$/;
export const isCallSlug = (id: unknown): id is string => typeof id === "string" && CALL_SLUG_RE.test(id);

/** The one page path for a call room: posted unique rooms live at /r/<code>, the pair's ring room at /call/<id>. */
export const callPagePath = (id: string) => (isCallSlug(id) ? `/r/${id}` : `/call/${id}`);
