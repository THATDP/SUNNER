"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import { api, errMsg } from "@/lib/api";
import { actOnNotification, app, convTitle, fail, joinRoom, openApp, openDm, toast, unreadNotifs } from "@/lib/app-state";
import { SHORTCUT_DEFS, setPrefs, shortcutOf, usePrefs } from "@/lib/prefs";
import type { PublicUser, Room } from "@/lib/types";
import { relTime } from "../format";
import { Avatar, cx, Icon, Modal, Toggle } from "../ui";
import { APPS } from "./wm";

/* ------------------------------ notifications --------------------------- */

const N_ICON: Record<string, string> = { message: "chat", mention: "chat", friend: "userPlus", invite: "rooms", call: "phone", friend_room: "users", event: "calendar", activity: "game" };
const FILTERS = [
  { id: "all", label: "Todas" },
  { id: "unread", label: "Não lidas" },
  { id: "message", label: "Mensagens" },
  { id: "friend", label: "Amigos" },
  { id: "invite", label: "Convites" },
  { id: "event", label: "Eventos" },
];

export function NotificationCenter({ onClose }: { onClose: () => void }) {
  const list = app.use((s) => s.notifications);
  const prefs = usePrefs();
  const [filter, setFilter] = useState("all");
  const [perm, setPerm] = useState<string>(typeof Notification !== "undefined" ? Notification.permission : "unsupported");
  const shown = useMemo(
    () =>
      list.filter((n) => {
        if (filter === "all") return true;
        if (filter === "unread") return !n.read;
        if (filter === "message") return n.type === "message" || n.type === "mention";
        if (filter === "friend") return n.type === "friend" || n.type === "friend_room";
        if (filter === "invite") return n.type === "invite" || n.type === "call";
        if (filter === "event") return n.type === "event" || n.type === "activity";
        return true;
      }),
    [list, filter],
  );
  const markAll = () => {
    app.set((s) => ({ notifications: s.notifications.map((n) => ({ ...n, read: true })) }));
    api("/notifications/read", { body: { all: true } }).catch(fail);
  };
  const clear = () => {
    app.set({ notifications: [] });
    api("/notifications", { method: "DELETE" }).catch(fail);
  };
  const askPerm = async () => {
    if (typeof Notification === "undefined") return;
    const p = await Notification.requestPermission();
    setPerm(p);
    if (p === "granted") setPrefs({ notifDesktop: true });
    else toast({ kind: "error", title: "Permissão de notificações negada no navegador." });
  };
  return (
    <div className="anim-pop glass shadow-theme r-lg fixed right-2 top-14 z-[8000] flex max-h-[75vh] w-[min(380px,calc(100vw-1rem))] flex-col overflow-hidden" style={{ background: "var(--surface)" }}>
      <div className="border-line flex items-center justify-between border-b px-4 py-3">
        <h2 className="font-heading text-sm font-semibold">Notificações</h2>
        <div className="flex items-center gap-1">
          <button className="btn btn-ghost text-xs" onClick={markAll}>
            Marcar lidas
          </button>
          <button className="btn btn-ghost text-xs" onClick={clear}>
            Limpar
          </button>
          <button className="btn btn-ghost btn-icon" onClick={onClose} aria-label="Fechar">
            <Icon name="x" size={16} />
          </button>
        </div>
      </div>
      <div className="border-line flex items-center justify-between gap-3 border-b px-4 py-2">
        <label className="flex items-center gap-2 text-xs">
          <Icon name="bellOff" size={14} className="text-muted" /> Não perturbe
        </label>
        <Toggle checked={prefs.dnd} onChange={(v) => setPrefs({ dnd: v })} label="Não perturbe" />
      </div>
      {perm !== "granted" && perm !== "unsupported" && (
        <button onClick={askPerm} className="bg-accent-soft text-accent-soft border-line border-b px-4 py-2 text-left text-xs hover:underline">
          Ativar notificações do navegador (aparecem quando o SUNNER está em segundo plano)
        </button>
      )}
      <div className="flex gap-1 overflow-x-auto px-3 py-2">
        {FILTERS.map((f) => (
          <button key={f.id} onClick={() => setFilter(f.id)} className={cx("chip whitespace-nowrap", filter === f.id && "!bg-accent-soft !text-accent !border-transparent")}>
            {f.label}
          </button>
        ))}
      </div>
      <div className="min-h-24 flex-1 overflow-y-auto px-2 pb-2">
        {shown.length === 0 && <div className="text-muted p-8 text-center text-sm">Nada por aqui.</div>}
        {shown.map((n) => (
          <div key={n.id} className={cx("row group items-start", !n.read && "bg-accent-soft")} onClick={() => {
            actOnNotification(n);
            onClose();
          }}>
            <div className={cx("mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-full", n.read ? "bg-surface2 text-muted" : "bg-accent-grad text-accentfg")}>
              <Icon name={N_ICON[n.type] ?? "bell"} size={15} />
            </div>
            <div className="min-w-0 flex-1">
              <div className="text-sm font-medium leading-snug">{n.title}</div>
              {n.body && <div className="text-muted line-clamp-2 text-xs">{n.body}</div>}
              <div className="text-muted mt-0.5 text-[0.68rem]">{relTime(n.createdAt)}</div>
            </div>
            <button
              className="btn btn-ghost btn-icon opacity-0 group-hover:opacity-100"
              aria-label="Remover"
              onClick={(e) => {
                e.stopPropagation();
                app.set((s) => ({ notifications: s.notifications.filter((x) => x.id !== n.id) }));
                api(`/notifications/${n.id}`, { method: "DELETE" }).catch(fail);
              }}
            >
              <Icon name="x" size={14} />
            </button>
          </div>
        ))}
      </div>
    </div>
  );
}

export const useUnreadNotifs = () => app.use(unreadNotifs);

/* --------------------------- command palette ---------------------------- */

interface Item {
  key: string;
  group: string;
  label: string;
  sub?: string;
  icon: string;
  run: () => void;
  user?: PublicUser;
}

export function CommandPalette({ onClose, extra }: { onClose: () => void; extra: Item[] }) {
  const [q, setQ] = useState("");
  const [sel, setSel] = useState(0);
  const [remote, setRemote] = useState<{ users: PublicUser[]; rooms: Room[]; messages: { id: number; conversationId: string; content: string; author: string }[] } | null>(null);
  const s = app.use((x) => x);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => input.current?.focus(), []);
  useEffect(() => {
    const term = q.trim();
    if (term.length < 2) {
      setRemote(null);
      return;
    }
    const t = setTimeout(() => api(`/search?q=${encodeURIComponent(term)}`).then(setRemote).catch(() => setRemote(null)), 250);
    return () => clearTimeout(t);
  }, [q]);

  const items = useMemo<Item[]>(() => {
    const term = q.trim().toLowerCase();
    const m = (t: string) => !term || t.toLowerCase().includes(term);
    const out: Item[] = [];
    for (const a of APPS.filter((x) => x.dock)) if (m(a.label) || m(a.desc)) out.push({ key: `app-${a.id}`, group: "Aplicativos", label: a.label, sub: a.desc, icon: a.icon, run: () => openApp(a.id) });
    for (const e of extra) if (m(e.label)) out.push(e);
    for (const f of s.friends.friends) if (term && (m(f.user.displayName) || m(f.user.handle))) out.push({ key: `fr-${f.user.id}`, group: "Amigos", label: f.user.displayName, sub: `@${f.user.handle}`, icon: "user", user: f.user, run: async () => {
      const id = await openDm(f.user.id);
      if (id) openApp("chat", { conversationId: id });
    } });
    for (const c of Object.values(s.conversations)) {
      const t = convTitle(c, s.me?.id);
      if (term && m(t)) out.push({ key: `cv-${c.id}`, group: "Conversas", label: t, sub: c.lastMessage?.snippet, icon: c.kind === "room" ? "rooms" : "chat", run: () => (c.kind === "room" && c.roomId ? openApp("room", { roomId: c.roomId }) : openApp("chat", { conversationId: c.id })) });
    }
    if (remote) {
      for (const u of remote.users) if (u.relation !== "self") out.push({ key: `u-${u.id}`, group: "Pessoas", label: u.displayName, sub: `@${u.handle}`, icon: "user", user: u, run: () => openApp("profile", { userId: u.id }) });
      for (const r of remote.rooms) out.push({ key: `r-${r.id}`, group: "Salas", label: r.name, sub: `${r.memberCount} participante(s) · ${r.id}`, icon: "rooms", run: () => (r.role ? openApp("room", { roomId: r.id }) : void joinRoom({ roomId: r.id })) });
      for (const msg of remote.messages) out.push({ key: `m-${msg.id}`, group: "Mensagens", label: msg.content, sub: `de ${msg.author}`, icon: "chat", run: () => {
        const c = s.conversations[msg.conversationId];
        if (c?.kind === "room" && c.roomId) openApp("room", { roomId: c.roomId });
        else openApp("chat", { conversationId: msg.conversationId });
      } });
    }
    return out.slice(0, 40);
  }, [q, s.friends.friends, s.conversations, s.me?.id, remote, extra]);

  useEffect(() => setSel(0), [q]);
  const go = (i: Item | undefined) => {
    if (!i) return;
    onClose();
    try {
      i.run();
    } catch (e) {
      toast({ kind: "error", title: errMsg(e) });
    }
  };
  let lastGroup = "";
  return (
    <div className="anim-fade fixed inset-0 z-[9100] flex items-start justify-center bg-black/55 p-3 pt-[10vh] backdrop-blur-[2px]" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="anim-pop glass r-lg shadow-theme flex max-h-[70vh] w-full max-w-xl flex-col overflow-hidden" style={{ background: "var(--surface)" }} role="dialog" aria-label="Busca global">
        <div className="border-line flex items-center gap-3 border-b px-4 py-3">
          <Icon name="search" className="text-muted" />
          <input
            ref={input}
            value={q}
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "ArrowDown") {
                e.preventDefault();
                setSel((x) => Math.min(items.length - 1, x + 1));
              } else if (e.key === "ArrowUp") {
                e.preventDefault();
                setSel((x) => Math.max(0, x - 1));
              } else if (e.key === "Enter") go(items[sel]);
              else if (e.key === "Escape") onClose();
            }}
            placeholder="Buscar apps, amigos, salas, mensagens…"
            className="flex-1 bg-transparent text-sm outline-none"
            aria-label="Buscar"
          />
          <kbd className="chip">Esc</kbd>
        </div>
        <div className="overflow-y-auto p-2">
          {items.length === 0 && <div className="text-muted p-8 text-center text-sm">Nenhum resultado.</div>}
          {items.map((i, idx) => {
            const head = i.group !== lastGroup ? i.group : null;
            lastGroup = i.group;
            return (
              <div key={i.key}>
                {head && <div className="label px-3 pb-1 pt-2">{head}</div>}
                <button className={cx("row w-full text-left", idx === sel && "sel")} onMouseEnter={() => setSel(idx)} onClick={() => go(i)}>
                  {i.user ? <Avatar user={i.user} size={28} /> : <Icon name={i.icon} className="text-accent" />}
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-sm">{i.label}</div>
                    {i.sub && <div className="text-muted truncate text-xs">{i.sub}</div>}
                  </div>
                  {idx === sel && <Icon name="right" size={14} className="text-muted" />}
                </button>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}

/* ------------------------------ shortcuts help -------------------------- */

export function ShortcutsHelp({ open, onClose }: { open: boolean; onClose: () => void }) {
  const prefs = usePrefs();
  return (
    <Modal open={open} onClose={onClose} title="Atalhos de teclado" width={460}>
      <div className="space-y-1">
        {SHORTCUT_DEFS.map((s) => (
          <div key={s.id} className="flex items-center justify-between py-1.5 text-sm">
            <span>{s.label}</span>
            <kbd className="chip !text-fg">{shortcutOf(s.id, prefs).replace("Key", "")}</kbd>
          </div>
        ))}
        <div className="flex items-center justify-between py-1.5 text-sm">
          <span>Abrir app do dock</span>
          <kbd className="chip !text-fg">Alt+1…9</kbd>
        </div>
        <p className="text-muted pt-2 text-xs">Você pode redefinir os atalhos em Configurações → Atalhos.</p>
      </div>
    </Modal>
  );
}
