// Client copy of server/calls/slug.ts's pattern: a posted (unique) call room id, openlounge.app/r/abc-defg-hij.
export const CALL_SLUG_RE = /^[a-z]{3}-[a-z]{4}-[a-z]{3}$/;
export const isCallSlug = (id: unknown): id is string => typeof id === "string" && CALL_SLUG_RE.test(id);
