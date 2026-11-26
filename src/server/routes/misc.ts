import { randomUUID } from "crypto";
import dns from "dns/promises";
import net from "net";
import { and, eq, ilike, isNull, or, gt, sql } from "drizzle-orm";
import { db, pool } from "@/db";
import { files, rooms } from "@/db/schema";
import { ApiError, bad, notFound, rateLimit, route } from "../core";
import { serializeRooms, serializeUsers } from "../services";
import { users } from "@/db/schema";

/* ------------------------------- files --------------------------------- */

const MAX_FILE = 10 * 1024 * 1024;
const QUOTA = 200 * 1024 * 1024;
const BLOCKED_EXT = /\.(exe|dll|bat|cmd|com|scr|msi|vbs|vbe|ps1|sh|jar|apk|app|dmg|pif|cpl|hta|lnk|reg|wsf)$/i;

const MIME_ALLOW: Record<string, string[]> = {
  "image/png": ["png"],
  "image/jpeg": ["jpg", "jpeg"],
  "image/gif": ["gif"],
  "image/webp": ["webp"],
  "image/avif": ["avif"],
  "video/mp4": ["mp4", "m4v"],
  "video/webm": ["webm"],
  "video/quicktime": ["mov"],
  "audio/mpeg": ["mp3"],
  "audio/ogg": ["ogg", "oga", "opus"],
  "audio/wav": ["wav"],
  "audio/webm": ["weba", "webm"],
  "audio/mp4": ["m4a"],
  "audio/aac": ["aac"],
  "application/pdf": ["pdf"],
  "text/plain": ["txt", "md", "log", "csv"],
  "application/json": ["json"],
  "application/zip": ["zip"],
};

function magicOk(mime: string, b: Buffer): boolean {
  const hex = (n: number) => b.subarray(0, n).toString("hex");
  const ascii = (s: number, e: number) => b.subarray(s, e).toString("latin1");
  switch (mime) {
    case "image/png": return hex(4) === "89504e47";
    case "image/jpeg": return hex(3) === "ffd8ff";
    case "image/gif": return ascii(0, 4) === "GIF8";
    case "image/webp": return ascii(0, 4) === "RIFF" && ascii(8, 12) === "WEBP";
    case "image/avif": return ascii(4, 8) === "ftyp";
    case "video/mp4": case "video/quicktime": case "audio/mp4": return ascii(4, 8) === "ftyp";
    case "video/webm": case "audio/webm": return hex(4) === "1a45dfa3";
    case "audio/mpeg": return ascii(0, 3) === "ID3" || (b[0] === 0xff && (b[1] & 0xe0) === 0xe0);
    case "audio/ogg": return ascii(0, 4) === "OggS";
    case "audio/wav": return ascii(0, 4) === "RIFF" && ascii(8, 12) === "WAVE";
    case "audio/aac": return b[0] === 0xff && (b[1] & 0xf0) === 0xf0;
    case "application/pdf": return ascii(0, 4) === "%PDF";
    case "application/zip": return ascii(0, 2) === "PK";
    case "text/plain": case "application/json": return !b.subarray(0, 2000).includes(0);
    default: return false;
  }
}

route("POST", "/files", async (c) => {
  rateLimit(`upload:${c.user.id}`, 20, 60_000, "Muitos envios em pouco tempo.");
  const len = Number(c.req.headers.get("content-length") ?? 0);
  if (len > MAX_FILE) throw new ApiError(413, "Arquivo maior que o limite de 10 MB.");
  let name = "arquivo";
  try {
    name = decodeURIComponent(c.req.headers.get("x-file-name") ?? "arquivo");
  } catch {}
  name = name.replace(/[\\/\u0000-\u001f]/g, "_").replace(/^\.+/, "").slice(0, 120) || "arquivo";
  if (BLOCKED_EXT.test(name)) throw bad("Este tipo de arquivo (executável/script) não é permitido.");
  const ext = name.split(".").pop()?.toLowerCase() ?? "";
  const declared = (c.req.headers.get("content-type") ?? "").split(";")[0].trim().toLowerCase();
  const buf = Buffer.from(await c.req.arrayBuffer());
  if (!buf.length) throw bad("Arquivo vazio.");
  if (buf.length > MAX_FILE) throw new ApiError(413, "Arquivo maior que o limite de 10 MB.");
  let mime = "application/octet-stream";
  const byExt = Object.entries(MIME_ALLOW).find(([, exts]) => exts.includes(ext));
  const candidates = [declared, byExt?.[0]].filter((m): m is string => !!m && m in MIME_ALLOW);
  const matched = candidates.find((m) => magicOk(m, buf));
  if (matched) mime = matched;
  else if (candidates.length) {
    // A declared media type whose bytes do not match is rejected (prevents disguised files).
    if (/^(image|video|audio)\//.test(candidates[0])) throw bad("O conteúdo do arquivo não corresponde ao tipo informado.");
  }
  if (/^image\/svg|text\/html|javascript/.test(declared)) mime = "application/octet-stream";
  const used = await pool.query("select coalesce(sum(size),0)::bigint s from files where owner_id=$1", [c.user.id]);
  if (Number(used.rows[0].s) + buf.length > QUOTA) throw new ApiError(413, "Sua cota de armazenamento (200 MB) foi atingida.");
  const id = randomUUID();
  await db.insert(files).values({ id, ownerId: c.user.id, name, mime, size: buf.length, data: buf });
  return { file: { fileId: id, name, mime, size: buf.length, url: `/api/files/${id}` } };
});

route("GET", "/files/:id", async (c) => {
  if (!/^[a-zA-Z0-9-]{20,60}$/.test(c.params.id)) throw notFound();
  const [f] = await db.select().from(files).where(eq(files.id, c.params.id));
  if (!f) throw notFound("Arquivo não encontrado.");
  const inline = /^(image|video|audio)\//.test(f.mime);
  const total = f.data.length;
  const headers: Record<string, string> = {
    "Content-Type": f.mime,
    "X-Content-Type-Options": "nosniff",
    "Content-Security-Policy": "default-src 'none'; sandbox",
    "Cross-Origin-Resource-Policy": "same-origin",
    "Content-Disposition": `${inline ? "inline" : "attachment"}; filename*=UTF-8''${encodeURIComponent(f.name)}`,
    "Cache-Control": "private, max-age=31536000, immutable",
    "Accept-Ranges": "bytes",
  };
  const range = c.req.headers.get("range")?.match(/bytes=(\d*)-(\d*)/);
  if (range && inline) {
    const start = range[1] ? Number(range[1]) : Math.max(0, total - Number(range[2] || 0));
    const end = range[1] && range[2] ? Math.min(Number(range[2]), total - 1) : total - 1;
    if (start >= total || start > end) return new Response(null, { status: 416, headers: { "Content-Range": `bytes */${total}` } });
    return new Response(new Uint8Array(f.data.subarray(start, end + 1)), { status: 206, headers: { ...headers, "Content-Range": `bytes ${start}-${end}/${total}`, "Content-Length": String(end - start + 1) } });
  }
  return new Response(new Uint8Array(f.data), { headers: { ...headers, "Content-Length": String(total) } });
});

route("GET", "/files-usage", async (c) => {
  const r = await pool.query("select count(*)::int n, coalesce(sum(size),0)::bigint s from files where owner_id=$1", [c.user.id]);
  return { count: r.rows[0].n, bytes: Number(r.rows[0].s), quota: QUOTA };
});

/* ---------------------------- link preview ----------------------------- */

function isPrivateIp(ip: string): boolean {
  if (net.isIPv4(ip)) {
    const [a, b] = ip.split(".").map(Number);
    return a === 10 || a === 127 || a === 0 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127) || a >= 224;
  }
  const l = ip.toLowerCase();
  if (l.startsWith("::ffff:")) return isPrivateIp(l.slice(7));
  return l === "::1" || l === "::" || l.startsWith("fc") || l.startsWith("fd") || l.startsWith("fe80");
}

async function safeFetch(url: string, hops = 0): Promise<Response> {
  const u = new URL(url);
  if (!/^https?:$/.test(u.protocol)) throw bad("Protocolo não permitido.");
  if (u.port && !["80", "443"].includes(u.port)) throw bad("Porta não permitida.");
  const addrs = net.isIP(u.hostname) ? [{ address: u.hostname }] : await dns.lookup(u.hostname, { all: true });
  if (!addrs.length || addrs.some((a) => isPrivateIp(a.address))) throw bad("Endereço não permitido.");
  const res = await fetch(url, {
    redirect: "manual",
    signal: AbortSignal.timeout(5000),
    headers: { "User-Agent": "SunnerBot/1.0 (link preview)", Accept: "text/html,application/xhtml+xml" },
  });
  if (res.status >= 300 && res.status < 400 && res.headers.get("location") && hops < 3) return safeFetch(new URL(res.headers.get("location")!, url).toString(), hops + 1);
  return res;
}

const previewCache = new Map<string, { at: number; data: Record<string, unknown> | null }>();
const decodeEntities = (s: string) => s.replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">");

route("GET", "/link-preview", async (c) => {
  rateLimit(`lp:${c.user.id}`, 30, 60_000);
  const url = c.query.get("url") ?? "";
  if (url.length > 500) throw bad("URL longa demais.");
  const hit = previewCache.get(url);
  if (hit && Date.now() - hit.at < 600_000) return { preview: hit.data };
  let data: Record<string, unknown> | null = null;
  try {
    const res = await safeFetch(url);
    if (res.ok && (res.headers.get("content-type") ?? "").includes("html") && res.body) {
      const reader = res.body.getReader();
      let html = "";
      const dec = new TextDecoder();
      while (html.length < 300_000) {
        const { done, value } = await reader.read();
        if (done) break;
        html += dec.decode(value, { stream: true });
        if (html.includes("</head>")) break;
      }
      reader.cancel().catch(() => {});
      const meta = (k: string) => {
        const m = html.match(new RegExp(`<meta[^>]+(?:property|name)=["']${k}["'][^>]*content=["']([^"']*)["']`, "i")) ?? html.match(new RegExp(`<meta[^>]+content=["']([^"']*)["'][^>]*(?:property|name)=["']${k}["']`, "i"));
        return m ? decodeEntities(m[1]).trim() : "";
      };
      const title = meta("og:title") || decodeEntities(html.match(/<title[^>]*>([^<]*)<\/title>/i)?.[1] ?? "").trim();
      let image = meta("og:image");
      try {
        if (image) {
          const iu = new URL(image, url);
          image = iu.protocol === "https:" ? iu.toString() : "";
        }
      } catch {
        image = "";
      }
      if (title) data = { title: title.slice(0, 160), description: meta("og:description").slice(0, 240) || meta("description").slice(0, 240), image: image || null, site: meta("og:site_name") || new URL(url).hostname, url };
    }
  } catch {
    data = null;
  }
  previewCache.set(url, { at: Date.now(), data });
  if (previewCache.size > 300) previewCache.delete(previewCache.keys().next().value!);
  return { preview: data };
});

/* --------------------------------- GIFs --------------------------------- */

route("GET", "/gifs", async (c) => {
  rateLimit(`gif:${c.user.id}`, 40, 60_000);
  const q = (c.query.get("q") ?? "").slice(0, 60);
  const giphy = process.env.GIPHY_API_KEY;
  const tenor = process.env.TENOR_API_KEY;
  try {
    if (giphy) {
      const ep = q ? `search?q=${encodeURIComponent(q)}&` : "trending?";
      const r = await fetch(`https://api.giphy.com/v1/gifs/${ep}api_key=${giphy}&limit=24&rating=pg-13&lang=pt`, { signal: AbortSignal.timeout(6000) });
      const j = await r.json();
      return { configured: true, provider: "GIPHY", results: (j.data ?? []).map((g: { id: string; images: { original: { url: string }; fixed_width: { url: string } } }) => ({ id: g.id, url: g.images.original.url, preview: g.images.fixed_width.url })) };
    }
    if (tenor) {
      const ep = q ? `search?q=${encodeURIComponent(q)}&` : "featured?";
      const r = await fetch(`https://tenor.googleapis.com/v2/${ep}key=${tenor}&limit=24&contentfilter=medium&media_filter=gif,tinygif&locale=pt_BR`, { signal: AbortSignal.timeout(6000) });
      const j = await r.json();
      return { configured: true, provider: "Tenor", results: (j.results ?? []).map((g: { id: string; media_formats: { gif: { url: string }; tinygif: { url: string } } }) => ({ id: g.id, url: g.media_formats.gif.url, preview: g.media_formats.tinygif.url })) };
    }
  } catch {
    return { configured: true, provider: "", results: [], error: "Falha ao consultar o provedor de GIFs." };
  }
  return { configured: false, results: [] };
});

/* -------------------------------- search -------------------------------- */

route("GET", "/search", async (c) => {
  rateLimit(`gsearch:${c.user.id}`, 40, 60_000);
  const q = (c.query.get("q") ?? "").trim().slice(0, 60);
  if (q.length < 2) return { users: [], rooms: [], messages: [] };
  const like = `%${q.replace(/[%_\\]/g, "\\$&")}%`;
  const us = await db.select().from(users).where(or(ilike(users.handle, like), ilike(users.displayName, like))).limit(8);
  const rs = await db
    .select()
    .from(rooms)
    .where(and(or(ilike(rooms.name, like), ilike(rooms.id, like)), or(isNull(rooms.expiresAt), gt(rooms.expiresAt, new Date())), or(eq(rooms.privacy, "public"), sql`exists (select 1 from room_members rm where rm.room_id=${rooms.id} and rm.user_id=${c.user.id} and rm.banned=false)`)))
    .limit(8);
  const ms = await pool.query(
    `select m.id, m.conversation_id, m.content, m.created_at, u.display_name from messages m
     join conversation_members cm on cm.conversation_id=m.conversation_id and cm.user_id=$1
     join users u on u.id=m.author_id where m.deleted_at is null and m.content ilike $2 order by m.id desc limit 8`,
    [c.user.id, like],
  );
  return {
    users: (await serializeUsers(us, c.user.id)).filter((u) => u.relation !== "blocked_by"),
    rooms: await serializeRooms(rs, c.user.id),
    messages: ms.rows.map((r) => ({ id: r.id, conversationId: r.conversation_id, content: String(r.content).slice(0, 140), author: r.display_name, createdAt: new Date(r.created_at).toISOString() })),
  };
});
