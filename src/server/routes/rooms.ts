import { createHmac } from "crypto";
import { and, desc, eq, ilike, isNull, lt, or, sql, gt } from "drizzle-orm";
import { db, pool } from "@/db";
import { conversationMembers, conversations, files, roomMembers, rooms, users } from "@/db/schema";
import { ApiError, bad, color, forbidden, hub, int, notFound, oneOf, rateLimit, route, safeImageUrl, str, token, type DbUser } from "../core";
import {
  activityVisible,
  areFriends,
  award,
  blockState,
  broadcastPresence,
  friendIdsOf,
  getUsers,
  memberIdsOfConversation,
  myRooms,
  newId,
  notify,
  postMessage,
  pushConversation,
  roomMemberIds,
  serializeRooms,
  toLite,
} from "../services";
import { broadcastVoice, hubCleanupUser } from "./voice-cleanup";

type RoomRow = typeof rooms.$inferSelect;

const slug = (s: string) =>
  s
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 30) || "sala";

async function getRoom(id: string): Promise<RoomRow> {
  const [r] = await db.select().from(rooms).where(eq(rooms.id, id));
  if (!r) throw notFound("Sala não encontrada.");
  if (r.expiresAt && r.expiresAt.getTime() < Date.now()) {
    await destroyRoom(r, "A sala temporária expirou.");
    throw notFound("A sala temporária expirou.");
  }
  return r;
}

async function membership(roomId: string, userId: string) {
  const [m] = await db.select().from(roomMembers).where(and(eq(roomMembers.roomId, roomId), eq(roomMembers.userId, userId)));
  return m && !m.banned ? m : null;
}

async function requireRoomMember(roomId: string, userId: string) {
  const room = await getRoom(roomId);
  const m = await membership(roomId, userId);
  if (!m) throw forbidden("Você não está nesta sala.");
  return { room, m };
}
const isMod = (role: string) => role === "owner" || role === "mod";

async function destroyRoom(r: RoomRow, reason: string) {
  const ids = await roomMemberIds(r.id);
  hub.sendMany(ids, { t: "room:removed", roomId: r.id, reason });
  hub.voice.delete(r.id);
  if (r.conversationId) await db.delete(conversations).where(eq(conversations.id, r.conversationId));
  await db.delete(rooms).where(eq(rooms.id, r.id));
}

async function pushRoom(roomId: string) {
  hub.sendMany(await roomMemberIds(roomId), { t: "room", roomId });
}

const g = globalThis as unknown as { __sunnerSweep?: ReturnType<typeof setInterval> };
if (!g.__sunnerSweep) {
  g.__sunnerSweep = setInterval(async () => {
    try {
      const exp = await db.select().from(rooms).where(and(lt(rooms.expiresAt, new Date())));
      for (const r of exp) await destroyRoom(r, "A sala temporária expirou.");
    } catch {}
  }, 60_000);
  g.__sunnerSweep.unref?.();
}

async function createRoomRow(owner: DbUser, o: Partial<RoomRow> & { name: string }) {
  const id = `${slug(o.name)}-${token(3).toLowerCase().replace(/[^a-z0-9]/g, "x")}`;
  const convId = newId();
  const [room] = await db
    .insert(rooms)
    .values({
      id,
      name: o.name,
      description: o.description ?? "",
      imageUrl: o.imageUrl ?? null,
      kind: o.kind ?? "social",
      privacy: o.privacy ?? "public",
      temporary: o.temporary ?? false,
      expiresAt: o.expiresAt ?? null,
      maxMembers: o.maxMembers ?? 25,
      ownerId: owner.id,
      inviteCode: token(9),
      color: o.color ?? owner.accent,
      conversationId: convId,
    })
    .returning();
  await db.insert(conversations).values({ id: convId, kind: "room", title: o.name, roomId: id, createdBy: owner.id });
  await db.insert(roomMembers).values({ roomId: id, userId: owner.id, role: "owner" });
  await db.insert(conversationMembers).values({ conversationId: convId, userId: owner.id });
  return room;
}

/* -------------------------------- routes -------------------------------- */

route("GET", "/rooms", async (c) => ({ rooms: await myRooms(c.user.id) }));

route("GET", "/rooms/discover", async (c) => {
  const q = (c.query.get("q") ?? "").trim().slice(0, 60);
  const rows = await db
    .select()
    .from(rooms)
    .where(
      and(
        eq(rooms.privacy, "public"),
        or(isNull(rooms.expiresAt), gt(rooms.expiresAt, new Date())),
        q ? or(ilike(rooms.name, `%${q.replace(/[%_\\]/g, "\\$&")}%`), ilike(rooms.id, `${q.replace(/[%_\\]/g, "\\$&")}%`)) : undefined,
      ),
    )
    .orderBy(desc(rooms.createdAt))
    .limit(60);
  const list = await serializeRooms(rows, c.user.id);
  list.sort((a, b) => b.onlineCount - a.onlineCount);
  return { rooms: list.map((r) => (r.role ? r : { ...r, inviteCode: null })) };
});

route("GET", "/rooms/by-code/:code", async (c) => {
  const [r] = await db.select().from(rooms).where(eq(rooms.inviteCode, c.params.code));
  if (!r || (r.expiresAt && r.expiresAt.getTime() < Date.now())) throw notFound("Convite inválido ou expirado.");
  const [room] = await serializeRooms([r], c.user.id);
  return { room: { ...room, inviteCode: room.role ? room.inviteCode : null } };
});

route("POST", "/rooms", async (c) => {
  rateLimit(`mkroom:${c.user.id}`, 6, 600_000, "Você criou muitas salas em pouco tempo.");
  const b = await c.body();
  const name = str(b.name, "Nome da sala", { min: 2, max: 40 });
  const temporary = b.temporary === true;
  const hours = temporary ? int(b.durationHours, "Duração", 1, 72, 6) : 0;
  const owned = await pool.query("select count(*)::int n from rooms where owner_id=$1", [c.user.id]);
  if (owned.rows[0].n >= 30) throw bad("Limite de 30 salas por identidade.");
  const room = await createRoomRow(c.user, {
    name,
    description: str(b.description, "Descrição", { max: 300, optional: true, multiline: true }),
    kind: oneOf(b.kind, "Tipo", ["social", "text", "voice"], "social"),
    privacy: oneOf(b.privacy, "Privacidade", ["public", "private"], "public"),
    temporary,
    expiresAt: temporary ? new Date(Date.now() + hours * 3600_000) : null,
    maxMembers: int(b.maxMembers, "Limite", 2, 100, 25),
    imageUrl: safeImageUrl(b.imageUrl, "Imagem"),
    color: b.color ? color(b.color, "Cor") : c.user.accent,
  });
  await award(c.user.id, "first_room");
  await pushConversation(room.conversationId!, [c.user.id]);
  return { room: (await serializeRooms([room], c.user.id))[0] };
});

route("POST", "/rooms/join", async (c) => {
  rateLimit(`join:${c.user.id}`, 20, 60_000);
  const b = await c.body();
  let room: RoomRow | undefined;
  let viaCode = false;
  if (typeof b.code === "string" && b.code) {
    [room] = await db.select().from(rooms).where(eq(rooms.inviteCode, b.code.slice(0, 40)));
    viaCode = true;
  } else if (typeof b.roomId === "string") {
    [room] = await db.select().from(rooms).where(eq(rooms.id, b.roomId.slice(0, 80)));
  }
  if (!room) throw notFound("Sala não encontrada ou convite inválido.");
  room = await getRoom(room.id);
  const ex = await db.select().from(roomMembers).where(and(eq(roomMembers.roomId, room.id), eq(roomMembers.userId, c.user.id)));
  if (ex[0]?.banned) throw forbidden("Você foi removido desta sala.");
  if (!ex[0]) {
    if (room.privacy === "private" && !viaCode) throw forbidden("Esta sala é privada. Use um link de convite.");
    if (room.locked) throw forbidden("A sala está bloqueada para novas entradas.");
    const n = await pool.query("select count(*)::int n from room_members where room_id=$1 and banned=false", [room.id]);
    if (n.rows[0].n >= room.maxMembers) throw bad("A sala está cheia.");
    const owned = await pool.query("select count(*)::int n from room_members where user_id=$1 and banned=false", [c.user.id]);
    if (owned.rows[0].n >= 60) throw bad("Você participa de salas demais. Saia de alguma antes.");
    await db.insert(roomMembers).values({ roomId: room.id, userId: c.user.id });
    await db.insert(conversationMembers).values({ conversationId: room.conversationId!, userId: c.user.id }).onConflictDoNothing();
    await postMessage({ conversationId: room.conversationId!, authorId: c.user.id, content: "entrou na sala", kind: "system" });
    await pushConversation(room.conversationId!, [c.user.id]);
    await pushRoom(room.id);
    // tell friends (respecting activity privacy)
    if (room.privacy === "public") {
      const friends = await friendIdsOf(c.user.id);
      if (activityVisible(c.user, true, false))
        for (const f of friends) await notify(f, { type: "friend_room", title: `${c.user.displayName} entrou em ${room.name}`, data: { roomId: room.id }, coalesceKey: `${c.user.id}:${room.id}` });
    }
  }
  return { room: (await serializeRooms([room], c.user.id))[0] };
});

route("GET", "/rooms/:id", async (c) => {
  const room = await getRoom(c.params.id);
  const m = await membership(room.id, c.user.id);
  const [ser] = await serializeRooms([room], c.user.id);
  if (!m) return { room: { ...ser, inviteCode: room.privacy === "public" ? ser.inviteCode : null }, members: [], banned: [] };
  const mem = await db.select().from(roomMembers).where(eq(roomMembers.roomId, room.id));
  const us = new Map((await getUsers(mem.map((x) => x.userId))).map((u) => [u.id, u]));
  const members = mem
    .filter((x) => !x.banned && us.has(x.userId))
    .map((x) => ({
      user: toLite(us.get(x.userId)!, c.user.id),
      role: x.role as "owner" | "mod" | "member",
      mutedByMod: x.mutedByMod,
      online: hub.isOnline(x.userId),
      inVoice: !!hub.voice.get(room.id)?.has(x.userId),
    }))
    .sort((a, b) => Number(b.online) - Number(a.online) || a.user.displayName.localeCompare(b.user.displayName));
  const banned = isMod(m.role) ? mem.filter((x) => x.banned && us.has(x.userId)).map((x) => toLite(us.get(x.userId)!, c.user.id)) : [];
  return { room: ser, members, banned };
});

route("PATCH", "/rooms/:id", async (c) => {
  const { room, m } = await requireRoomMember(c.params.id, c.user.id);
  const b = await c.body();
  const set: Partial<RoomRow> = {};
  if (b.locked !== undefined) {
    if (!isMod(m.role)) throw forbidden("Apenas moderadores podem bloquear entradas.");
    set.locked = b.locked === true;
  }
  const ownerFields = ["name", "description", "imageUrl", "bannerUrl", "color", "kind", "privacy", "maxMembers", "temporary", "durationHours"];
  if (ownerFields.some((f) => b[f] !== undefined)) {
    if (m.role !== "owner") throw forbidden("Apenas o proprietário pode alterar estas configurações.");
    if (b.name !== undefined) set.name = str(b.name, "Nome da sala", { min: 2, max: 40 });
    if (b.description !== undefined) set.description = str(b.description, "Descrição", { max: 300, optional: true, multiline: true });
    if (b.imageUrl !== undefined) set.imageUrl = safeImageUrl(b.imageUrl, "Imagem");
    if (b.bannerUrl !== undefined) set.bannerUrl = safeImageUrl(b.bannerUrl, "Banner");
    if (b.color !== undefined) set.color = color(b.color, "Cor");
    if (b.kind !== undefined) set.kind = oneOf(b.kind, "Tipo", ["social", "text", "voice"]);
    if (b.privacy !== undefined) set.privacy = oneOf(b.privacy, "Privacidade", ["public", "private"]);
    if (b.maxMembers !== undefined) {
      const n = int(b.maxMembers, "Limite", 2, 100);
      const cnt = (await roomMemberIds(room.id)).length;
      if (n < cnt) throw bad(`A sala já tem ${cnt} participantes.`);
      set.maxMembers = n;
    }
    if (b.temporary !== undefined) {
      set.temporary = b.temporary === true;
      set.expiresAt = set.temporary ? new Date(Date.now() + int(b.durationHours, "Duração", 1, 72, 6) * 3600_000) : null;
    }
  }
  if (Object.keys(set).length) await db.update(rooms).set(set).where(eq(rooms.id, room.id));
  if (set.name && room.conversationId) await db.update(conversations).set({ title: set.name }).where(eq(conversations.id, room.conversationId));
  await pushRoom(room.id);
  if (room.conversationId) await pushConversation(room.conversationId);
  return { room: (await serializeRooms([await getRoom(room.id)], c.user.id))[0] };
});

route("DELETE", "/rooms/:id", async (c) => {
  const { room, m } = await requireRoomMember(c.params.id, c.user.id);
  if (m.role !== "owner") throw forbidden("Apenas o proprietário pode excluir a sala.");
  await destroyRoom(room, "A sala foi excluída pelo proprietário.");
  return { ok: true };
});

async function removeMember(room: RoomRow, userId: string, ban: boolean) {
  if (ban) await db.update(roomMembers).set({ banned: true, role: "member" }).where(and(eq(roomMembers.roomId, room.id), eq(roomMembers.userId, userId)));
  else await db.delete(roomMembers).where(and(eq(roomMembers.roomId, room.id), eq(roomMembers.userId, userId)));
  if (room.conversationId) await db.delete(conversationMembers).where(and(eq(conversationMembers.conversationId, room.conversationId), eq(conversationMembers.userId, userId)));
  const vm = hub.voice.get(room.id);
  if (vm?.has(userId)) {
    hubCleanupUser(userId);
  }
}

route("POST", "/rooms/:id/leave", async (c) => {
  const { room, m } = await requireRoomMember(c.params.id, c.user.id);
  const others = (await roomMemberIds(room.id)).filter((i) => i !== c.user.id);
  if (m.role === "owner") {
    if (!others.length) {
      await destroyRoom(room, "A sala foi encerrada.");
      return { ok: true };
    }
    const mods = await db.select().from(roomMembers).where(and(eq(roomMembers.roomId, room.id), eq(roomMembers.role, "mod")));
    const heir = mods.find((x) => !x.banned && x.userId !== c.user.id)?.userId ?? others[0];
    await db.update(roomMembers).set({ role: "owner" }).where(and(eq(roomMembers.roomId, room.id), eq(roomMembers.userId, heir)));
    await db.update(rooms).set({ ownerId: heir }).where(eq(rooms.id, room.id));
  }
  await postMessage({ conversationId: room.conversationId!, authorId: c.user.id, content: "saiu da sala", kind: "system" });
  await removeMember(room, c.user.id, false);
  hub.send(c.user.id, { t: "room:removed", roomId: room.id });
  await pushRoom(room.id);
  return { ok: true };
});

async function modAction(c: { user: DbUser; params: Record<string, string>; body: () => Promise<Record<string, unknown>> }) {
  const { room, m } = await requireRoomMember(c.params.id, c.user.id);
  if (!isMod(m.role)) throw forbidden("Apenas moderadores podem fazer isso.");
  const b = await c.body();
  const target = str(b.userId, "Usuário", { max: 64 });
  const tm = await membership(room.id, target);
  if (!tm) throw notFound("Participante não encontrado.");
  if (tm.role === "owner") throw forbidden("Não é possível agir sobre o proprietário.");
  if (tm.role === "mod" && m.role !== "owner") throw forbidden("Apenas o proprietário pode agir sobre moderadores.");
  if (target === c.user.id) throw bad("Você não pode fazer isso consigo mesmo.");
  return { room, b, target };
}

route("POST", "/rooms/:id/kick", async (c) => {
  const { room, b, target } = await modAction(c);
  const ban = b.ban === true;
  await removeMember(room, target, ban);
  hub.send(target, { t: "room:removed", roomId: room.id, reason: ban ? "Você foi banido desta sala." : "Você foi removido da sala." });
  await pushRoom(room.id);
  return { ok: true };
});

route("POST", "/rooms/:id/unban", async (c) => {
  const { room, m } = await requireRoomMember(c.params.id, c.user.id);
  if (!isMod(m.role)) throw forbidden();
  const b = await c.body();
  await db.delete(roomMembers).where(and(eq(roomMembers.roomId, room.id), eq(roomMembers.userId, str(b.userId, "Usuário", { max: 64 })), eq(roomMembers.banned, true)));
  await pushRoom(room.id);
  return { ok: true };
});

route("POST", "/rooms/:id/mute", async (c) => {
  const { room, b, target } = await modAction(c);
  const muted = b.muted === true;
  await db.update(roomMembers).set({ mutedByMod: muted }).where(and(eq(roomMembers.roomId, room.id), eq(roomMembers.userId, target)));
  const st = hub.voice.get(room.id)?.get(target);
  if (st && muted) {
    st.muted = true;
    await broadcastVoice(room.id);
  }
  hub.send(target, { t: "room", roomId: room.id });
  await pushRoom(room.id);
  return { ok: true };
});

route("POST", "/rooms/:id/role", async (c) => {
  const { room, m } = await requireRoomMember(c.params.id, c.user.id);
  if (m.role !== "owner") throw forbidden("Apenas o proprietário define moderadores.");
  const b = await c.body();
  const target = str(b.userId, "Usuário", { max: 64 });
  const role = oneOf(b.role, "Função", ["mod", "member"]);
  const tm = await membership(room.id, target);
  if (!tm || tm.role === "owner") throw bad("Participante inválido.");
  await db.update(roomMembers).set({ role }).where(and(eq(roomMembers.roomId, room.id), eq(roomMembers.userId, target)));
  await pushRoom(room.id);
  return { ok: true };
});

route("POST", "/rooms/:id/transfer", async (c) => {
  const { room, m } = await requireRoomMember(c.params.id, c.user.id);
  if (m.role !== "owner") throw forbidden("Apenas o proprietário pode transferir a sala.");
  const b = await c.body();
  const target = str(b.userId, "Usuário", { max: 64 });
  const tm = await membership(room.id, target);
  if (!tm || target === c.user.id) throw bad("Participante inválido.");
  await db.update(roomMembers).set({ role: "owner" }).where(and(eq(roomMembers.roomId, room.id), eq(roomMembers.userId, target)));
  await db.update(roomMembers).set({ role: "mod" }).where(and(eq(roomMembers.roomId, room.id), eq(roomMembers.userId, c.user.id)));
  await db.update(rooms).set({ ownerId: target }).where(eq(rooms.id, room.id));
  const [t] = await getUsers([target]);
  await postMessage({ conversationId: room.conversationId!, authorId: c.user.id, content: `transferiu a propriedade da sala para ${t?.displayName ?? "outro participante"}`, kind: "system" });
  await pushRoom(room.id);
  return { ok: true };
});

route("POST", "/rooms/:id/invite", async (c) => {
  rateLimit(`inv:${c.user.id}`, 30, 600_000);
  const { room } = await requireRoomMember(c.params.id, c.user.id);
  const b = await c.body();
  if (!Array.isArray(b.userIds) || b.userIds.length > 30) throw bad("Seleção inválida.");
  let sent = 0;
  let skipped = 0;
  for (const id of b.userIds as unknown[]) {
    if (typeof id !== "string") continue;
    const [u] = await getUsers([id]);
    if (!u || u.id === c.user.id) continue;
    const bs = await blockState(c.user.id, u.id);
    const p = u.settings.privacy.invites;
    const ok = !bs.iBlocked && !bs.blockedMe && (p === "everyone" || (p === "friends" && (await areFriends(c.user.id, u.id))));
    if (!ok || (await membership(room.id, u.id))) {
      skipped++;
      continue;
    }
    await notify(u.id, { type: "invite", title: `${c.user.displayName} convidou você para ${room.name}`, body: room.description.slice(0, 80), data: { roomId: room.id, code: room.inviteCode } });
    sent++;
  }
  return { sent, skipped };
});

route("POST", "/rooms/:id/regenerate-invite", async (c) => {
  const { room, m } = await requireRoomMember(c.params.id, c.user.id);
  if (!isMod(m.role)) throw forbidden();
  await db.update(rooms).set({ inviteCode: token(9) }).where(eq(rooms.id, room.id));
  await pushRoom(room.id);
  return { ok: true };
});

route("POST", "/rooms/:id/react", async (c) => {
  rateLimit(`rreact:${c.user.id}`, 25, 10_000);
  const { room } = await requireRoomMember(c.params.id, c.user.id);
  const b = await c.body();
  const emoji = str(b.emoji, "Emoji", { max: 16 });
  if (!/\p{Extended_Pictographic}/u.test(emoji)) throw bad("Emoji inválido.");
  hub.sendMany(await roomMemberIds(room.id), { t: "reaction", conversationId: room.conversationId, from: c.user.id, fromName: c.user.displayName, emoji });
  return { ok: true };
});

/* --------------------------- calls (DM → voice) ------------------------- */

route("POST", "/calls", async (c) => {
  rateLimit(`call:${c.user.id}`, 8, 300_000, "Muitas chamadas em pouco tempo.");
  const b = await c.body();
  const [u] = await getUsers([str(b.userId, "Usuário", { max: 64 })]);
  if (!u || u.id === c.user.id) throw notFound("Usuário não encontrado.");
  const bs = await blockState(c.user.id, u.id);
  if (bs.iBlocked || bs.blockedMe) throw forbidden("Não é possível ligar para este usuário.");
  const p = u.settings.privacy.invites;
  if (p === "nobody" || (p === "friends" && !(await areFriends(c.user.id, u.id)))) throw forbidden("Este usuário não aceita convites seus.");
  const room = await createRoomRow(c.user, {
    name: `Chamada · ${c.user.displayName}`,
    kind: "voice",
    privacy: "private",
    temporary: true,
    expiresAt: new Date(Date.now() + 3 * 3600_000),
    maxMembers: 8,
  });
  await pushConversation(room.conversationId!, [c.user.id]);
  await notify(u.id, { type: "call", title: `${c.user.displayName} está chamando você`, body: "Toque para entrar na chamada de voz", data: { roomId: room.id, code: room.inviteCode, ring: true } });
  return { room: (await serializeRooms([room], c.user.id))[0] };
});

/* ---------------------------------- voice ------------------------------- */

route("GET", "/voice/ice", async (c) => {
  const stun = (process.env.STUN_URLS ?? "stun:stun.l.google.com:19302,stun:stun.cloudflare.com:3478").split(",").map((s) => s.trim()).filter(Boolean);
  const iceServers: { urls: string[]; username?: string; credential?: string }[] = [{ urls: stun }];
  const turn = (process.env.TURN_URLS ?? "").split(",").map((s) => s.trim()).filter(Boolean);
  if (turn.length) {
    if (process.env.TURN_SECRET) {
      const username = `${Math.floor(Date.now() / 1000) + 6 * 3600}:${c.user.id}`;
      iceServers.push({ urls: turn, username, credential: createHmac("sha1", process.env.TURN_SECRET).update(username).digest("base64") });
    } else if (process.env.TURN_USERNAME && process.env.TURN_CREDENTIAL) {
      iceServers.push({ urls: turn, username: process.env.TURN_USERNAME, credential: process.env.TURN_CREDENTIAL });
    }
  }
  return { iceServers, turnConfigured: iceServers.length > 1 };
});

route("POST", "/voice/join", async (c) => {
  rateLimit(`vjoin:${c.user.id}`, 20, 60_000);
  const b = await c.body();
  const { room, m } = await requireRoomMember(str(b.roomId, "Sala", { max: 80 }), c.user.id);
  if (room.kind === "text") throw bad("Esta é uma sala apenas de texto.");
  const cur = hub.voice.get(room.id) ?? new Map();
  if (!cur.has(c.user.id) && cur.size >= 10) throw bad("A sala de voz atingiu o limite de 10 participantes simultâneos (malha WebRTC).");
  hubCleanupUser(c.user.id);
  const map = hub.voice.get(room.id) ?? new Map();
  const first = map.size === 0;
  map.set(c.user.id, { muted: m.mutedByMod, deafened: false, screen: false, since: Date.now() });
  hub.voice.set(room.id, map);
  await broadcastVoice(room.id);
  await broadcastPresence(c.user.id);
  await award(c.user.id, "first_voice");
  if (first && room.privacy === "public") {
    for (const id of await roomMemberIds(room.id))
      if (id !== c.user.id) await notify(id, { type: "call", title: `${c.user.displayName} iniciou voz em ${room.name}`, data: { roomId: room.id }, coalesceKey: `voice:${room.id}` });
  }
  return { participants: [...map].map(([userId, s]) => ({ userId, muted: s.muted, deafened: s.deafened, screen: s.screen })), forcedMute: m.mutedByMod };
});

route("POST", "/voice/leave", async (c) => {
  hubCleanupUser(c.user.id);
  await broadcastPresence(c.user.id);
  return { ok: true };
});

route("POST", "/voice/state", async (c) => {
  rateLimit(`vstate:${c.user.id}`, 60, 10_000);
  const b = await c.body();
  const roomId = str(b.roomId, "Sala", { max: 80 });
  const st = hub.voice.get(roomId)?.get(c.user.id);
  if (!st) throw bad("Você não está nesta chamada.");
  const m = await membership(roomId, c.user.id);
  st.muted = b.muted === true || !!m?.mutedByMod;
  st.deafened = b.deafened === true;
  st.screen = b.screen === true;
  await broadcastVoice(roomId);
  return { ok: true, forcedMute: !!m?.mutedByMod };
});

route("POST", "/voice/signal", async (c) => {
  rateLimit(`vsig:${c.user.id}`, 600, 10_000);
  const b = await c.body();
  const roomId = str(b.roomId, "Sala", { max: 80 });
  const to = str(b.to, "Destino", { max: 64 });
  const map = hub.voice.get(roomId);
  if (!map?.has(c.user.id) || !map.has(to)) throw forbidden("Participantes não estão na mesma chamada.");
  if (JSON.stringify(b.data ?? null).length > 60_000) throw bad("Sinal grande demais.");
  hub.send(to, { t: "signal", roomId, from: c.user.id, data: b.data });
  return { ok: true };
});

route("POST", "/sound", async (c) => {
  rateLimit(`sound:${c.user.id}`, 6, 10_000, "Calma! O soundboard está com limite de uso.");
  const b = await c.body();
  const conversationId = str(b.conversationId, "Conversa", { max: 64 });
  const ids = await memberIdsOfConversation(conversationId);
  if (!ids.includes(c.user.id)) throw forbidden();
  const soundId = str(b.soundId, "Som", { max: 40 });
  if (!/^[a-zA-Z0-9_-]{1,40}$/.test(soundId)) throw bad("Som inválido.");
  let fileId: string | undefined;
  if (typeof b.fileId === "string" && b.fileId) {
    const [f] = await db.select({ ownerId: files.ownerId, mime: files.mime }).from(files).where(eq(files.id, b.fileId.slice(0, 60)));
    if (!f || f.ownerId !== c.user.id || !f.mime.startsWith("audio/")) throw bad("Arquivo de som inválido.");
    fileId = b.fileId;
  }
  const [conv] = await db.select().from(conversations).where(eq(conversations.id, conversationId));
  let audience = ids.filter((i) => hub.isOnline(i));
  if (conv?.roomId) {
    const vm = hub.voice.get(conv.roomId);
    if (vm?.size) audience = [...vm.keys()];
  }
  hub.sendMany(audience, { t: "sound", roomId: conv?.roomId ?? "", conversationId, from: c.user.id, fromName: c.user.displayName, soundId, fileId, name: typeof b.name === "string" ? b.name.slice(0, 40) : undefined });
  return { ok: true, listeners: audience.length };
});

export { sql, ApiError };
