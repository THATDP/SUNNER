import { db } from "@/db";
import { users } from "@/db/schema";
import { eq } from "drizzle-orm";
import "@/server/routes";
import { ensureDb, hub, rateLimit, ApiError, userFromRequest } from "@/server/core";
import { broadcastPresence } from "@/server/services";
import { hubCleanupUser } from "@/server/routes/voice-cleanup";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(req: Request) {
  try {
    await ensureDb();
    const user = await userFromRequest(req);
    if (!user) return Response.json({ error: "Sessão inválida." }, { status: 401 });
    rateLimit(`sse:${user.id}`, 40, 60_000);
    const enc = new TextEncoder();
    let hb: ReturnType<typeof setInterval> | undefined;
    let closed = false;
    const conn = { id: crypto.randomUUID(), send: (_: string) => {}, close: () => {} };

    const cleanup = () => {
      if (closed) return;
      closed = true;
      if (hb) clearInterval(hb);
      const left = hub.remove(user.id, conn);
      if (left === 0) {
        const t = setTimeout(async () => {
          hub.offlineTimers.delete(user.id);
          if (hub.isOnline(user.id)) return;
          hub.idle.delete(user.id);
          hubCleanupUser(user.id);
          try {
            await db.update(users).set({ lastSeen: new Date() }).where(eq(users.id, user.id));
            await broadcastPresence(user.id);
          } catch {}
        }, 8000);
        hub.offlineTimers.set(user.id, t);
      }
    };

    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        conn.send = (chunk: string) => controller.enqueue(enc.encode(chunk));
        conn.close = () => {
          try {
            controller.close();
          } catch {}
        };
        const n = hub.add(user.id, conn);
        controller.enqueue(enc.encode(`retry: 2500\n\ndata: ${JSON.stringify({ t: "hello", userId: user.id })}\n\n`));
        hb = setInterval(() => {
          try {
            controller.enqueue(enc.encode(": ping\n\n"));
          } catch {
            cleanup();
          }
        }, 20000);
        if (n === 1) void broadcastPresence(user.id).catch(() => {});
        req.signal.addEventListener("abort", () => {
          cleanup();
          conn.close();
        });
      },
      cancel() {
        cleanup();
      },
    });
    return new Response(stream, {
      headers: {
        "Content-Type": "text/event-stream; charset=utf-8",
        "Cache-Control": "no-cache, no-transform",
        Connection: "keep-alive",
        "X-Accel-Buffering": "no",
      },
    });
  } catch (e) {
    if (e instanceof ApiError) return Response.json({ error: e.message }, { status: e.status });
    return Response.json({ error: "Erro interno." }, { status: 500 });
  }
}
