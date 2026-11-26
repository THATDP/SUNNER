import { and, desc, eq, ilike, inArray, or } from "drizzle-orm";
import { db, pool } from "@/db";
import { blocks, conversations, friendships, notifications, reports, rooms, users, messageFavorites, type ServerSettings } from "@/db/schema";
import { DECORATIONS } from "@/lib/constants";
import type { FriendsPayload, Me } from "@/lib/types";
import {
  bad,
  color,
  COOKIE,
  forbidden,
  notFound,
  oneOf,
  rateLimit,
  readCookie,
  route,
  safeImageUrl,
  sessionCookie,
  sha256,
  str,
  token,
  userFromKey,
  type DbUser,
} from "../core";
import {
  award,
  broadcastPresence,
  blockState,
  DEFAULT_SETTINGS,
  getUsers,
  listConversations,
  myRooms,
  newId,
  notify,
  presenceAudience,
  serializeNotification,
  serializeUser,
  serializeUsers,
} from "../services";
import { hub } from "../core";
import { hubCleanupUser } from "./voice-cleanup";

export async function serializeMe(u: DbUser): Promise<Me> {
  const pub = await serializeUser(u, u.id);
  return { ...pub, availability: u.availability as Me["availability"], settings: u.settings };
}

async function friendsPayload(me: string): Promise<FriendsPayload> {
  const rows = await db
    .select()
    .from(friendships)
    .where(or(eq(friendships.requesterId, me), eq(friendships.addresseeId, me)));
  const bl = await db.select().from(blocks).where(eq(blocks.blockerId, me));
  const otherIds = [...new Set([...rows.map((r) => (r.requesterId === me ? r.addresseeId : r.requesterId)), ...bl.map((b) => b.blockedId)])];
  const pub = new Map((await serializeUsers(await getUsers(otherIds), me)).map((u) => [u.id, u]));
  const out: FriendsPayload = { friends: [], incoming: [], outgoing: [], blocked: [] };
  for (const r of rows) {
    const other = r.requesterId === me ? r.addresseeId : r.requesterId;
    const u = pub.get(other);
    if (!u || u.relation === "blocked" || u.relation === "blocked_by") continue;
    if (r.status === "accepted") out.friends.push({ user: u, favorite: r.requesterId === me ? r.favRequester : r.favAddressee, since: r.createdAt.toISOString() });
    else if (r.addresseeId === me) out.incoming.push(u);
    else out.outgoing.push(u);
  }
  for (const b of bl) {
    const u = pub.get(b.blockedId);
    if (u) out.blocked.push(u);
  }
  return out;
}

function mergeSettings(cur: ServerSettings, b: Record<string, unknown>): ServerSettings {
  const next: ServerSettings = JSON.parse(JSON.stringify(cur));
  const p = (b.privacy ?? {}) as Record<string, unknown>;
  if (p.friendRequests !== undefined) next.privacy.friendRequests = oneOf(p.friendRequests, "friendRequests", ["everyone", "nobody"]);
  if (p.messages !== undefined) next.privacy.messages = oneOf(p.messages, "messages", ["everyone", "friends", "nobody"]);
  if (p.invites !== undefined) next.privacy.invites = oneOf(p.invites, "invites", ["everyone", "friends", "nobody"]);
  if (p.shareActivity !== undefined) next.privacy.shareActivity = oneOf(p.shareActivity, "shareActivity", ["everyone", "friends", "nobody"]);
  if (p.showPresence !== undefined) next.privacy.showPresence = p.showPresence === true;
  const n = (b.notif ?? {}) as Record<string, unknown>;
  for (const k of Object.keys(next.notif) as (keyof ServerSettings["notif"])[]) if (n[k] !== undefined) next.notif[k] = n[k] === true;
  if (b.mutedUsers !== undefined) {
    if (!Array.isArray(b.mutedUsers) || b.mutedUsers.length > 300) throw bad("Lista de silenciados inválida.");
    next.mutedUsers = b.mutedUsers.filter((x): x is string => typeof x === "string" && x.length < 64);
  }
  return next;
}

async function genHandle() {
  const words = ["brasa", "ambar", "aurora", "faisca", "sol", "luz", "raio", "alvorada", "mel", "dourado"];
  for (let i = 0; i < 20; i++) {
    const h = `${words[Math.floor(Math.random() * words.length)]}_${Math.floor(1000 + Math.random() * 9000)}`;
    const [ex] = await db.select({ id: users.id }).from(users).where(eq(users.handle, h));
    if (!ex) return h;
  }
  return `sunner_${token(5).toLowerCase().replace(/[^a-z0-9]/g, "x")}`;
}

/* ------------------------------ identity ------------------------------- */

route(
  "POST",
  "/identity",
  async (c) => {
    rateLimit(`idn:${c.ip}`, 15, 3600_000, "Muitas identidades criadas deste endereço. Tente mais tarde.");
    const b = await c.body();
    const handle = await genHandle();
    const key = "snr_" + token(32);
    const id = newId();
    const displayName = b.displayName ? str(b.displayName, "Nome", { max: 32 }) : `Visitante ${handle.split("_")[1]}`;
    const [u] = await db
      .insert(users)
      .values({ id, handle, displayName, keyHash: sha256(key), settings: DEFAULT_SETTINGS, achievements: ["welcome"] })
      .returning();
    c.cookies.push(sessionCookie(c.req, key));
    return { key, me: await serializeMe(u) };
  },
  { auth: false },
);

route(
  "POST",
  "/identity/recover",
  async (c) => {
    rateLimit(`rec:${c.ip}`, 10, 600_000, "Muitas tentativas de recuperação. Aguarde alguns minutos.");
    const b = await c.body();
    const key = str(b.key, "Chave", { max: 120 });
    const u = await userFromKey(key);
    if (!u) throw new (await import("../core")).ApiError(401, "Chave de recuperação inválida.");
    c.cookies.push(sessionCookie(c.req, key));
    return { key, me: await serializeMe(u) };
  },
  { auth: false },
);

route("POST", "/identity/session", async (c) => {
  // Re-issues the cookie after validating it (used to refresh Max-Age).
  const key = readCookie(c.req, COOKIE);
  if (key) c.cookies.push(sessionCookie(c.req, key));
  return { ok: true };
});

route("POST", "/identity/reveal", async (c) => {
  rateLimit(`rev:${c.user.id}`, 10, 600_000);
  return { key: readCookie(c.req, COOKIE) };
});

route("POST", "/identity/rotate", async (c) => {
  rateLimit(`rot:${c.user.id}`, 5, 3600_000);
  const key = "snr_" + token(32);
  await db.update(users).set({ keyHash: sha256(key) }).where(eq(users.id, c.user.id));
  c.cookies.push(sessionCookie(c.req, key));
  return { key };
});

route("POST", "/identity/signout", async (c) => {
  c.cookies.push(sessionCookie(c.req, null));
  return { ok: true };
});

route("POST", "/me/delete", async (c) => {
  const b = await c.body();
  if (b.confirm !== c.user.handle) throw bad("Confirmação incorreta.");
  const owned = await db.select().from(rooms).where(eq(rooms.ownerId, c.user.id));
  for (const r of owned) {
    const ids = await pool.query("select user_id from room_members where room_id=$1", [r.id]);
    for (const x of ids.rows) hub.send(x.user_id, { t: "room:removed", roomId: r.id, reason: "O dono excluiu a identidade." });
    if (r.conversationId) await db.delete(conversations).where(eq(conversations.id, r.conversationId));
  }
  hubCleanupUser(c.user.id);
  const { friends, others } = await presenceAudience(c.user.id);
  await db.delete(users).where(eq(users.id, c.user.id));
  for (const id of [...friends, ...others]) hub.send(id, { t: "friends" });
  c.cookies.push(sessionCookie(c.req, null));
  return { ok: true };
});

/* -------------------------------- profile ------------------------------ */

route("GET", "/me", async (c) => ({ me: await serializeMe(c.user) }));

route("PATCH", "/me", async (c) => {
  rateLimit(`prof:${c.user.id}`, 40, 60_000);
  const b = await c.body();
  const set: Partial<typeof users.$inferInsert> = {};
  if (b.displayName !== undefined) set.displayName = str(b.displayName, "Nome", { max: 32 });
  if (b.handle !== undefined) {
    const h = String(b.handle).toLowerCase();
    if (!/^[a-z0-9_]{3,24}$/.test(h)) throw bad("Nome de usuário: 3–24 caracteres (letras minúsculas, números e _).");
    if (h !== c.user.handle) {
      const [ex] = await db.select({ id: users.id }).from(users).where(eq(users.handle, h));
      if (ex) throw bad("Este nome de usuário já está em uso.");
      set.handle = h;
    }
  }
  if (b.bio !== undefined) set.bio = str(b.bio, "Biografia", { max: 300, optional: true, multiline: true });
  if (b.statusText !== undefined) set.statusText = str(b.statusText, "Status", { max: 80, optional: true });
  if (b.accent !== undefined) set.accent = color(b.accent, "Cor de destaque");
  if (b.avatarUrl !== undefined) set.avatarUrl = safeImageUrl(b.avatarUrl, "Foto");
  if (b.bannerUrl !== undefined) set.bannerUrl = safeImageUrl(b.bannerUrl, "Banner");
  if (b.availability !== undefined) set.availability = oneOf(b.availability, "Disponibilidade", ["online", "idle", "dnd", "invisible"]);
  if (b.decorations !== undefined) {
    if (!Array.isArray(b.decorations) || b.decorations.length > 3 || b.decorations.some((d: unknown) => typeof d !== "string" || !(d in DECORATIONS))) throw bad("Decorações inválidas.");
    set.decorations = b.decorations;
  }
  if (Object.keys(set).length) await db.update(users).set(set).where(eq(users.id, c.user.id));
  const [u] = await db.select().from(users).where(eq(users.id, c.user.id));
  await broadcastPresence(u.id);
  const { friends, others } = await presenceAudience(u.id);
  hub.sendMany([...friends, ...others], { t: "profile", userId: u.id });
  return { me: await serializeMe(u) };
});

route("PATCH", "/me/settings", async (c) => {
  const b = await c.body();
  const next = mergeSettings(c.user.settings, b);
  await db.update(users).set({ settings: next }).where(eq(users.id, c.user.id));
  const [u] = await db.select().from(users).where(eq(users.id, c.user.id));
  await broadcastPresence(u.id);
  return { me: await serializeMe(u) };
});

route("POST", "/presence", async (c) => {
  const b = await c.body();
  const was = hub.idle.has(c.user.id);
  if (b.idle === true) hub.idle.add(c.user.id);
  else hub.idle.delete(c.user.id);
  if (was !== (b.idle === true)) await broadcastPresence(c.user.id);
  return { ok: true };
});

/* -------------------------------- friends ------------------------------ */

route("GET", "/friends", async (c) => friendsPayload(c.user.id));

route("POST", "/friends/request", async (c) => {
  rateLimit(`freq:${c.user.id}`, 20, 600_000, "Muitas solicitações em pouco tempo.");
  const b = await c.body();
  let target: DbUser | undefined;
  if (b.userId) [target] = await db.select().from(users).where(eq(users.id, str(b.userId, "Usuário", { max: 64 })));
  else if (b.handle) [target] = await db.select().from(users).where(eq(users.handle, str(b.handle, "Usuário", { max: 40 }).replace(/^@/, "").toLowerCase()));
  if (!target) throw notFound("Usuário não encontrado.");
  if (target.id === c.user.id) throw bad("Você não pode adicionar a si mesmo.");
  const bs = await blockState(c.user.id, target.id);
  if (bs.iBlocked) throw bad("Desbloqueie este usuário primeiro.");
  if (bs.blockedMe) throw notFound("Usuário não encontrado.");
  const [ex] = await db
    .select()
    .from(friendships)
    .where(or(and(eq(friendships.requesterId, c.user.id), eq(friendships.addresseeId, target.id)), and(eq(friendships.requesterId, target.id), eq(friendships.addresseeId, c.user.id))));
  if (ex) {
    if (ex.status === "accepted") throw bad("Vocês já são amigos.");
    if (ex.requesterId === c.user.id) throw bad("Solicitação já enviada.");
    await db.update(friendships).set({ status: "accepted" }).where(eq(friendships.id, ex.id));
    await notify(target.id, { type: "friend", title: `${c.user.displayName} aceitou sua solicitação`, data: { kind: "accepted", userId: c.user.id } });
    hub.sendMany([c.user.id, target.id], { t: "friends" });
    await award(c.user.id, "first_friend");
    await award(target.id, "first_friend");
    return { status: "accepted" };
  }
  if (target.settings.privacy.friendRequests === "nobody") throw forbidden("Este usuário não está recebendo solicitações de amizade.");
  await db.insert(friendships).values({ requesterId: c.user.id, addresseeId: target.id });
  await notify(target.id, { type: "friend", title: `${c.user.displayName} quer ser seu amigo`, body: `@${c.user.handle}`, data: { kind: "request", userId: c.user.id } });
  hub.sendMany([c.user.id, target.id], { t: "friends" });
  return { status: "pending" };
});

route("POST", "/friends/:id/accept", async (c) => {
  const [f] = await db
    .update(friendships)
    .set({ status: "accepted" })
    .where(and(eq(friendships.requesterId, c.params.id), eq(friendships.addresseeId, c.user.id), eq(friendships.status, "pending")))
    .returning();
  if (!f) throw notFound("Solicitação não encontrada.");
  await notify(c.params.id, { type: "friend", title: `${c.user.displayName} aceitou sua solicitação`, data: { kind: "accepted", userId: c.user.id } });
  hub.sendMany([c.user.id, c.params.id], { t: "friends" });
  await award(c.user.id, "first_friend");
  await award(c.params.id, "first_friend");
  return { ok: true };
});

async function dropFriendship(me: string, other: string, onlyPending: boolean) {
  await db
    .delete(friendships)
    .where(
      and(
        onlyPending ? eq(friendships.status, "pending") : undefined,
        or(and(eq(friendships.requesterId, me), eq(friendships.addresseeId, other)), and(eq(friendships.requesterId, other), eq(friendships.addresseeId, me))),
      ),
    );
  hub.sendMany([me, other], { t: "friends" });
}

route("POST", "/friends/:id/reject", async (c) => {
  await dropFriendship(c.user.id, c.params.id, true);
  return { ok: true };
});
route("DELETE", "/friends/:id", async (c) => {
  await dropFriendship(c.user.id, c.params.id, false);
  return { ok: true };
});
route("POST", "/friends/:id/favorite", async (c) => {
  const b = await c.body();
  const v = b.value === true;
  await db.update(friendships).set({ favRequester: v }).where(and(eq(friendships.requesterId, c.user.id), eq(friendships.addresseeId, c.params.id)));
  await db.update(friendships).set({ favAddressee: v }).where(and(eq(friendships.addresseeId, c.user.id), eq(friendships.requesterId, c.params.id)));
  hub.send(c.user.id, { t: "friends" });
  return { ok: true };
});

route("POST", "/blocks", async (c) => {
  const b = await c.body();
  const id = str(b.userId, "Usuário", { max: 64 });
  if (id === c.user.id) throw bad("Você não pode bloquear a si mesmo.");
  const [t] = await db.select({ id: users.id }).from(users).where(eq(users.id, id));
  if (!t) throw notFound("Usuário não encontrado.");
  await db.insert(blocks).values({ blockerId: c.user.id, blockedId: id }).onConflictDoNothing();
  await dropFriendship(c.user.id, id, false);
  return { ok: true };
});
route("DELETE", "/blocks/:id", async (c) => {
  await db.delete(blocks).where(and(eq(blocks.blockerId, c.user.id), eq(blocks.blockedId, c.params.id)));
  hub.send(c.user.id, { t: "friends" });
  return { ok: true };
});

route("GET", "/users/search", async (c) => {
  rateLimit(`usearch:${c.user.id}`, 40, 60_000);
  const q = (c.query.get("q") ?? "").trim().replace(/^@/, "").slice(0, 40);
  if (q.length < 2) return { users: [] };
  const safe = q.replace(/[%_\\]/g, "\\$&");
  const rows = await db
    .select()
    .from(users)
    .where(and(or(ilike(users.handle, `${safe}%`), ilike(users.displayName, `%${safe}%`))))
    .limit(20);
  const pub = (await serializeUsers(rows, c.user.id)).filter((u) => u.relation !== "blocked_by");
  return { users: pub };
});

route("GET", "/users/:id", async (c) => {
  const [u] = await db.select().from(users).where(or(eq(users.id, c.params.id), eq(users.handle, c.params.id.toLowerCase())));
  if (!u) throw notFound("Usuário não encontrado.");
  const pub = await serializeUser(u, c.user.id);
  if (pub.relation === "blocked_by") throw notFound("Usuário não encontrado.");
  return { user: pub };
});

/* ----------------------------- notifications --------------------------- */

route("GET", "/notifications", async (c) => {
  const rows = await db.select().from(notifications).where(eq(notifications.userId, c.user.id)).orderBy(desc(notifications.id)).limit(200);
  return { notifications: rows.map(serializeNotification) };
});

route("POST", "/notifications/read", async (c) => {
  const b = await c.body();
  const now = new Date();
  if (b.all === true) await db.update(notifications).set({ readAt: now }).where(and(eq(notifications.userId, c.user.id)));
  else if (typeof b.conversationId === "string")
    await pool.query(`update notifications set read_at=now() where user_id=$1 and read_at is null and data->>'conversationId'=$2`, [c.user.id, b.conversationId]);
  else if (Array.isArray(b.ids)) {
    const ids = b.ids.filter((x: unknown): x is number => Number.isInteger(x)).slice(0, 200);
    if (ids.length) await db.update(notifications).set({ readAt: now }).where(and(eq(notifications.userId, c.user.id), inArray(notifications.id, ids)));
  }
  return { ok: true };
});

route("DELETE", "/notifications", async (c) => {
  await db.delete(notifications).where(eq(notifications.userId, c.user.id));
  return { ok: true };
});
route("DELETE", "/notifications/:id", async (c) => {
  await db.delete(notifications).where(and(eq(notifications.userId, c.user.id), eq(notifications.id, Number(c.params.id) || 0)));
  return { ok: true };
});

/* -------------------------------- reports ------------------------------ */

route("POST", "/reports", async (c) => {
  rateLimit(`report:${c.user.id}`, 10, 3600_000, "Limite de denúncias atingido por enquanto.");
  const b = await c.body();
  const reason = oneOf(b.reason, "Motivo", ["spam", "abuse", "harassment", "inappropriate", "impersonation", "other"]);
  await db.insert(reports).values({
    reporterId: c.user.id,
    targetUserId: typeof b.targetUserId === "string" ? b.targetUserId.slice(0, 64) : null,
    messageId: Number.isInteger(b.messageId) ? b.messageId : null,
    roomId: typeof b.roomId === "string" ? b.roomId.slice(0, 80) : null,
    reason,
    details: str(b.details, "Detalhes", { max: 500, optional: true, multiline: true }),
  });
  return { ok: true };
});

/* ------------------------------- bootstrap ----------------------------- */

route("GET", "/bootstrap", async (c) => {
  const u = c.user;
  await db.update(users).set({ lastSeen: new Date() }).where(eq(users.id, u.id));
  const [me, friends, convs, rms, nots, favs] = await Promise.all([
    serializeMe(u),
    friendsPayload(u.id),
    listConversations(u.id),
    myRooms(u.id),
    db.select().from(notifications).where(eq(notifications.userId, u.id)).orderBy(desc(notifications.id)).limit(200),
    db.select({ id: messageFavorites.messageId }).from(messageFavorites).where(eq(messageFavorites.userId, u.id)),
  ]);
  return { me, friends, conversations: convs, rooms: rms, notifications: nots.map(serializeNotification), favoriteIds: favs.map((f) => f.id), serverTime: Date.now() };
});
