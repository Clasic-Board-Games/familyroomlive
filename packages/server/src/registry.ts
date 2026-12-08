/**
 * Who is seated where, for voice tokens. In-process only: run one game server process,
 * or move this to Redis presence if you scale out.
 */
const tables = new Map<string, Set<string>>();

export const seatRegistry = {
  set(roomId: string, playerIds: string[]) { tables.set(roomId, new Set(playerIds)); },
  remove(roomId: string) { tables.delete(roomId); },
  isSeated(roomId: string, playerId: string) { return tables.get(roomId)?.has(playerId) ?? false; },
};
