// Pure helper for store.appendCallMessage (kept side-effect free so tests can import it).
/** Which existing room card a call update rewrites (undefined = append a new card). Updates go to the room's newest
 *  card; fresh (middle ➕ post) appends unless the chat's newest message already is that room's card. */
export function callCardToUpdate<M extends { kind?: string; call?: { id: string } }>(list: readonly M[] | undefined, roomId: string, fresh: boolean): M | undefined {
  const latest = list?.findLast((m) => m.kind === "call" && m.call?.id === roomId);
  return fresh && latest && list?.at(-1) !== latest ? undefined : latest;
}
