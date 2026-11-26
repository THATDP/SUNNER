import { createHash, randomBytes } from "crypto";
import { eq } from "drizzle-orm";
import { db, pool } from "@/db";
import { users } from "@/db/schema";
import { DDL } from "@/db/ddl";

/* ------------------------------------------------------------------ */
/* Errors & validation                                                  */
/* ------------------------------------------------------------------ */

export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

export const bad = (m: string) => new ApiError(400, m);
export const forbidden = (m = "Você não tem permissão para isso.") => new ApiError(403, m);
export const notFound = (m = "Não encontrado.") => new ApiError(404, m);

// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g;
export const clean = (s: string) => s.replace(CONTROL, "").replace(/\r\n/g, "\n");

export function str(v: unknown, name: string, o: { min?: number; max: number; optional?: boolean; multiline?: boolean } = { max: 200 }): string {
  if (v === undefined || v === null || v === "") {
    if (o.optional) return "";
    if ((o.min ?? 1) > 0) throw bad(`${name} é obrigatório.`);
    return "";
  }
  if (typeof v !== "string") throw bad(`${name} inválido.`);
  let s = clean(v);
  if (!o.multiline) s = s.replace(/\n/g, " ");
  s = s.trim();
  if (s.length < (o.min ?? (o.optional ? 0 : 1))) throw bad(`${name} é curto demais.`);
  if (s.length > o.max) throw bad(`${name} excede ${o.max} caracteres.`);
  return s;
}

export function int(v: unknown, name: string, min: number, max: number, def?: number): number {
  if ((v === undefined || v === null) && def !== undefined) return def;
  const n = typeof v === "number" ? v : Number(v);
  if (!Number.isFinite(n) || !Number.isInteger(n)) throw bad(`${name} inválido.`);
  if (n < min || n > max) throw bad(`${name} deve estar entre ${min} e ${max}.`);
  return n;
}

export function oneOf<T extends string>(v: unknown, name: string, list: readonly T[], def?: T): T {
  if ((v === undefined || v === null) && def !== undefined) return def;
  if (typeof v !== "string" || !list.includes(v as T)) throw bad(`${name} inválido.`);
  return v as T;
}

export const isColor = (v: unknown): v is string => typeof v === "string" && /^#[0-9a-fA-F]{6}$/.test(v);
export function color(v: unknown, name: string, def?: string): string {
  if ((v === undefined || v === null) && def) return def;
  if (!isColor(v)) throw bad(`${name} deve ser uma cor hexadecimal (#rrggbb).`);
  return v.toLowerCase();
}

/** Only same-origin file URLs or https images are accepted for avatars / banners. */
export function safeImageUrl(v: unknown, name: string): string | null {
  if (v === undefined || v === null || v === "") return null;
  if (typeof v !== "string" || v.length > 500) throw bad(`${name} inválida.`);
  if (/^\/api\/files\/[a-zA-Z0-9-]{20,60}$/.test(v)) return v;
  try {
    const u = new URL(v);
    if (u.protocol === "https:") return u.toString();
  } catch {}
  throw bad(`${name} deve ser um arquivo enviado ou uma URL https.`);
}

export const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");
export const token = (n = 24) => randomBytes(n).toString("base64url");

/* ------------------------------------------------------------------ */
/* Rate limiting (in-memory token window)                               */
/* ------------------------------------------------------------------ */

const g = globalThis as unknown as { __sunnerRL?: Map<string, number[]>; __sunnerHub?: Hub; __sunnerReady?: Promise<void> };
const rl = (g.__sunnerRL ??= new Map<string, number[]>());

export function rateLimit(key: string, limit: number, windowMs: number, msg = "Muitas requisições. Aguarde um instante.") {
  const now = Date.now();
  const arr = (rl.get(key) ?? []).filter((t) => now - t < windowMs);
  if (arr.length >= limit) {
    rl.set(key, arr);
    throw new ApiError(429, msg);
  }
  arr.push(now);
  rl.set(key, arr);
  if (rl.size > 20000) {
    for (const [k, v] of rl) if (!v.length || now - v[v.length - 1] > 120000) rl.delete(k);
  }
}

/* ------------------------------------------------------------------ */
/* Real-time hub (Server-Sent Events) + ephemeral voice state           */
/* ------------------------------------------------------------------ */

export type VoiceState = { muted: boolean; deafened: boolean; screen: boolean; since: number };
type Conn = { id: string; send: (chunk: string) => void; close: () => void };

class Hub {
  conns = new Map<string, Set<Conn>>();
  idle = new Set<string>();
  voice = new Map<string, Map<string, VoiceState>>();
  offlineTimers = new Map<string, ReturnType<typeof setTimeout>>();

  add(userId: string, c: Conn) {
    let set = this.conns.get(userId);
    if (!set) this.conns.set(userId, (set = new Set()));
    set.add(c);
    const t = this.offlineTimers.get(userId);
    if (t) {
      clearTimeout(t);
      this.offlineTimers.delete(userId);
    }
    return set.size;
  }
  remove(userId: string, c: Conn) {
    const set = this.conns.get(userId);
    if (!set) return 0;
    set.delete(c);
    if (!set.size) this.conns.delete(userId);
    return set.size;
  }
  isOnline(userId: string) {
    return (this.conns.get(userId)?.size ?? 0) > 0;
  }
  send(userId: string, event: Record<string, unknown>) {
    const set = this.conns.get(userId);
    if (!set) return;
    const chunk = `data: ${JSON.stringify(event)}\n\n`;
    for (const c of set) {
      try {
        c.send(chunk);
      } catch {
        set.delete(c);
      }
    }
  }
  sendMany(ids: Iterable<string>, event: Record<string, unknown>) {
    for (const id of new Set(ids)) this.send(id, event);
  }
  voiceRoomOf(userId: string): string | null {
    for (const [room, m] of this.voice) if (m.has(userId)) return room;
    return null;
  }
}

export const hub: Hub = (g.__sunnerHub ??= new Hub());

/* ------------------------------------------------------------------ */
/* Database bootstrap (creates tables on a fresh database)              */
/* ------------------------------------------------------------------ */

export function ensureDb(): Promise<void> {
  return (g.__sunnerReady ??= (async () => {
    const r = await pool.query("select to_regclass('public.users') as t");
    if (!r.rows[0]?.t) {
      for (const stmt of DDL.split(/;\s*\n/)) {
        const s = stmt.trim();
        if (s) await pool.query(s);
      }
    }
  })().catch((e) => {
    g.__sunnerReady = undefined;
    throw e;
  }));
}

/* ------------------------------------------------------------------ */
/* Sessions                                                             */
/* ------------------------------------------------------------------ */

export const COOKIE = "sunner_key";
export type DbUser = typeof users.$inferSelect;

export function readCookie(req: Request, name: string): string | null {
  const h = req.headers.get("cookie");
  if (!h) return null;
  for (const part of h.split(";")) {
    const i = part.indexOf("=");
    if (i < 0) continue;
    if (part.slice(0, i).trim() === name) return decodeURIComponent(part.slice(i + 1).trim());
  }
  return null;
}

export async function userFromKey(key: string | null): Promise<DbUser | null> {
  if (!key || key.length < 20 || key.length > 120) return null;
  const [u] = await db.select().from(users).where(eq(users.keyHash, sha256(key))).limit(1);
  return u ?? null;
}

export async function userFromRequest(req: Request) {
  return userFromKey(readCookie(req, COOKIE));
}

export function sessionCookie(req: Request, key: string | null) {
  const secure = (req.headers.get("x-forwarded-proto") ?? new URL(req.url).protocol.replace(":", "")) === "https";
  const base = `${COOKIE}=${key ? encodeURIComponent(key) : ""}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${key ? 60 * 60 * 24 * 400 : 0}`;
  return secure ? `${base}; Secure` : base;
}

export function clientIp(req: Request) {
  return (req.headers.get("x-forwarded-for")?.split(",")[0] ?? req.headers.get("x-real-ip") ?? "local").trim();
}

/** CSRF defence for cookie sessions: reject cross-site state changing requests. */
export function assertSameOrigin(req: Request) {
  if (["GET", "HEAD", "OPTIONS"].includes(req.method)) return;
  const sfs = req.headers.get("sec-fetch-site");
  if (sfs) {
    if (sfs === "same-origin" || sfs === "none") return;
    throw forbidden("Requisição entre sites bloqueada.");
  }
  const origin = req.headers.get("origin");
  if (!origin) return;
  try {
    const h = new URL(origin).host;
    if (h === req.headers.get("host") || h === req.headers.get("x-forwarded-host")) return;
  } catch {}
  throw forbidden("Origem não permitida.");
}

/* ------------------------------------------------------------------ */
/* Router                                                               */
/* ------------------------------------------------------------------ */

export type Ctx = {
  req: Request;
  params: Record<string, string>;
  query: URLSearchParams;
  user: DbUser;
  ip: string;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  body: () => Promise<any>;
  cookies: string[];
};
type Handler = (c: Ctx) => Promise<unknown> | unknown;
type Route = { method: string; re: RegExp; keys: string[]; handler: Handler; auth: boolean };
const routes: Route[] = [];

export function route(method: "GET" | "POST" | "PATCH" | "PUT" | "DELETE", path: string, handler: Handler, opts: { auth?: boolean } = {}) {
  const keys: string[] = [];
  const re = new RegExp(
    "^" +
      path.replace(/:([a-zA-Z]+)/g, (_, k) => {
        keys.push(k);
        return "([^/]+)";
      }) +
      "$",
  );
  routes.push({ method, re, keys, handler, auth: opts.auth ?? true });
}

export async function dispatch(req: Request, segments: string[]): Promise<Response> {
  try {
    await ensureDb();
    assertSameOrigin(req);
    const path = "/" + segments.map((s) => decodeURIComponent(s)).join("/");
    const url = new URL(req.url);
    let matched: Route | null = null;
    let params: Record<string, string> = {};
    let pathExists = false;
    for (const r of routes) {
      const m = r.re.exec(path);
      if (!m) continue;
      pathExists = true;
      if (r.method !== req.method) continue;
      matched = r;
      params = Object.fromEntries(r.keys.map((k, i) => [k, m[i + 1]]));
      break;
    }
    if (!matched) return Response.json({ error: pathExists ? "Método não permitido." : "Rota não encontrada." }, { status: pathExists ? 405 : 404 });
    const ip = clientIp(req);
    rateLimit(`ip:${ip}`, 2000, 60_000);
    let user: DbUser | null = null;
    if (matched.auth) {
      user = await userFromRequest(req);
      if (!user) return Response.json({ error: "Sessão inválida. Recarregue a página.", code: "no_session" }, { status: 401 });
      rateLimit(`u:${user.id}`, 400, 60_000);
    }
    const cookiesOut: string[] = [];
    const ctx: Ctx = {
      req,
      params,
      query: url.searchParams,
      user: user as DbUser,
      ip,
      cookies: cookiesOut,
      body: async () => {
        const text = await req.text();
        if (text.length > 200_000) throw new ApiError(413, "Corpo da requisição grande demais.");
        if (!text) return {};
        try {
          const j = JSON.parse(text);
          if (typeof j !== "object" || j === null) throw new Error();
          return j;
        } catch {
          throw bad("JSON inválido.");
        }
      },
    };
    const out = await matched.handler(ctx);
    const res = out instanceof Response ? out : Response.json(out ?? { ok: true });
    for (const c of cookiesOut) res.headers.append("Set-Cookie", c);
    if (!res.headers.has("Cache-Control")) res.headers.set("Cache-Control", "no-store");
    return res;
  } catch (e) {
    if (e instanceof ApiError) return Response.json({ error: e.message }, { status: e.status });
    console.error("[api]", e);
    return Response.json({ error: "Erro interno do servidor." }, { status: 500 });
  }
}
