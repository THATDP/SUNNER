import { hub } from "../core";
import { roomMemberIds } from "../services";

export async function broadcastVoice(roomId: string) {
  const m = hub.voice.get(roomId);
  const participants = m ? [...m].map(([userId, s]) => ({ userId, muted: s.muted, deafened: s.deafened, screen: s.screen })) : [];
  hub.sendMany(await roomMemberIds(roomId), { t: "voice", roomId, participants });
}

/** Removes a user from every voice room (disconnect / leave / identity removal). */
export function hubCleanupUser(userId: string) {
  for (const [roomId, m] of [...hub.voice]) {
    if (m.delete(userId)) {
      if (!m.size) hub.voice.delete(roomId);
      for (const id of m.keys()) hub.send(id, { t: "signal", roomId, from: userId, data: { type: "bye" } });
      void broadcastVoice(roomId).catch(() => {});
    }
  }
}
