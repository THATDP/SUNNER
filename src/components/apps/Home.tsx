"use client";
import { useEffect, useState } from "react";
import { api } from "@/lib/api";
import { app, joinRoom, openApp, openDm, unreadTotal } from "@/lib/app-state";
import { ACHIEVEMENTS } from "@/lib/constants";
import type { Activity, Room } from "@/lib/types";
import { Avatar, Icon, Logo } from "../ui";
import { fmtCountdown } from "./Events";

export default function Home() {
  const me = app.use((s) => s.me)!;
  const friends = app.use((s) => s.friends);
  const presence = app.use((s) => s.presence);
  const unread = app.use(unreadTotal);
  const rooms = app.use((s) => s.rooms);
  const [disc, setDisc] = useState<Room[]>([]);
  const [events, setEvents] = useState<Activity[]>([]);
  const [, tick] = useState(0);
  useEffect(() => {
    api("/rooms/discover").then((d) => setDisc((d.rooms as Room[]).filter((r) => !r.role && !r.locked).slice(0, 4))).catch(() => {});
    api("/events").then((d) => setEvents((d.activities as Activity[]).filter((a) => new Date(a.data.at as string).getTime() > Date.now()).slice(0, 3))).catch(() => {});
    const t = setInterval(() => tick((n) => n + 1), 1000);
    return () => clearInterval(t);
  }, []);
  const online = friends.friends.filter((f) => (presence[f.user.id]?.presence ?? f.user.presence) !== "offline");
  const active = Object.values(rooms).filter((r) => r.onlineCount > 0);
  const hour = new Date().getHours();
  const greet = hour < 5 ? "Boa madrugada" : hour < 12 ? "Bom dia" : hour < 18 ? "Boa tarde" : "Boa noite";
  return (
    <div className="h-full space-y-4 overflow-y-auto p-4">
      <div className="flex items-center gap-3">
        <Logo size={44} />
        <div className="min-w-0">
          <div className="font-heading truncate text-lg font-bold">{greet}, {me.displayName.split(" ")[0]}!</div>
          <div className="text-muted text-xs">@{me.handle} · {online.length} amigo(s) online · {unread} não lida(s)</div>
        </div>
      </div>
      <div className="grid grid-cols-2 gap-2">
        {[
          { l: "Criar sala", i: "plus", a: () => openApp("rooms", { tab: "create" }) },
          { l: "Adicionar amigo", i: "userPlus", a: () => openApp("friends", { tab: "add" }) },
          { l: "Abrir conversas", i: "chat", a: () => openApp("chats") },
          { l: "Soundboard", i: "speaker", a: () => openApp("sounds") },
        ].map((x) => (
          <button key={x.l} onClick={x.a} className="bd r flex items-center gap-2 bg-surface2/50 p-3 text-left text-sm font-medium transition-colors hover:border-accent">
            <span className="bg-accent-soft text-accent flex h-8 w-8 items-center justify-center rounded-lg"><Icon name={x.i} size={16} /></span>
            {x.l}
          </button>
        ))}
      </div>

      <section>
        <div className="label mb-2">Amigos online</div>
        {online.length === 0 ? (
          <p className="text-muted text-sm">{friends.friends.length ? "Ninguém online no momento." : "Você ainda não tem amigos. Compartilhe seu @ ou procure alguém pelo nome de usuário."}</p>
        ) : (
          <div className="flex flex-wrap gap-2">
            {online.slice(0, 10).map((f) => (
              <button key={f.user.id} className="flex flex-col items-center gap-1" title={f.user.displayName} onClick={async () => { const id = await openDm(f.user.id); if (id) openApp("chat", { conversationId: id }); }}>
                <Avatar user={f.user} size={42} showPresence />
                <span className="max-w-14 truncate text-[0.65rem]">{f.user.displayName}</span>
              </button>
            ))}
          </div>
        )}
      </section>

      {active.length > 0 && (
        <section>
          <div className="label mb-2">Suas salas com gente</div>
          {active.slice(0, 4).map((r) => (
            <button key={r.id} className="row w-full text-left" onClick={() => openApp("room", { roomId: r.id })}>
              <span className="flex h-8 w-8 items-center justify-center rounded-lg font-bold" style={{ background: `${r.color}33`, color: r.color }}>{r.name.charAt(0)}</span>
              <span className="min-w-0 flex-1 truncate text-sm">{r.name}</span>
              <span className="chip !text-emerald-400">{r.onlineCount} online</span>
              {r.voiceCount > 0 && <span className="chip"><Icon name="mic" size={10} /> {r.voiceCount}</span>}
            </button>
          ))}
        </section>
      )}

      <section>
        <div className="label mb-2">Próximos eventos</div>
        {events.length === 0 ? (
          <p className="text-muted text-sm">Nada agendado. Crie um evento ou contagem regressiva em <button className="text-accent underline" onClick={() => openApp("events")}>Eventos</button>.</p>
        ) : (
          events.map((a) => (
            <button key={a.id} className="row w-full text-left" onClick={() => openApp("events")}>
              <Icon name="calendar" className="text-accent" />
              <span className="min-w-0 flex-1 truncate text-sm">{a.data.title as string}</span>
              <span className="text-accent font-heading text-xs tabular-nums">{fmtCountdown(new Date(a.data.at as string).getTime() - Date.now())}</span>
            </button>
          ))
        )}
      </section>

      {disc.length > 0 && (
        <section>
          <div className="label mb-2">Salas públicas para explorar</div>
          {disc.map((r) => (
            <button key={r.id} className="row w-full text-left" onClick={() => joinRoom({ roomId: r.id })}>
              <span className="flex h-8 w-8 items-center justify-center rounded-lg font-bold" style={{ background: `${r.color}33`, color: r.color }}>{r.name.charAt(0)}</span>
              <span className="min-w-0 flex-1"><span className="block truncate text-sm">{r.name}</span><span className="text-muted block truncate text-xs">{r.description || `${r.memberCount} participante(s)`}</span></span>
              <span className="btn">Entrar</span>
            </button>
          ))}
        </section>
      )}

      <section className="bd r bg-accent-soft p-3 text-xs leading-relaxed">
        <div className="mb-1 font-semibold">🔐 Sobre sua identidade</div>
        Você usa o SUNNER sem cadastro. Sua identidade está salva neste navegador. Guarde sua <button className="text-accent underline" onClick={() => openApp("settings", { section: "account" })}>chave de recuperação</button> para não perder o acesso.
        <div className="text-muted mt-2">Conquistas: {me.achievements.map((a) => ACHIEVEMENTS[a]?.icon).join(" ")}</div>
      </section>
    </div>
  );
}
