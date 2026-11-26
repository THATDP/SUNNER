import { and, desc, eq, gte, ilike, inArray, isNull, lt, sql } from "drizzle-orm";
import { db, pool } from "@/db";
import { conversationMembers, conversations, files, messageFavorites, messageReactions, messages, roomMembers, users, type AttachmentRow } from "@/db/schema";
import { STICKERS } from "@/lib/constants";
import { bad, forbidden, hub, int, notFound, oneOf, rateLimit, route, str } from "../core";
import {
  areFriends,
  award,
  blockState,
  dmConversation,
  getConversationFor,
  getUsers,
  listConversations,
  memberIdsOfConversation,
  messageById,
  newId,
  postMessage,
  publishMessageUpdate,
  pushConversation,
  requireMember,
  serializeMessages,
} from "../services";

type Conv = typeof conversations.$inferSelect;
const recent = new Map<string, { text: string; times: number[] }>();

async function assertCanPost(conv: Conv, userId: string) {
  if (conv.kind === "dm") {
    const ids = await memberIdsOfConversation(conv.id);
    const other = ids.find((i) => i !== userId);
    if (!other) throw forbidden("Conversa indisponível.");
    const bs = await blockState(userId, other);
    if (bs.iBlocked) throw forbidden("Você bloqueou este usuário.");
    if (bs.blockedMe) throw forbidden("Não foi possível enviar a mensagem.");
  }
  if (conv.kind === "room" && conv.roomId) {
    const [m] = await db.select().from(roomMembers).where(and(eq(roomMembers.roomId, conv.roomId), eq(roomMembers.userId, userId)));
    if (!m || m.banned) throw forbidden("Você não está nesta sala.");
    if (m.mutedByMod) throw forbidden("Você foi silenciado nesta sala por um moderador.");
  }
}

async function buildAttachments(userId: string, raw: unknown): Promise<AttachmentRow[]> {
  if (raw === undefined || raw === null) return [];
  if (!Array.isArray(raw) || raw.length > 8) throw bad("Máximo de 8 anexos por mensagem.");
  const ids = raw.map((a) => (a && typeof a === "object" ? String((a as { fileId?: unknown }).fileId ?? "") : ""));
  if (ids.some((i) => !/^[a-zA-Z0-9-]{20,60}$/.test(i))) throw bad("Anexo inválido.");
  if (!ids.length) return [];
  const rows = await db.select({ id: files.id, name: files.name, mime: files.mime, size: files.size, ownerId: files.ownerId }).from(files).where(inArray(files.id, ids));
  return ids.map((id) => {
    const f = rows.find((r) => r.id === id);
    if (!f || f.ownerId !== userId) throw bad("Anexo não encontrado.");
    return { fileId: f.id, name: f.name, mime: f.mime, size: f.size, url: `/api/files/${f.id}` };
  });
}

/* ---------------------------- conversations ---------------------------- */

route("POST", "/conversations/dm", async (c) => {
  rateLimit(`dm:${c.user.id}`, 30, 60_000);
  const b = await c.body();
  const otherId = str(b.userId, "Usuário", { max: 64 });
  if (otherId === c.user.id) throw bad("Você não pode conversar consigo mesmo.");
  const [other] = await db.select().from(users).where(eq(users.id, otherId));
  if (!other) throw notFound("Usuário não encontrado.");
  const bs = await blockState(c.user.id, otherId);
  if (bs.iBlocked) throw forbidden("Você bloqueou este usuário.");
  if (bs.blockedMe) throw notFound("Usuário não encontrado.");
  const key = [c.user.id, otherId].sort().join(":");
  const [existing] = await db.select().from(conversations).where(eq(conversations.dmKey, key));
  if (!existing) {
    const p = other.settings.privacy.messages;
    const friends = await areFriends(c.user.id, otherId);
    if (p === "nobody" || (p === "friends" && !friends)) throw forbidden("Este usuário não aceita mensagens suas.");
  }
  const id = await dmConversation(c.user.id, otherId);
  await pushConversation(id);
  return { conversation: await getConversationFor(id, c.user.id) };
});

route("POST", "/conversations/group", async (c) => {
  rateLimit(`grp:${c.user.id}`, 10, 600_000);
  const b = await c.body();
  const title = str(b.title, "Nome do grupo", { max: 50 });
  if (!Array.isArray(b.memberIds) || b.memberIds.length < 1 || b.memberIds.length > 19) throw bad("Escolha de 1 a 19 amigos.");
  const ids: string[] = [...new Set<string>(b.memberIds.filter((x: unknown): x is string => typeof x === "string"))].filter((i) => i !== c.user.id);
  for (const i of ids) if (!(await areFriends(c.user.id, i))) throw forbidden("Só é possível adicionar amigos a um grupo.");
  const id = newId();
  await db.insert(conversations).values({ id, kind: "group", title, createdBy: c.user.id });
  await db.insert(conversationMembers).values([c.user.id, ...ids].map((u) => ({ conversationId: id, userId: u })));
  await postMessage({ conversationId: id, authorId: c.user.id, content: `criou o grupo “${title}”`, kind: "system" });
  await pushConversation(id);
  return { conversation: await getConversationFor(id, c.user.id) };
});

route("POST", "/conversations/:id/members", async (c) => {
  const { conv } = await requireMember(c.params.id, c.user.id);
  if (conv.kind !== "group") throw bad("Apenas grupos aceitam novos membros.");
  const b = await c.body();
  const add = str(b.userId, "Usuário", { max: 64 });
  if (!(await areFriends(c.user.id, add))) throw forbidden("Só é possível adicionar amigos.");
  const count = (await memberIdsOfConversation(conv.id)).length;
  if (count >= 20) throw bad("O grupo já está cheio.");
  await db.insert(conversationMembers).values({ conversationId: conv.id, userId: add }).onConflictDoNothing();
  const [u] = await getUsers([add]);
  await postMessage({ conversationId: conv.id, authorId: c.user.id, content: `adicionou ${u?.displayName ?? "alguém"} ao grupo`, kind: "system" });
  await pushConversation(conv.id);
  return { ok: true };
});

route("PATCH", "/conversations/:id", async (c) => {
  const { conv } = await requireMember(c.params.id, c.user.id);
  if (conv.kind !== "group") throw bad("Só grupos podem ser renomeados.");
  const b = await c.body();
  await db.update(conversations).set({ title: str(b.title, "Nome do grupo", { max: 50 }) }).where(eq(conversations.id, conv.id));
  await pushConversation(conv.id);
  return { ok: true };
});

route("POST", "/conversations/:id/leave", async (c) => {
  const { conv } = await requireMember(c.params.id, c.user.id);
  if (conv.kind !== "group") throw bad("Só é possível sair de grupos.");
  await db.delete(conversationMembers).where(and(eq(conversationMembers.conversationId, conv.id), eq(conversationMembers.userId, c.user.id)));
  hub.send(c.user.id, { t: "conversation:remove", id: conv.id });
  await postMessage({ conversationId: conv.id, authorId: c.user.id, content: "saiu do grupo", kind: "system" });
  await pushConversation(conv.id);
  return { ok: true };
});

route("POST", "/conversations/:id/read", async (c) => {
  await requireMember(c.params.id, c.user.id);
  await db
    .update(conversationMembers)
    .set({ lastReadAt: new Date() })
    .where(and(eq(conversationMembers.conversationId, c.params.id), eq(conversationMembers.userId, c.user.id)));
  await pool.query(`update notifications set read_at=now() where user_id=$1 and read_at is null and data->>'conversationId'=$2 and type in ('message')`, [c.user.id, c.params.id]);
  return { ok: true };
});

route("PATCH", "/conversations/:id/member", async (c) => {
  await requireMember(c.params.id, c.user.id);
  const b = await c.body();
  await db
    .update(conversationMembers)
    .set({ muted: b.muted === true })
    .where(and(eq(conversationMembers.conversationId, c.params.id), eq(conversationMembers.userId, c.user.id)));
  const conv = await getConversationFor(c.params.id, c.user.id);
  if (conv) hub.send(c.user.id, { t: "conversation", conversation: conv });
  return { ok: true };
});

route("POST", "/conversations/:id/typing", async (c) => {
  rateLimit(`typing:${c.user.id}`, 30, 30_000);
  const { conv } = await requireMember(c.params.id, c.user.id);
  const ids = (await memberIdsOfConversation(conv.id)).filter((i) => i !== c.user.id);
  hub.sendMany(ids, { t: "typing", conversationId: conv.id, userId: c.user.id, name: c.user.displayName });
  return { ok: true };
});

route("GET", "/conversations", async (c) => ({ conversations: await listConversations(c.user.id) }));

/* ------------------------------- messages ------------------------------ */

route("GET", "/conversations/:id/messages", async (c) => {
  await requireMember(c.params.id, c.user.id);
  const limit = int(c.query.get("limit") ?? 50, "limit", 1, 100);
  const before = c.query.get("before");
  const q = (c.query.get("q") ?? "").trim().slice(0, 100);
  const author = (c.query.get("author") ?? "").trim().toLowerCase().replace(/^@/, "").slice(0, 64);
  const from = c.query.get("from");
  const to = c.query.get("to");
  const thread = c.query.get("thread");
  const conds = [eq(messages.conversationId, c.params.id)];
  if (before && Number(before) > 0) conds.push(lt(messages.id, Number(before)));
  if (q) {
    conds.push(ilike(messages.content, `%${q.replace(/[%_\\]/g, "\\$&")}%`));
    conds.push(isNull(messages.deletedAt));
  }
  if (c.query.get("pinned") === "1") conds.push(eq(messages.pinned, true), isNull(messages.deletedAt));
  if (thread && Number(thread) > 0) conds.push(sql`(${messages.threadRootId} = ${Number(thread)} or ${messages.id} = ${Number(thread)})`);
  if (author) {
    const [au] = await db.select({ id: users.id }).from(users).where(sql`${users.handle} = ${author} or ${users.id} = ${author} or lower(${users.displayName}) like ${"%" + author.replace(/[%_\\]/g, "") + "%"}`).limit(1);
    conds.push(eq(messages.authorId, au?.id ?? "none"));
  }
  if (from && !isNaN(Date.parse(from))) conds.push(gte(messages.createdAt, new Date(from)));
  if (to && !isNaN(Date.parse(to))) conds.push(lt(messages.createdAt, new Date(new Date(to).getTime() + 86400_000)));
  const rows = await db
    .select()
    .from(messages)
    .where(and(...conds))
    .orderBy(desc(messages.id))
    .limit(limit + 1);
  const hasMore = rows.length > limit;
  const page = rows.slice(0, limit).reverse();
  return { messages: await serializeMessages(page), hasMore };
});

route("POST", "/conversations/:id/messages", async (c) => {
  const { conv } = await requireMember(c.params.id, c.user.id);
  rateLimit(`msg:${c.user.id}`, 10, 10_000, "Você está enviando mensagens rápido demais.");
  await assertCanPost(conv, c.user.id);
  const b = await c.body();
  const kind = oneOf(b.kind, "Tipo", ["text", "sticker", "gif"], "text");
  let content = str(b.content, "Mensagem", { max: 4000, optional: true, multiline: true });
  if (kind === "sticker" && !STICKERS.some((s) => s.id === content)) throw bad("Figurinha inválida.");
  if (kind === "gif") {
    try {
      const u = new URL(content);
      if (u.protocol !== "https:" || content.length > 500) throw new Error();
      content = u.toString();
    } catch {
      throw bad("URL de GIF inválida (use https).");
    }
  }
  const attachments = await buildAttachments(c.user.id, b.attachments);
  if (!content && !attachments.length) throw bad("A mensagem está vazia.");
  // spam: identical message repeated
  const key = `${c.user.id}:${conv.id}`;
  const r = recent.get(key) ?? { text: "", times: [] };
  const now = Date.now();
  r.times = r.text === content ? r.times.filter((t) => now - t < 30_000) : [];
  r.text = content;
  r.times.push(now);
  recent.set(key, r);
  if (r.times.length > 3 && content) throw new (await import("../core")).ApiError(429, "Mensagem repetida detectada como spam.");
  const replyToId = b.replyToId ? int(b.replyToId, "Resposta", 1, Number.MAX_SAFE_INTEGER) : null;
  const message = await postMessage({ conversationId: conv.id, authorId: c.user.id, content, kind, attachments, replyToId });
  await award(c.user.id, "first_message");
  return { message };
});

async function ownMessageOrMod(id: number, userId: string, allowMod: boolean) {
  const [m] = await db.select().from(messages).where(eq(messages.id, id));
  if (!m) throw notFound("Mensagem não encontrada.");
  const { conv } = await requireMember(m.conversationId, userId);
  let mod = false;
  if (allowMod && conv.kind === "room" && conv.roomId) {
    const [rm] = await db.select().from(roomMembers).where(and(eq(roomMembers.roomId, conv.roomId), eq(roomMembers.userId, userId)));
    mod = !!rm && (rm.role === "owner" || rm.role === "mod");
  }
  return { m, conv, own: m.authorId === userId, mod };
}

route("PATCH", "/messages/:id", async (c) => {
  rateLimit(`edit:${c.user.id}`, 20, 60_000);
  const { m, own } = await ownMessageOrMod(Number(c.params.id), c.user.id, false);
  if (!own) throw forbidden("Você só pode editar suas mensagens.");
  if (m.deletedAt || m.kind !== "text") throw bad("Esta mensagem não pode ser editada.");
  const b = await c.body();
  const content = str(b.content, "Mensagem", { max: 4000, optional: true, multiline: true });
  if (!content && !m.attachments.length) throw bad("A mensagem está vazia.");
  await db.update(messages).set({ content, editedAt: new Date() }).where(eq(messages.id, m.id));
  await publishMessageUpdate(m.id);
  return { ok: true };
});

route("DELETE", "/messages/:id", async (c) => {
  const { m, own, mod } = await ownMessageOrMod(Number(c.params.id), c.user.id, true);
  if (!own && !mod) throw forbidden("Você não pode apagar esta mensagem.");
  await db.update(messages).set({ deletedAt: new Date(), content: "", attachments: [], pinned: false }).where(eq(messages.id, m.id));
  await publishMessageUpdate(m.id);
  return { ok: true };
});

route("POST", "/messages/:id/react", async (c) => {
  rateLimit(`react:${c.user.id}`, 60, 60_000);
  const { m } = await ownMessageOrMod(Number(c.params.id), c.user.id, false);
  if (m.deletedAt) throw bad("Mensagem apagada.");
  const b = await c.body();
  const emoji = str(b.emoji, "Emoji", { max: 16 });
  if (!/\p{Extended_Pictographic}/u.test(emoji)) throw bad("Emoji inválido.");
  const [ex] = await db.select().from(messageReactions).where(and(eq(messageReactions.messageId, m.id), eq(messageReactions.userId, c.user.id), eq(messageReactions.emoji, emoji)));
  if (ex) await db.delete(messageReactions).where(and(eq(messageReactions.messageId, m.id), eq(messageReactions.userId, c.user.id), eq(messageReactions.emoji, emoji)));
  else {
    const distinct = await pool.query("select count(distinct emoji)::int n from message_reactions where message_id=$1", [m.id]);
    if (distinct.rows[0].n >= 20) throw bad("Limite de reações diferentes atingido.");
    await db.insert(messageReactions).values({ messageId: m.id, userId: c.user.id, emoji });
  }
  await publishMessageUpdate(m.id);
  return { ok: true };
});

route("POST", "/messages/:id/pin", async (c) => {
  const { m, conv, mod } = await ownMessageOrMod(Number(c.params.id), c.user.id, true);
  if (conv.kind === "room" && !mod) throw forbidden("Apenas moderadores podem fixar mensagens nesta sala.");
  if (m.deletedAt || m.kind === "system") throw bad("Esta mensagem não pode ser fixada.");
  if (!m.pinned) {
    const n = await pool.query("select count(*)::int n from messages where conversation_id=$1 and pinned=true", [conv.id]);
    if (n.rows[0].n >= 50) throw bad("Limite de 50 mensagens fixadas.");
  }
  await db.update(messages).set({ pinned: !m.pinned }).where(eq(messages.id, m.id));
  await publishMessageUpdate(m.id);
  return { pinned: !m.pinned };
});

route("POST", "/messages/:id/fav", async (c) => {
  const { m } = await ownMessageOrMod(Number(c.params.id), c.user.id, false);
  const [ex] = await db.select().from(messageFavorites).where(and(eq(messageFavorites.userId, c.user.id), eq(messageFavorites.messageId, m.id)));
  if (ex) await db.delete(messageFavorites).where(and(eq(messageFavorites.userId, c.user.id), eq(messageFavorites.messageId, m.id)));
  else await db.insert(messageFavorites).values({ userId: c.user.id, messageId: m.id });
  return { favorite: !ex };
});

route("GET", "/favorites", async (c) => {
  const rows = await pool.query(
    `select m.* from message_favorites f join messages m on m.id=f.message_id join conversation_members cm on cm.conversation_id=m.conversation_id and cm.user_id=$1
     where f.user_id=$1 and m.deleted_at is null order by f.created_at desc limit 100`,
    [c.user.id],
  );
  const mapped = rows.rows.map((r) => ({
    id: r.id,
    conversationId: r.conversation_id,
    authorId: r.author_id,
    content: r.content,
    kind: r.kind,
    attachments: r.attachments,
    replyToId: r.reply_to_id,
    threadRootId: r.thread_root_id,
    forwarded: r.forwarded,
    pinned: r.pinned,
    editedAt: r.edited_at,
    deletedAt: r.deleted_at,
    createdAt: new Date(r.created_at),
  }));
  return { messages: await serializeMessages(mapped as never) };
});

route("POST", "/messages/:id/forward", async (c) => {
  rateLimit(`fwd:${c.user.id}`, 20, 60_000);
  const { m } = await ownMessageOrMod(Number(c.params.id), c.user.id, false);
  if (m.deletedAt || m.kind === "system") throw bad("Esta mensagem não pode ser encaminhada.");
  const b = await c.body();
  const { conv } = await requireMember(str(b.conversationId, "Conversa", { max: 64 }), c.user.id);
  await assertCanPost(conv, c.user.id);
  const message = await postMessage({
    conversationId: conv.id,
    authorId: c.user.id,
    content: m.content,
    kind: m.kind === "activity" ? "text" : (m.kind as "text" | "sticker" | "gif"),
    attachments: m.attachments,
    forwarded: true,
  });
  return { message };
});

export { messageById };
