import { randomInt } from "crypto";
import { and, asc, desc, eq, inArray } from "drizzle-orm";
import { db, pool } from "@/db";
import { activities, activityResponses, conversations, roomMembers } from "@/db/schema";
import type { Activity, ActivityKind, UserLite } from "@/lib/types";
import { bad, forbidden, hub, int, notFound, oneOf, rateLimit, route, str } from "../core";
import { award, getUsers, memberIdsOfConversation, newId, notify, postMessage, requireMember, toLite } from "../services";

type Row = typeof activities.$inferSelect;
type Resp = typeof activityResponses.$inferSelect;
const KINDS = ["poll", "quiz", "qa", "guess", "challenge", "giveaway", "event", "countdown", "media"] as const;

async function canModerate(conv: typeof conversations.$inferSelect, userId: string) {
  if (conv.kind !== "room" || !conv.roomId) return false;
  const [m] = await db.select().from(roomMembers).where(and(eq(roomMembers.roomId, conv.roomId), eq(roomMembers.userId, userId)));
  return !!m && (m.role === "owner" || m.role === "mod");
}

async function serialize(rows: Row[], viewerId: string): Promise<Activity[]> {
  if (!rows.length) return [];
  const resps = await db.select().from(activityResponses).where(inArray(activityResponses.activityId, rows.map((r) => r.id)));
  const uids = new Set<string>([...rows.map((r) => r.createdBy), ...resps.map((r) => r.userId)]);
  const us = new Map((await getUsers([...uids])).map((u) => [u.id, toLite(u, viewerId)]));
  const nameOf = (id: string): UserLite | undefined => us.get(id);
  return rows.map((a) => {
    const rs: Resp[] = resps.filter((r) => r.activityId === a.id);
    const closed = !!a.closedAt;
    const mine = rs.find((r) => r.userId === viewerId)?.value ?? null;
    const data: Record<string, unknown> = { ...a.data };
    let summary: Record<string, unknown> = {};
    if (a.kind === "poll") {
      const opts = a.data.options as string[];
      const tallies = opts.map((_, i) => rs.filter((r) => ((r.value.choices as number[]) ?? []).includes(i)).length);
      summary = { tallies, voters: rs.length };
    } else if (a.kind === "quiz") {
      const qs = a.data.questions as { correct: number }[];
      if (!closed && a.createdBy !== viewerId) data.questions = (a.data.questions as Record<string, unknown>[]).map((q) => ({ ...q, correct: undefined }));
      if (closed) {
        const board = rs
          .map((r) => ({ user: nameOf(r.userId), score: ((r.value.answers as number[]) ?? []).reduce((s, x, i) => s + (qs[i]?.correct === x ? 1 : 0), 0) }))
          .sort((x, y) => y.score - x.score);
        summary = { board, total: qs.length };
      } else summary = { answered: rs.length };
    } else if (a.kind === "qa") {
      summary = { answers: rs.map((r) => ({ user: nameOf(r.userId), text: r.value.text, at: r.updatedAt.toISOString() })).sort((x, y) => String(x.at).localeCompare(String(y.at))) };
    } else if (a.kind === "guess") {
      if (!closed) delete data.secret;
      summary = { players: rs.length, mine: (mine?.guesses as unknown[]) ?? [], winner: a.state.winnerId ? nameOf(a.state.winnerId as string) : null };
    } else if (a.kind === "challenge") {
      summary = { done: rs.filter((r) => r.value.done === true).map((r) => nameOf(r.userId)) };
    } else if (a.kind === "giveaway") {
      const entered = rs.filter((r) => r.value.entered === true);
      summary = { entries: entered.length, winner: a.state.winnerId ? nameOf(a.state.winnerId as string) : null };
    } else if (a.kind === "event") {
      const by = (v: string) => rs.filter((r) => r.value.rsvp === v).map((r) => nameOf(r.userId));
      summary = { yes: by("yes"), maybe: by("maybe"), no: by("no") };
    }
    return {
      id: a.id,
      conversationId: a.conversationId,
      kind: a.kind as ActivityKind,
      createdBy: nameOf(a.createdBy) ?? { id: a.createdBy, handle: "", displayName: "Usuário", avatarUrl: null, accent: "#888", presence: "offline", statusText: "" },
      data,
      state: a.state,
      closed,
      createdAt: a.createdAt.toISOString(),
      responseCount: rs.length,
      mine: mine as Record<string, unknown> | null,
      summary,
    };
  });
}

async function emit(conversationId: string, activityId?: string) {
  hub.sendMany(await memberIdsOfConversation(conversationId), { t: "activity", conversationId, activityId });
}

function ytId(u: string): string | null {
  try {
    const url = new URL(u);
    if (url.hostname === "youtu.be") return url.pathname.slice(1, 12) || null;
    if (/(^|\.)youtube\.com$/.test(url.hostname)) {
      const v = url.searchParams.get("v") ?? url.pathname.match(/\/(?:embed|shorts)\/([\w-]{11})/)?.[1];
      return v && /^[\w-]{11}$/.test(v) ? v : null;
    }
  } catch {}
  return null;
}

function validateData(kind: ActivityKind, b: Record<string, unknown>): Record<string, unknown> {
  switch (kind) {
    case "poll": {
      const options = Array.isArray(b.options) ? b.options.map((o) => str(o, "Opção", { max: 80 })) : [];
      if (options.length < 2 || options.length > 10) throw bad("A enquete precisa de 2 a 10 opções.");
      return { question: str(b.question, "Pergunta", { max: 200 }), options, multiple: b.multiple === true };
    }
    case "quiz": {
      if (!Array.isArray(b.questions) || b.questions.length < 1 || b.questions.length > 10) throw bad("O quiz precisa de 1 a 10 perguntas.");
      const questions = b.questions.map((q: Record<string, unknown>) => {
        const options = Array.isArray(q.options) ? q.options.map((o) => str(o, "Alternativa", { max: 80 })) : [];
        if (options.length < 2 || options.length > 6) throw bad("Cada pergunta precisa de 2 a 6 alternativas.");
        return { q: str(q.q, "Pergunta", { max: 200 }), options, correct: int(q.correct, "Resposta correta", 0, options.length - 1) };
      });
      return { title: str(b.title, "Título", { max: 80, optional: true }) || "Quiz", questions };
    }
    case "qa":
      return { question: str(b.question, "Pergunta", { max: 300 }) };
    case "guess": {
      const min = int(b.min, "Mínimo", -1_000_000, 1_000_000, 1);
      const max = int(b.max, "Máximo", min + 1, 1_000_000, 100);
      return { title: str(b.title, "Título", { max: 80, optional: true }) || "Adivinhe o número", min, max, secret: randomInt(min, max + 1) };
    }
    case "challenge":
      return { title: str(b.title, "Título", { max: 100 }), description: str(b.description, "Descrição", { max: 300, optional: true, multiline: true }) };
    case "giveaway":
      return { prize: str(b.prize, "Prêmio", { max: 100 }) };
    case "event":
    case "countdown": {
      const at = new Date(String(b.at));
      if (isNaN(at.getTime())) throw bad("Data inválida.");
      if (at.getTime() < Date.now() - 3600_000) throw bad("Escolha uma data futura.");
      if (at.getTime() > Date.now() + 5 * 365 * 86400_000) throw bad("Data distante demais.");
      return { title: str(b.title, "Título", { max: 100 }), description: kind === "event" ? str(b.description, "Descrição", { max: 300, optional: true, multiline: true }) : "", at: at.toISOString() };
    }
    case "media": {
      const url = str(b.url, "Link", { max: 500 });
      const title = str(b.title, "Título", { max: 100, optional: true });
      const id = ytId(url);
      if (id) return { provider: "youtube", videoId: id, url, title: title || `YouTube · ${id}` };
      let u: URL;
      try {
        u = new URL(url);
      } catch {
        throw bad("Link inválido.");
      }
      if (u.protocol !== "https:" && !/^\/api\/files\//.test(url)) throw bad("Use um link https.");
      const ext = u.pathname.split(".").pop()?.toLowerCase() ?? "";
      const audio = ["mp3", "ogg", "wav", "m4a", "aac", "opus"].includes(ext);
      const video = ["mp4", "webm", "mov"].includes(ext);
      if (!audio && !video) throw bad("Use um link do YouTube ou um arquivo de áudio/vídeo direto (mp3, ogg, wav, m4a, mp4, webm).");
      return { provider: "file", type: audio ? "audio" : "video", url: u.toString(), title: title || u.pathname.split("/").pop() || "Mídia" };
    }
  }
}

function describe(kind: ActivityKind, d: Record<string, unknown>, who: string): string {
  switch (kind) {
    case "poll": return `📊 ${who} criou uma enquete: “${d.question}”`;
    case "quiz": return `🧠 ${who} abriu um quiz: “${d.title}” (${(d.questions as unknown[]).length} perguntas)`;
    case "qa": return `❓ ${who} perguntou: “${d.question}”`;
    case "guess": return `🔢 ${who} iniciou um jogo de adivinhação (${d.min}–${d.max})`;
    case "challenge": return `🏁 ${who} lançou um desafio: “${d.title}”`;
    case "giveaway": return `🎁 ${who} abriu um sorteio: ${d.prize}`;
    case "event": return `📅 ${who} agendou um evento: “${d.title}”`;
    case "countdown": return `⏳ ${who} iniciou uma contagem regressiva: “${d.title}”`;
    default: return "";
  }
}

route("GET", "/conversations/:id/activities", async (c) => {
  await requireMember(c.params.id, c.user.id);
  const kind = c.query.get("kind");
  const rows = await db
    .select()
    .from(activities)
    .where(and(eq(activities.conversationId, c.params.id), kind && (KINDS as readonly string[]).includes(kind) ? eq(activities.kind, kind) : undefined))
    .orderBy(kind === "media" ? asc(activities.createdAt) : desc(activities.createdAt))
    .limit(kind === "media" ? 200 : 60);
  const list = kind === "media" ? [...rows.filter((r) => !r.closedAt), ...rows.filter((r) => r.closedAt).slice(-8)] : rows;
  return { activities: await serialize(list, c.user.id) };
});

route("POST", "/conversations/:id/activities", async (c) => {
  rateLimit(`act:${c.user.id}`, 12, 60_000);
  const { conv } = await requireMember(c.params.id, c.user.id);
  const b = await c.body();
  const kind = oneOf(b.kind, "Tipo", KINDS);
  const cnt = await pool.query("select count(*)::int n from activities where conversation_id=$1 and closed_at is null and kind<>'media'", [conv.id]);
  if (cnt.rows[0].n >= 40) throw bad("Há atividades abertas demais nesta conversa. Encerre algumas.");
  const data = validateData(kind, (b.data ?? {}) as Record<string, unknown>);
  const state: Record<string, unknown> = {};
  if (kind === "media") {
    const pending = await pool.query("select count(*)::int n from activities where conversation_id=$1 and kind='media' and closed_at is null", [conv.id]);
    if (pending.rows[0].n >= 50) throw bad("A fila de mídia está cheia.");
    if (pending.rows[0].n === 0) state.startedAt = Date.now();
  }
  const id = newId();
  await db.insert(activities).values({ id, conversationId: conv.id, kind, createdBy: c.user.id, data, state });
  if (kind !== "media") {
    await postMessage({ conversationId: conv.id, authorId: c.user.id, content: describe(kind, data, c.user.displayName), kind: "activity" });
    const type = kind === "event" || kind === "countdown" ? "event" : "activity";
    const members = await pool.query("select user_id from conversation_members where conversation_id=$1 and muted=false and user_id<>$2 limit 100", [conv.id, c.user.id]);
    for (const m of members.rows)
      await notify(m.user_id, { type, title: describe(kind, data, c.user.displayName).slice(0, 120), data: { conversationId: conv.id, activityId: id }, coalesceKey: `act:${conv.id}:${kind}` });
  }
  await award(c.user.id, "first_activity");
  await emit(conv.id, id);
  const [row] = await db.select().from(activities).where(eq(activities.id, id));
  return { activity: (await serialize([row], c.user.id))[0] };
});

async function loadActivity(id: string, userId: string) {
  const [a] = await db.select().from(activities).where(eq(activities.id, id));
  if (!a) throw notFound("Atividade não encontrada.");
  const { conv } = await requireMember(a.conversationId, userId);
  const mod = await canModerate(conv, userId);
  return { a, conv, mod };
}

route("POST", "/activities/:id/respond", async (c) => {
  rateLimit(`resp:${c.user.id}`, 60, 60_000);
  const { a, conv } = await loadActivity(c.params.id, c.user.id);
  if (a.closedAt) throw bad("Esta atividade já foi encerrada.");
  const b = await c.body();
  const v = (b.value ?? {}) as Record<string, unknown>;
  const [existing] = await db.select().from(activityResponses).where(and(eq(activityResponses.activityId, a.id), eq(activityResponses.userId, c.user.id)));
  let value: Record<string, unknown>;
  let result: Record<string, unknown> = {};
  switch (a.kind) {
    case "poll": {
      const n = (a.data.options as string[]).length;
      const choices = Array.isArray(v.choices) ? [...new Set<number>(v.choices.map((x) => int(x, "Opção", 0, n - 1)))] : [];
      if (!choices.length) throw bad("Escolha uma opção.");
      if (!a.data.multiple && choices.length > 1) throw bad("Escolha apenas uma opção.");
      value = { choices };
      break;
    }
    case "quiz": {
      if (existing) throw bad("Você já respondeu este quiz.");
      const qs = a.data.questions as { options: string[] }[];
      if (!Array.isArray(v.answers) || v.answers.length !== qs.length) throw bad("Responda todas as perguntas.");
      value = { answers: v.answers.map((x, i) => int(x, "Resposta", 0, qs[i].options.length - 1)) };
      break;
    }
    case "qa":
      value = { text: str(v.text, "Resposta", { max: 500, multiline: true }) };
      break;
    case "guess": {
      const guesses = ((existing?.value.guesses as { n: number; res: string }[]) ?? []).slice();
      if (guesses.length >= 50) throw bad("Você usou todas as tentativas.");
      const n = int(v.guess, "Palpite", a.data.min as number, a.data.max as number);
      const secret = a.data.secret as number;
      const res = n === secret ? "correct" : n < secret ? "higher" : "lower";
      guesses.push({ n, res });
      value = { guesses };
      result = { result: res };
      break;
    }
    case "challenge":
      value = { done: v.done === true };
      break;
    case "giveaway":
      value = { entered: v.entered !== false };
      break;
    case "event":
      value = { rsvp: oneOf(v.rsvp, "RSVP", ["yes", "maybe", "no"]) };
      break;
    default:
      throw bad("Esta atividade não aceita respostas.");
  }
  await db
    .insert(activityResponses)
    .values({ activityId: a.id, userId: c.user.id, value })
    .onConflictDoUpdate({ target: [activityResponses.activityId, activityResponses.userId], set: { value, updatedAt: new Date() } });
  if (a.kind === "guess" && result.result === "correct") {
    await db.update(activities).set({ closedAt: new Date(), state: { winnerId: c.user.id } }).where(eq(activities.id, a.id));
    await postMessage({ conversationId: conv.id, authorId: c.user.id, content: `🎉 ${c.user.displayName} acertou o número ${a.data.secret}!`, kind: "activity" });
  }
  await emit(conv.id, a.id);
  return { ok: true, ...result };
});

route("POST", "/activities/:id/close", async (c) => {
  const { a, conv, mod } = await loadActivity(c.params.id, c.user.id);
  if (a.createdBy !== c.user.id && !mod) throw forbidden("Só quem criou (ou um moderador) pode encerrar.");
  if (a.closedAt) return { ok: true };
  await db.update(activities).set({ closedAt: new Date() }).where(eq(activities.id, a.id));
  if (a.kind === "poll" || a.kind === "quiz") {
    const [row] = await db.select().from(activities).where(eq(activities.id, a.id));
    const [s] = await serialize([row], c.user.id);
    let text = "";
    if (a.kind === "poll") {
      const t = s.summary.tallies as number[];
      text = `📊 Resultado da enquete “${a.data.question}”:\n` + (a.data.options as string[]).map((o, i) => `• ${o}: ${t[i]}`).join("\n");
    } else {
      const board = (s.summary.board as { user?: UserLite; score: number }[]).slice(0, 5);
      text = `🧠 Resultado do quiz “${a.data.title}”:\n` + (board.length ? board.map((x, i) => `${i + 1}. ${x.user?.displayName ?? "?"} — ${x.score}/${s.summary.total}`).join("\n") : "Ninguém respondeu.");
    }
    await postMessage({ conversationId: conv.id, authorId: c.user.id, content: text, kind: "activity" });
  }
  await emit(conv.id, a.id);
  return { ok: true };
});

route("POST", "/activities/:id/draw", async (c) => {
  const { a, conv, mod } = await loadActivity(c.params.id, c.user.id);
  if (a.kind !== "giveaway") throw bad("Não é um sorteio.");
  if (a.createdBy !== c.user.id && !mod) throw forbidden("Só quem criou o sorteio pode sorteá-lo.");
  if (a.closedAt) throw bad("O sorteio já foi realizado.");
  const rs = (await db.select().from(activityResponses).where(eq(activityResponses.activityId, a.id))).filter((r) => r.value.entered === true);
  if (!rs.length) throw bad("Ninguém entrou no sorteio ainda.");
  const winner = rs[randomInt(0, rs.length)].userId;
  await db.update(activities).set({ closedAt: new Date(), state: { winnerId: winner } }).where(eq(activities.id, a.id));
  const [w] = await getUsers([winner]);
  await postMessage({ conversationId: conv.id, authorId: c.user.id, content: `🎁 Sorteio “${a.data.prize}”: o vencedor é ${w?.displayName ?? "?"}! (${rs.length} participante${rs.length > 1 ? "s" : ""})`, kind: "activity" });
  await notify(winner, { type: "activity", title: `Você ganhou o sorteio: ${a.data.prize}`, data: { conversationId: conv.id, activityId: a.id } });
  await emit(conv.id, a.id);
  return { ok: true };
});

route("POST", "/activities/:id/next", async (c) => {
  const { a, conv } = await loadActivity(c.params.id, c.user.id);
  if (a.kind !== "media") throw bad("Não é um item de mídia.");
  if (a.closedAt) return { ok: true };
  await db.update(activities).set({ closedAt: new Date() }).where(eq(activities.id, a.id));
  const pend = await pool.query("select id from activities where conversation_id=$1 and kind='media' and closed_at is null order by created_at asc limit 1", [conv.id]);
  if (pend.rows[0]) await db.update(activities).set({ state: { startedAt: Date.now() } }).where(eq(activities.id, pend.rows[0].id));
  await emit(conv.id, a.id);
  return { ok: true };
});

route("DELETE", "/activities/:id", async (c) => {
  const { a, conv, mod } = await loadActivity(c.params.id, c.user.id);
  if (a.createdBy !== c.user.id && !mod) throw forbidden();
  await db.delete(activities).where(eq(activities.id, a.id));
  if (a.kind === "media" && !a.closedAt) {
    const cur = await pool.query("select id, state from activities where conversation_id=$1 and kind='media' and closed_at is null order by created_at asc limit 1", [conv.id]);
    if (cur.rows[0] && !cur.rows[0].state?.startedAt) await db.update(activities).set({ state: { startedAt: Date.now() } }).where(eq(activities.id, cur.rows[0].id));
  }
  await emit(conv.id);
  return { ok: true };
});

route("GET", "/events", async (c) => {
  const rows = await pool.query(
    `select a.* from activities a join conversation_members cm on cm.conversation_id=a.conversation_id and cm.user_id=$1
     where a.kind in ('event','countdown') and a.closed_at is null and (a.data->>'at')::timestamptz > now() - interval '2 days' order by (a.data->>'at')::timestamptz asc limit 200`,
    [c.user.id],
  );
  const mapped: Row[] = rows.rows.map((r) => ({
    id: r.id,
    conversationId: r.conversation_id,
    kind: r.kind,
    createdBy: r.created_by,
    data: r.data,
    state: r.state,
    closedAt: r.closed_at,
    createdAt: new Date(r.created_at),
  }));
  return { activities: await serialize(mapped, c.user.id) };
});

route("POST", "/events/:id/remind", async (c) => {
  const { a } = await loadActivity(c.params.id, c.user.id);
  if (a.kind !== "event" && a.kind !== "countdown") throw bad("Não é um evento.");
  await notify(c.user.id, { type: "event", title: `Começou: ${a.data.title}`, data: { conversationId: a.conversationId, activityId: a.id }, coalesceKey: `remind:${a.id}` });
  return { ok: true };
});

/* ------------------------- dice / roulette / teams ---------------------- */

function shuffle<T>(arr: T[]): T[] {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = randomInt(0, i + 1);
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

route("POST", "/conversations/:id/roll", async (c) => {
  rateLimit(`roll:${c.user.id}`, 15, 30_000, "Calma! Muitos sorteios seguidos.");
  const { conv } = await requireMember(c.params.id, c.user.id);
  const b = await c.body();
  const type = oneOf(b.type, "Tipo", ["dice", "coin", "roulette", "teams"]);
  const who = c.user.displayName;
  let content = "";
  let result: Record<string, unknown> = {};
  if (type === "dice") {
    const sides = int(b.sides, "Lados", 2, 1000, 6);
    const count = int(b.count, "Quantidade", 1, 20, 1);
    const rolls = Array.from({ length: count }, () => randomInt(1, sides + 1));
    const total = rolls.reduce((s, x) => s + x, 0);
    content = `🎲 ${who} rolou ${count}d${sides}: ${count > 1 ? `${rolls.join(" + ")} = ${total}` : total}`;
    result = { rolls, total };
  } else if (type === "coin") {
    const r = randomInt(0, 2) ? "Cara" : "Coroa";
    content = `🪙 ${who} jogou uma moeda: ${r}!`;
    result = { value: r };
  } else if (type === "roulette") {
    const options = Array.isArray(b.options) ? b.options.map((o: unknown) => str(o, "Opção", { max: 40 })) : [];
    if (options.length < 2 || options.length > 30) throw bad("A roleta precisa de 2 a 30 opções.");
    const idx = randomInt(0, options.length);
    content = `🎡 ${who} girou a roleta (${options.length} opções) e caiu em: **${options[idx]}**`;
    result = { index: idx, value: options[idx] };
  } else {
    const names = Array.isArray(b.names) ? [...new Set<string>(b.names.map((o: unknown) => str(o, "Nome", { max: 40 })))] : [];
    const n = int(b.teams, "Times", 2, 10, 2);
    if (names.length < n) throw bad("Há menos nomes do que times.");
    if (names.length > 60) throw bad("Máximo de 60 nomes.");
    const teams: string[][] = Array.from({ length: n }, () => []);
    shuffle(names).forEach((nm, i) => teams[i % n].push(nm));
    content = `👥 ${who} sorteou ${n} times:\n` + teams.map((t, i) => `**Time ${i + 1}:** ${t.join(", ")}`).join("\n");
    result = { teams };
  }
  const message = await postMessage({ conversationId: conv.id, authorId: c.user.id, content, kind: "activity" });
  return { message, result };
});
