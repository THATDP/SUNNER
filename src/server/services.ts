import { randomUUID } from "crypto";
import { and, desc, eq, inArray, or, sql } from "drizzle-orm";
import { db, pool } from "@/db";
import {
  conversationMembers,
  conversations,
  friendships,
  messageReactions,
  messages,
  notifications,
  roomMembers,
  rooms,
  users,
  type AttachmentRow,
  type ServerSettings,
} from "@/db/schema";
import { hub, type DbUser, forbidden, notFound } from "./core";
import type { Activity, Conversation, Message, NotificationItem, Presence, PublicUser, Relation, Room, UserLite } from "@/lib/types";

export const DEFAULT_SETTINGS: ServerSettings = {
  privacy: { friendRequests: "everyone", messages: "everyone", invites: "friends", shareActivity: "friends", showPresence: true },
  notif: { message: true, mention: true, friend: true, invite: true, call: true, event: true, activity: true },
  mutedUsers: [],
};

export const newId = () => randomUUID();

/* ---------------------------- relationships ---------------------------- */

export async function friendIdsOf(userId: string): Promise<Set<string>> {
  const rows = await db
    .select()
    .from(friendships)
    .where(and(eq(friendships.status, "accepted"), or(eq(friendships.requesterId, userId), eq(friendships.addresseeId, userId))));
  return new Set(rows.map((r) => (r.requesterId === userId ? r.addresseeId : r.requesterId)));
}

export async function areFriends(a: string, b: string) {
  const r = await db
    .select({ id: friendships.id })
    .from(friendships)
    .where(
      and(
        eq(friendships.status, "accepted"),
        or(and(eq(friendships.requesterId, a), eq(friendships.addresseeId, b)), and(eq(friendships.requesterId, b), eq(friendships.addresseeId, a))),
      ),
    )
    .limit(1);
  return r.length > 0;
}

export async function blockState(me: string, other: string): Promise<{ iBlocked: boolean; blockedMe: boolean }> {
  const r = await pool.query("select blocker_id from blocks where (blocker_id=$1 and blocked_id=$2) or (blocker_id=$2 and blocked_id=$1)", [me, other]);
  return { iBlocked: r.rows.some((x) => x.blocker_id === me), blockedMe: r.rows.some((x) => x.blocker_id === other) };
}

/* ------------------------------- users --------------------------------- */

export function presenceOf(u: DbUser, viewerId?: string | null): Presence {
  const online = hub.isOnline(u.id);
  if (viewerId && viewerId === u.id) {
    if (!online) return "offline";
    return u.availability === "invisible" ? "invisible" : u.availability === "dnd" ? "dnd" : u.availability === "idle" || hub.idle.has(u.id) ? "idle" : "online";
  }
  if (!online || u.availability === "invisible" || !u.settings.privacy.showPresence) return "offline";
  if (u.availability === "dnd") return "dnd";
  if (u.availability === "idle" || hub.idle.has(u.id)) return "idle";
  return "online";
}

export const toLite = (u: DbUser, viewerId?: string | null): UserLite => ({
  id: u.id,
  handle: u.handle,
  displayName: u.displayName,
  avatarUrl: u.avatarUrl,
  accent: u.accent,
  presence: presenceOf(u, viewerId),
  statusText: u.statusText,
});

async function voiceRoomNames(ids: string[]): Promise<Map<string, string>> {
  if (!ids.length) return new Map();
  const rs = await db.select({ id: rooms.id, name: rooms.name }).from(rooms).where(inArray(rooms.id, ids));
  return new Map(rs.map((r) => [r.id, r.name]));
}

export function activityVisible(u: DbUser, viewerIsFriend: boolean, viewerIsSelf: boolean) {
  const s = u.settings.privacy.shareActivity;
  return viewerIsSelf || s === "everyone" || (s === "friends" && viewerIsFriend);
}

export async function serializeUsers(rows: DbUser[], viewerId: string): Promise<PublicUser[]> {
  if (!rows.length) return [];
  const friends = await friendIdsOf(viewerId);
  const rel = await pool.query(
    `select requester_id, addressee_id, status from friendships where (requester_id=$1 and addressee_id = any($2)) or (addressee_id=$1 and requester_id = any($2))`,
    [viewerId, rows.map((r) => r.id)],
  );
  const bl = await pool.query(`select blocker_id, blocked_id from blocks where (blocker_id=$1 and blocked_id = any($2)) or (blocked_id=$1 and blocker_id = any($2))`, [
    viewerId,
    rows.map((r) => r.id),
  ]);
  const voiceRooms = rows.map((r) => hub.voiceRoomOf(r.id)).filter((x): x is string => !!x);
  const names = await voiceRoomNames(voiceRooms);
  return rows.map((u) => {
    let relation: Relation = "none";
    if (u.id === viewerId) relation = "self";
    else if (bl.rows.some((b) => b.blocker_id === viewerId && b.blocked_id === u.id)) relation = "blocked";
    else if (bl.rows.some((b) => b.blocker_id === u.id && b.blocked_id === viewerId)) relation = "blocked_by";
    else if (friends.has(u.id)) relation = "friend";
    else {
      const f = rel.rows.find((x) => (x.requester_id === u.id && x.addressee_id === viewerId) || (x.requester_id === viewerId && x.addressee_id === u.id));
      if (f) relation = f.requester_id === viewerId ? "outgoing" : "incoming";
    }
    const vr = hub.voiceRoomOf(u.id);
    const showAct = activityVisible(u, friends.has(u.id), u.id === viewerId) && presenceOf(u, viewerId) !== "offline";
    const hidden = relation === "blocked_by";
    return {
      ...toLite(u, viewerId),
      presence: hidden ? "offline" : presenceOf(u, viewerId),
      bannerUrl: u.bannerUrl,
      bio: u.bio,
      decorations: u.decorations,
      achievements: u.achievements,
      createdAt: u.createdAt.toISOString(),
      lastSeen: u.settings.privacy.showPresence || u.id === viewerId ? u.lastSeen.toISOString() : null,
      activity: showAct && vr ? `Em voz · ${names.get(vr) ?? "uma sala"}` : null,
      relation,
    };
  });
}

export async function serializeUser(u: DbUser, viewerId: string) {
  return (await serializeUsers([u], viewerId))[0];
}

export async function getUsers(ids: string[]): Promise<DbUser[]> {
  if (!ids.length) return [];
  return db.select().from(users).where(inArray(users.id, ids));
}

export async function award(userId: string, key: string) {
  const [u] = await db.select({ a: users.achievements }).from(users).where(eq(users.id, userId));
  if (!u || u.a.includes(key)) return;
  await db.update(users).set({ achievements: [...u.a, key] }).where(eq(users.id, userId));
  hub.send(userId, { t: "achievement", key });
}

/* ------------------------------ presence -------------------------------- */

export async function presenceAudience(userId: string): Promise<{ friends: Set<string>; others: Set<string> }> {
  const friends = await friendIdsOf(userId);
  const r = await pool.query(
    `select distinct user_id from conversation_members where conversation_id in (select conversation_id from conversation_members where user_id=$1) and user_id<>$1`,
    [userId],
  );
  const others = new Set<string>();
  for (const x of r.rows) if (!friends.has(x.user_id)) others.add(x.user_id);
  return { friends, others };
}

export async function broadcastPresence(userId: string) {
  const [u] = await db.select().from(users).where(eq(users.id, userId));
  if (!u) return;
  const { friends, others } = await presenceAudience(userId);
  const vr = hub.voiceRoomOf(userId);
  const name = vr ? (await voiceRoomNames([vr])).get(vr) : undefined;
  const act = vr ? `Em voz · ${name ?? "uma sala"}` : null;
  const base = { t: "presence", userId, presence: presenceOf(u), statusText: u.statusText };
  const shows = (f: boolean) => (activityVisible(u, f, false) && base.presence !== "offline" ? act : null);
  for (const id of friends) hub.send(id, { ...base, activity: shows(true) });
  for (const id of others) hub.send(id, { ...base, activity: shows(false) });
  hub.send(userId, { ...base, presence: presenceOf(u, userId), activity: act });
}

/* ---------------------------- notifications ----------------------------- */

const NOTIF_KEY: Record<string, keyof ServerSettings["notif"]> = {
  message: "message",
  mention: "mention",
  friend: "friend",
  friend_room: "friend",
  invite: "invite",
  call: "call",
  event: "event",
  activity: "activity",
};

export function serializeNotification(r: typeof notifications.$inferSelect): NotificationItem {
  return { id: r.id, type: r.type, title: r.title, body: r.body, data: r.data, read: !!r.readAt, createdAt: r.createdAt.toISOString() };
}

export async function notify(
  userId: string,
  n: { type: string; title: string; body?: string; data?: Record<string, unknown>; coalesceKey?: string },
) {
  const [u] = await db.select({ s: users.settings }).from(users).where(eq(users.id, userId));
  if (!u) return;
  const k = NOTIF_KEY[n.type];
  if (k && u.s.notif[k] === false) return;
  const data = n.data ?? {};
  let row: typeof notifications.$inferSelect | undefined;
  if (n.coalesceKey) {
    const ex = await pool.query(`select id from notifications where user_id=$1 and type=$2 and read_at is null and data->>'ckey'=$3 order by id desc limit 1`, [userId, n.type, n.coalesceKey]);
    if (ex.rows[0]) {
      [row] = await db
        .update(notifications)
        .set({ title: n.title, body: n.body ?? "", createdAt: new Date(), data: { ...data, ckey: n.coalesceKey } })
        .where(eq(notifications.id, ex.rows[0].id))
        .returning();
    }
  }
  if (!row) {
    [row] = await db
      .insert(notifications)
      .values({ userId, type: n.type, title: n.title, body: n.body ?? "", data: n.coalesceKey ? { ...data, ckey: n.coalesceKey } : data })
      .returning();
  }
  hub.send(userId, { t: "notification", notification: serializeNotification(row) });
}

/* ---------------------------- conversations ----------------------------- */

export async function memberIdsOfConversation(conversationId: string): Promise<string[]> {
  const r = await db.select({ id: conversationMembers.userId }).from(conversationMembers).where(eq(conversationMembers.conversationId, conversationId));
  return r.map((x) => x.id);
}

export async function requireMember(conversationId: string, userId: string) {
  const [m] = await db
    .select()
    .from(conversationMembers)
    .where(and(eq(conversationMembers.conversationId, conversationId), eq(conversationMembers.userId, userId)));
  if (!m) throw forbidden("Você não participa desta conversa.");
  const [c] = await db.select().from(conversations).where(eq(conversations.id, conversationId));
  if (!c) throw notFound("Conversa não encontrada.");
  return { member: m, conv: c };
}

export function snippetOf(m: { content: string; kind: string; attachments: AttachmentRow[]; deletedAt: Date | null }) {
  if (m.deletedAt) return "Mensagem apagada";
  if (m.kind === "sticker") return "Figurinha";
  if (m.kind === "gif") return "GIF";
  if (m.content) return m.content.replace(/\s+/g, " ").slice(0, 90);
  if (m.attachments.length) return `📎 ${m.attachments[0].name}`;
  return "";
}

export async function listConversations(viewerId: string): Promise<Conversation[]> {
  const base = await pool.query(
    `select c.id, c.kind, c.title, c.room_id, c.created_at, cm.last_read_at, cm.muted,
      (select count(*)::int from messages m where m.conversation_id=c.id and m.created_at>cm.last_read_at and m.author_id<>$1 and m.deleted_at is null and m.kind<>'system') as unread
     from conversations c join conversation_members cm on cm.conversation_id=c.id and cm.user_id=$1`,
    [viewerId],
  );
  if (!base.rows.length) return [];
  const ids: string[] = base.rows.map((r) => r.id);
  const last = await pool.query(
    `select distinct on (m.conversation_id) m.conversation_id, m.content, m.kind, m.attachments, m.deleted_at, m.created_at, u.display_name
     from messages m join users u on u.id=m.author_id where m.conversation_id = any($1) order by m.conversation_id, m.id desc`,
    [ids],
  );
  const mem = await pool.query(
    `select cm.conversation_id, cm.user_id from conversation_members cm join conversations c on c.id=cm.conversation_id where c.kind<>'room' and cm.conversation_id = any($1)`,
    [ids],
  );
  const memberUsers = await getUsers([...new Set(mem.rows.map((r) => r.user_id as string))]);
  const byId = new Map(memberUsers.map((u) => [u.id, u]));
  return base.rows.map((r) => {
    const l = last.rows.find((x) => x.conversation_id === r.id);
    const members = mem.rows
      .filter((x) => x.conversation_id === r.id)
      .map((x) => byId.get(x.user_id))
      .filter((u): u is DbUser => !!u)
      .map((u) => toLite(u, viewerId));
    return {
      id: r.id,
      kind: r.kind,
      title: r.title,
      roomId: r.room_id,
      members,
      muted: r.muted,
      unread: r.unread,
      lastMessage: l
        ? { snippet: snippetOf({ content: l.content, kind: l.kind, attachments: l.attachments, deletedAt: l.deleted_at }), at: new Date(l.created_at).toISOString(), authorName: l.display_name }
        : null,
      createdAt: new Date(r.created_at).toISOString(),
      updatedAt: new Date(l ? l.created_at : r.created_at).toISOString(),
    } as Conversation;
  });
}

export async function getConversationFor(conversationId: string, viewerId: string) {
  return (await listConversations(viewerId)).find((c) => c.id === conversationId) ?? null;
}

export async function pushConversation(conversationId: string, memberIds?: string[]) {
  const ids = memberIds ?? (await memberIdsOfConversation(conversationId));
  for (const id of ids) {
    const c = await getConversationFor(conversationId, id);
    if (c) hub.send(id, { t: "conversation", conversation: c });
  }
}

export async function dmConversation(a: string, b: string): Promise<string> {
  const key = [a, b].sort().join(":");
  const [ex] = await db.select().from(conversations).where(eq(conversations.dmKey, key));
  if (ex) {
    await db.insert(conversationMembers).values([{ conversationId: ex.id, userId: a }, { conversationId: ex.id, userId: b }]).onConflictDoNothing();
    return ex.id;
  }
  const id = newId();
  await db.insert(conversations).values({ id, kind: "dm", dmKey: key, createdBy: a });
  await db.insert(conversationMembers).values([{ conversationId: id, userId: a }, { conversationId: id, userId: b }]);
  return id;
}

/* ------------------------------- messages ------------------------------- */

type MsgRow = typeof messages.$inferSelect;

export async function serializeMessages(rows: MsgRow[]): Promise<Message[]> {
  if (!rows.length) return [];
  const authorIds = new Set(rows.map((r) => r.authorId));
  const replyIds = [...new Set(rows.map((r) => r.replyToId).filter((x): x is number => !!x))];
  const replies = replyIds.length ? await db.select().from(messages).where(inArray(messages.id, replyIds)) : [];
  replies.forEach((r) => authorIds.add(r.authorId));
  const authors = await getUsers([...authorIds]);
  const am = new Map(authors.map((u) => [u.id, u]));
  const reacts = await db.select().from(messageReactions).where(inArray(messageReactions.messageId, rows.map((r) => r.id)));
  return rows.map((r) => {
    const a = am.get(r.authorId);
    const rp = r.replyToId ? replies.find((x) => x.id === r.replyToId) : undefined;
    const rx = new Map<string, string[]>();
    for (const x of reacts) if (x.messageId === r.id) rx.set(x.emoji, [...(rx.get(x.emoji) ?? []), x.userId]);
    const deleted = !!r.deletedAt;
    return {
      id: r.id,
      conversationId: r.conversationId,
      author: a ? toLite(a) : { id: r.authorId, handle: "removido", displayName: "Usuário removido", avatarUrl: null, accent: "#888888", presence: "offline", statusText: "" },
      content: deleted ? "" : r.content,
      kind: r.kind as Message["kind"],
      attachments: deleted ? [] : r.attachments,
      replyTo: rp ? { id: rp.id, authorName: am.get(rp.authorId)?.displayName ?? "Usuário", snippet: snippetOf(rp), deleted: !!rp.deletedAt } : null,
      threadRootId: r.threadRootId,
      forwarded: r.forwarded,
      pinned: r.pinned && !deleted,
      editedAt: r.editedAt?.toISOString() ?? null,
      deleted,
      createdAt: r.createdAt.toISOString(),
      reactions: deleted ? [] : [...rx].map(([emoji, userIds]) => ({ emoji, userIds })),
    };
  });
}

export async function messageById(id: number): Promise<Message | null> {
  const [m] = await db.select().from(messages).where(eq(messages.id, id));
  return m ? (await serializeMessages([m]))[0] : null;
}

export async function publishMessageUpdate(id: number) {
  const m = await messageById(id);
  if (!m) return;
  hub.sendMany(await memberIdsOfConversation(m.conversationId), { t: "message:update", conversationId: m.conversationId, message: m });
}

export async function postMessage(o: {
  conversationId: string;
  authorId: string;
  content: string;
  kind?: Message["kind"];
  attachments?: AttachmentRow[];
  replyToId?: number | null;
  forwarded?: boolean;
}): Promise<Message> {
  let threadRootId: number | null = null;
  if (o.replyToId) {
    const [rp] = await db.select().from(messages).where(and(eq(messages.id, o.replyToId), eq(messages.conversationId, o.conversationId)));
    if (!rp) throw notFound("A mensagem respondida não existe.");
    threadRootId = rp.threadRootId ?? rp.id;
  }
  const [row] = await db
    .insert(messages)
    .values({
      conversationId: o.conversationId,
      authorId: o.authorId,
      content: o.content,
      kind: o.kind ?? "text",
      attachments: o.attachments ?? [],
      replyToId: o.replyToId ?? null,
      threadRootId,
      forwarded: o.forwarded ?? false,
    })
    .returning();
  const [msg] = await serializeMessages([row]);
  const [conv] = await db.select().from(conversations).where(eq(conversations.id, o.conversationId));
  const members = await db
    .select({ id: conversationMembers.userId, muted: conversationMembers.muted })
    .from(conversationMembers)
    .where(eq(conversationMembers.conversationId, o.conversationId));
  hub.sendMany(members.map((m) => m.id), { t: "message", conversationId: o.conversationId, message: msg });
  // the author has read their own message
  await db
    .update(conversationMembers)
    .set({ lastReadAt: new Date() })
    .where(and(eq(conversationMembers.conversationId, o.conversationId), eq(conversationMembers.userId, o.authorId)));

  if (o.kind === "system") return msg;
  const title = conv?.kind === "dm" ? msg.author.displayName : `${msg.author.displayName} · ${conv?.title || "Sala"}`;
  const snippet = snippetOf({ content: row.content, kind: row.kind, attachments: row.attachments, deletedAt: null });
  const mentioned = new Set<string>();
  for (const h of row.content.matchAll(/(?:^|\s)@([a-z0-9_]{3,24})/gi)) {
    const [u] = await db.select().from(users).where(eq(users.handle, h[1].toLowerCase()));
    if (u && u.id !== o.authorId && members.some((m) => m.id === u.id)) mentioned.add(u.id);
  }
  for (const m of members) {
    if (m.id === o.authorId) continue;
    if (mentioned.has(m.id)) {
      await notify(m.id, { type: "mention", title: `${msg.author.displayName} mencionou você`, body: snippet, data: { conversationId: o.conversationId, messageId: row.id } });
    } else if (conv && conv.kind !== "room" && !m.muted) {
      await notify(m.id, { type: "message", title, body: snippet, data: { conversationId: o.conversationId }, coalesceKey: o.conversationId });
    }
  }
  return msg;
}

/* -------------------------------- rooms --------------------------------- */

export async function serializeRooms(rows: (typeof rooms.$inferSelect)[], viewerId: string): Promise<Room[]> {
  if (!rows.length) return [];
  const ids = rows.map((r) => r.id);
  const mem = await pool.query(`select room_id, user_id, role from room_members where banned=false and room_id = any($1)`, [ids]);
  return rows.map((r) => {
    const ms = mem.rows.filter((m) => m.room_id === r.id);
    const mine = ms.find((m) => m.user_id === viewerId);
    return {
      id: r.id,
      name: r.name,
      description: r.description,
      imageUrl: r.imageUrl,
      kind: r.kind as Room["kind"],
      privacy: r.privacy as Room["privacy"],
      temporary: r.temporary,
      expiresAt: r.expiresAt?.toISOString() ?? null,
      maxMembers: r.maxMembers,
      ownerId: r.ownerId,
      locked: r.locked,
      color: r.color,
      bannerUrl: r.bannerUrl,
      conversationId: r.conversationId,
      memberCount: ms.length,
      onlineCount: ms.filter((m) => hub.isOnline(m.user_id)).length,
      voiceCount: hub.voice.get(r.id)?.size ?? 0,
      role: (mine?.role as Room["role"]) ?? null,
      inviteCode: mine ? r.inviteCode : r.privacy === "public" ? r.inviteCode : null,
      createdAt: r.createdAt.toISOString(),
    };
  });
}

export async function roomMemberIds(roomId: string): Promise<string[]> {
  const r = await db.select({ id: roomMembers.userId }).from(roomMembers).where(and(eq(roomMembers.roomId, roomId), eq(roomMembers.banned, false)));
  return r.map((x) => x.id);
}

export async function myRooms(userId: string) {
  const r = await db
    .select({ room: rooms })
    .from(roomMembers)
    .innerJoin(rooms, eq(rooms.id, roomMembers.roomId))
    .where(and(eq(roomMembers.userId, userId), eq(roomMembers.banned, false)))
    .orderBy(desc(rooms.createdAt));
  return serializeRooms(r.map((x) => x.room), userId);
}

/* ------------------------------ activities ------------------------------ */

export type { Activity };
export { sql };
