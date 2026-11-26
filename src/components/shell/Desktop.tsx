"use client";
import dynamic from "next/dynamic";
import { memo, useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { api } from "@/lib/api";
import { app, convTitle, fail, openApp, refreshMe, toast, dismissToast, unreadNotifs, unreadTotal, joinRoom, usePresence } from "@/lib/app-state";
import { comboFromEvent, hydratePrefs, prefsStore, setPrefs, shortcutOf, usePrefs } from "@/lib/prefs";
import { bus } from "@/lib/store";
import { leaveVoice, toggleDeafen, toggleMute, setPtt, voiceStore, wireVoice } from "@/lib/voice";
import { AVAILABILITY_LABEL } from "@/lib/constants";
import { Avatar, cx, Dropdown, Icon, Logo, Modal, PresenceDot, Spinner } from "../ui";
import { CommandPalette, NotificationCenter, ShortcutsHelp } from "./Overlays";
import { APPS, PRESETS, appDef, applyLayout, clampMin, closeWindow, cycleWindow, deleteLayout, focusWindow, initWm, listLayouts, loadLayout, minimizeWindow, openWindow, reopenClosed, saveLayout, setArea, setRect, snapWindow, toggleMaximize, watchWm, wm } from "./wm";

const Loading = () => (
  <div className="text-muted flex h-full items-center justify-center">
    <Spinner />
  </div>
);
const CONTENT: Record<string, React.ComponentType<{ params: Record<string, string>; winId: string }>> = {
  home: dynamic(() => import("../apps/Home"), { ssr: false, loading: Loading }),
  chats: dynamic(() => import("../apps/Chats"), { ssr: false, loading: Loading }),
  chat: dynamic(() => import("../apps/Chats").then((m) => m.ChatWindow), { ssr: false, loading: Loading }),
  friends: dynamic(() => import("../apps/Friends"), { ssr: false, loading: Loading }),
  rooms: dynamic(() => import("../apps/Rooms"), { ssr: false, loading: Loading }),
  room: dynamic(() => import("../apps/Room"), { ssr: false, loading: Loading }),
  profile: dynamic(() => import("../apps/Profile"), { ssr: false, loading: Loading }),
  settings: dynamic(() => import("../apps/Settings"), { ssr: false, loading: Loading }),
  themes: dynamic(() => import("../apps/ThemeStudio"), { ssr: false, loading: Loading }),
  sounds: dynamic(() => import("../apps/Soundboard"), { ssr: false, loading: Loading }),
  activities: dynamic(() => import("../apps/Activities"), { ssr: false, loading: Loading }),
  events: dynamic(() => import("../apps/Events"), { ssr: false, loading: Loading }),
  playlist: dynamic(() => import("../apps/Playlist"), { ssr: false, loading: Loading }),
};

const AppContent = memo(function AppContent({ app: id, params, winId }: { app: string; params: Record<string, string>; winId: string }) {
  const C = CONTENT[id];
  return C ? <C params={params} winId={winId} /> : null;
});

/* ----------------------------------------------------------------------- */

function useTitle(appId: string, params: Record<string, string>): string {
  return app.use((s) => {
    if (appId === "room") return s.rooms[params.roomId]?.name ?? "Sala";
    if (appId === "chat") return convTitle(s.conversations[params.conversationId], s.me?.id);
    return appDef(appId)?.label ?? appId;
  });
}

const HANDLES: { dir: string; cls: string }[] = [
  { dir: "n", cls: "left-3 right-3 top-0 h-1.5 cursor-ns-resize" },
  { dir: "s", cls: "left-3 right-3 bottom-0 h-1.5 cursor-ns-resize" },
  { dir: "e", cls: "right-0 top-3 bottom-3 w-1.5 cursor-ew-resize" },
  { dir: "w", cls: "left-0 top-3 bottom-3 w-1.5 cursor-ew-resize" },
  { dir: "ne", cls: "right-0 top-0 h-3 w-3 cursor-nesw-resize" },
  { dir: "nw", cls: "left-0 top-0 h-3 w-3 cursor-nwse-resize" },
  { dir: "se", cls: "right-0 bottom-0 h-3 w-3 cursor-nwse-resize" },
  { dir: "sw", cls: "left-0 bottom-0 h-3 w-3 cursor-nesw-resize" },
];

const Frame = memo(function Frame({ id, mobile, isTop }: { id: string; mobile: boolean; isTop: boolean }) {
  const win = wm.use((s) => s.windows[id]);
  const active = wm.use((s) => s.activeId === id);
  const area = wm.use((s) => s.area);
  const title = useTitle(win?.app ?? "", win?.params ?? {});
  const [snap, setSnap] = useState<null | "left" | "right" | "max">(null);
  const drag = useRef<{ px: number; py: number; x: number; y: number; left: number; top: number } | null>(null);
  const rsz = useRef<{ dir: string; px: number; py: number; x: number; y: number; w: number; h: number } | null>(null);
  if (!win) return null;
  const def = appDef(win.app);

  const onHeadDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (mobile || (e.target as HTMLElement).closest("button")) return;
    focusWindow(id);
    const rect = e.currentTarget.parentElement!.parentElement!.getBoundingClientRect();
    let { x, y } = win;
    if (win.maximized) {
      const w = win.prev?.w ?? 600;
      toggleMaximize(id);
      x = Math.max(0, Math.min(e.clientX - rect.left - w / 2, area.w - w));
      y = 0;
      setRect(id, { x, y });
    }
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = { px: e.clientX, py: e.clientY, x, y, left: rect.left, top: rect.top };
  };
  const onHeadMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (!d) return;
    const w = wm.get().windows[id];
    const nx = Math.max(-w.w + 120, Math.min(area.w - 120, d.x + e.clientX - d.px));
    const ny = Math.max(0, Math.min(area.h - 36, d.y + e.clientY - d.py));
    setRect(id, { x: nx, y: ny });
    const cx_ = e.clientX - d.left;
    const cy_ = e.clientY - d.top;
    setSnap(cy_ < 6 ? "max" : cx_ < 6 ? "left" : cx_ > area.w - 6 ? "right" : null);
  };
  const onHeadUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!drag.current) return;
    drag.current = null;
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {}
    if (snap) snapWindow(id, snap);
    setSnap(null);
  };

  const onResizeDown = (dir: string) => (e: React.PointerEvent<HTMLDivElement>) => {
    e.stopPropagation();
    focusWindow(id);
    e.currentTarget.setPointerCapture(e.pointerId);
    rsz.current = { dir, px: e.clientX, py: e.clientY, x: win.x, y: win.y, w: win.w, h: win.h };
  };
  const onResizeMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const r = rsz.current;
    if (!r) return;
    const dx = e.clientX - r.px;
    const dy = e.clientY - r.py;
    let { x, y, w, h } = r;
    if (r.dir.includes("e")) w = Math.max(clampMin.w, Math.min(r.w + dx, area.w - r.x));
    if (r.dir.includes("s")) h = Math.max(clampMin.h, Math.min(r.h + dy, area.h - r.y));
    if (r.dir.includes("w")) {
      w = Math.max(clampMin.w, r.w - dx);
      x = r.x + (r.w - w);
    }
    if (r.dir.includes("n")) {
      h = Math.max(clampMin.h, r.h - dy);
      y = Math.max(0, r.y + (r.h - h));
      h = r.h + (r.y - y);
    }
    setRect(id, { x, y, w, h });
  };
  const onResizeUp = (e: React.PointerEvent<HTMLDivElement>) => {
    rsz.current = null;
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {}
  };

  const style: CSSProperties = mobile
    ? { inset: 0, zIndex: 10, display: isTop && !win.minimized ? "flex" : "none", borderRadius: 0, border: "none" }
    : win.maximized
      ? { inset: 0, zIndex: win.z, display: win.minimized ? "none" : "flex", borderRadius: 0 }
      : { left: win.x, top: win.y, width: win.w, height: win.h, zIndex: win.z, display: win.minimized ? "none" : "flex" };

  return (
    <>
      {snap && !mobile && (
        <div className="pointer-events-none absolute z-[5] rounded-xl border-2 border-dashed border-accent bg-accent-soft transition-all" style={{ left: snap === "right" ? area.w / 2 : 0, top: 0, width: snap === "max" ? area.w : area.w / 2, height: area.h }} />
      )}
      <section className={cx("win anim-pop", active && "active")} style={style} onPointerDown={() => !active && focusWindow(id)} aria-label={title} role="region">
        <div className="win-head" onPointerDown={onHeadDown} onPointerMove={onHeadMove} onPointerUp={onHeadUp} onPointerCancel={onHeadUp} onDoubleClick={() => !mobile && toggleMaximize(id)}>
          {mobile && (
            <button className="btn btn-ghost btn-icon -ml-2" onClick={() => closeWindow(id)} aria-label="Voltar">
              <Icon name="left" size={18} />
            </button>
          )}
          <Icon name={def?.icon ?? "layout"} size={15} className={active ? "text-accent" : "text-muted"} />
          <span className="font-heading min-w-0 flex-1 truncate text-[0.8rem] font-semibold">{title}</span>
          {!mobile && (
            <div className="flex items-center gap-0.5">
              <button className="btn btn-ghost btn-icon !p-1.5" onClick={() => minimizeWindow(id)} aria-label="Minimizar" title="Minimizar">
                <Icon name="minus" size={14} />
              </button>
              <button className="btn btn-ghost btn-icon !p-1.5" onClick={() => toggleMaximize(id)} aria-label={win.maximized ? "Restaurar" : "Maximizar"} title={win.maximized ? "Restaurar" : "Maximizar"}>
                <Icon name={win.maximized ? "restore" : "max"} size={13} />
              </button>
              <button className="btn btn-ghost btn-icon !p-1.5 hover:!bg-red-500/20 hover:!text-red-400" onClick={() => closeWindow(id)} aria-label="Fechar" title="Fechar">
                <Icon name="x" size={14} />
              </button>
            </div>
          )}
        </div>
        <div className="relative min-h-0 flex-1 overflow-hidden">
          <AppContent app={win.app} params={win.params} winId={id} />
        </div>
        {!mobile && !win.maximized && HANDLES.map((h) => <div key={h.dir} className={cx("absolute z-10", h.cls)} onPointerDown={onResizeDown(h.dir)} onPointerMove={onResizeMove} onPointerUp={onResizeUp} onPointerCancel={onResizeUp} style={{ touchAction: "none" }} />)}
      </section>
    </>
  );
});

/* ------------------------------- call bar ------------------------------- */

function CallBar({ compact }: { compact?: boolean }) {
  const v = voiceStore.use((s) => s);
  const room = app.use((s) => (v.roomId ? s.rooms[v.roomId] : undefined));
  if (!v.roomId) return null;
  const speaking = Object.values(v.speaking).some(Boolean);
  const statusText = v.status === "connected" ? "Conectado" : v.status === "reconnecting" ? "Reconectando…" : v.status === "connecting" ? "Conectando…" : "Erro";
  return (
    <div className={cx("bd anim-pop flex items-center gap-2 rounded-full bg-surface2 py-1 pl-3 pr-1", compact && "w-full justify-between rounded-none border-x-0")}>
      <button className="flex min-w-0 items-center gap-2 text-left" onClick={() => openApp("room", { roomId: v.roomId! })} title="Abrir sala">
        <span className={cx("h-2 w-2 shrink-0 rounded-full", v.status === "connected" ? "bg-emerald-400" : "bg-amber-400", speaking && "speaking")} />
        <span className="min-w-0">
          <span className="block max-w-32 truncate text-xs font-semibold">{room?.name ?? "Voz"}</span>
          <span className="text-muted block text-[0.65rem] leading-none">{statusText}</span>
        </span>
      </button>
      <div className="flex items-center gap-0.5">
        <button className={cx("btn btn-icon !p-1.5", v.muted ? "btn-danger" : "btn-ghost")} onClick={() => toggleMute()} aria-label={v.muted ? "Ligar microfone" : "Silenciar microfone"} title="Microfone (Ctrl+Shift+M)">
          <Icon name={v.muted ? "micOff" : "mic"} size={15} />
        </button>
        <button className={cx("btn btn-icon !p-1.5", v.deafened ? "btn-danger" : "btn-ghost")} onClick={() => toggleDeafen()} aria-label="Ensurdecer" title="Ensurdecer (Ctrl+Shift+D)">
          <Icon name="headphones" size={15} />
        </button>
        <button className="btn btn-danger btn-icon !rounded-full !p-1.5" onClick={() => leaveVoice()} aria-label="Sair da voz" title="Sair da chamada">
          <Icon name="logout" size={15} />
        </button>
      </div>
    </div>
  );
}

/* ------------------------------- layouts -------------------------------- */

function LayoutsModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [names, setNames] = useState<string[]>([]);
  const [name, setName] = useState("");
  const refresh = useCallback(() => void listLayouts().then(setNames), []);
  useEffect(() => {
    if (open) refresh();
  }, [open, refresh]);
  return (
    <Modal open={open} onClose={onClose} title="Layouts de janelas" width={480}>
      <div className="label mb-2">Predefinidos</div>
      <div className="mb-5 grid grid-cols-2 gap-2">
        {PRESETS.map((p) => (
          <button key={p.id} className="bd r bg-surface2 p-3 text-left hover:border-accent" onClick={() => { applyLayout(p.wins); onClose(); }}>
            <div className="text-sm font-semibold">{p.label}</div>
            <div className="text-muted text-xs">{p.desc}</div>
          </button>
        ))}
      </div>
      <div className="label mb-2">Meus layouts</div>
      <div className="mb-3 space-y-1">
        {names.length === 0 && <div className="text-muted text-xs">Nenhum layout salvo ainda. Organize suas janelas e salve abaixo.</div>}
        {names.map((n) => (
          <div key={n} className="row">
            <Icon name="layout" size={15} className="text-accent" />
            <span className="flex-1 truncate text-sm">{n}</span>
            <button className="btn" onClick={async () => { await loadLayout(n); onClose(); }}>Restaurar</button>
            <button className="btn btn-ghost btn-icon" aria-label={`Excluir ${n}`} onClick={async () => { await deleteLayout(n); refresh(); }}>
              <Icon name="trash" size={14} />
            </button>
          </div>
        ))}
      </div>
      <form
        className="flex gap-2"
        onSubmit={async (e) => {
          e.preventDefault();
          const n = name.trim().slice(0, 40);
          if (!n) return;
          await saveLayout(n);
          setName("");
          refresh();
          toast({ kind: "success", title: `Layout “${n}” salvo.` });
        }}
      >
        <input className="input" placeholder="Nome do layout atual" value={name} onChange={(e) => setName(e.target.value)} maxLength={40} />
        <button className="btn btn-primary" type="submit">Salvar atual</button>
      </form>
    </Modal>
  );
}

/* --------------------------------- dock --------------------------------- */

function Dock({ vertical }: { vertical: boolean }) {
  const prefs = usePrefs();
  const windows = wm.use((s) => s.windows);
  const activeId = wm.use((s) => s.activeId);
  const chatUnread = app.use(unreadTotal);
  const pending = app.use((s) => s.friends.incoming.length);
  const inVoice = voiceStore.use((s) => !!s.roomId);
  const pinned = APPS.filter((a) => prefs.dockPinned.includes(a.id) && a.dock);
  const extras = Object.values(windows).filter((w) => !pinned.some((p) => p.id === w.app));
  const size = prefs.dockSize;

  const click = (appId: string, id: string, params?: Record<string, string>) => {
    const w = wm.get().windows[id];
    if (w && !w.minimized && wm.get().activeId === id) minimizeWindow(id);
    else openWindow(appId, params ?? w?.params ?? {});
  };
  const Btn = ({ id, appId, label, icon, badge, dot, params }: { id: string; appId: string; label: string; icon: string; badge?: number; dot?: boolean; params?: Record<string, string> }) => {
    const w = windows[id];
    const isActive = activeId === id && !!w && !w.minimized;
    return (
      <button
        onClick={() => click(appId, id, params)}
        title={label}
        aria-label={label}
        className={cx("relative flex shrink-0 flex-col items-center justify-center gap-0.5 rounded-[var(--radius)] transition-all hover:-translate-y-0.5 hover:bg-surface2", isActive ? "bg-accent-soft text-accent" : "text-fg/85")}
        style={{ width: size + (prefs.dockLabels ? 16 : 0), height: size }}
      >
        <Icon name={icon} size={Math.round(size * 0.46)} />
        {prefs.dockLabels && <span className="max-w-full truncate text-[0.6rem] leading-none">{label}</span>}
        {!!badge && <span className="badge absolute -right-0.5 -top-0.5">{badge > 99 ? "99+" : badge}</span>}
        {dot && <span className="absolute right-1.5 top-1.5 h-2 w-2 rounded-full bg-emerald-400" />}
        {w && <span className={cx("absolute rounded-full", vertical ? "-left-1 top-1/2 h-1 w-1 -translate-y-1/2" : "-bottom-0.5 left-1/2 h-1 w-1 -translate-x-1/2", w.minimized ? "bg-muted" : "bg-accent")} />}
      </button>
    );
  };
  return (
    <nav aria-label="Dock" className={cx("glass z-20 flex shrink-0 items-center gap-1 p-1.5", vertical ? "h-full flex-col overflow-y-auto border-y-0 border-l-0" : "w-full justify-center overflow-x-auto border-x-0 border-b-0")}>
      {pinned.map((a) => (
        <Btn key={a.id} id={a.id} appId={a.id} label={a.label} icon={a.icon} badge={a.id === "chats" ? chatUnread : a.id === "friends" ? pending : undefined} dot={a.id === "rooms" && inVoice} />
      ))}
      {extras.length > 0 && <div className={cx("bg-line shrink-0", vertical ? "my-1 h-px w-6" : "mx-1 h-6 w-px")} />}
      {extras.map((w) => (
        <Btn key={w.id} id={w.id} appId={w.app} label={w.app === "room" ? (app.get().rooms[w.params.roomId]?.name ?? "Sala") : w.app === "chat" ? convTitle(app.get().conversations[w.params.conversationId], app.get().me?.id) : (appDef(w.app)?.label ?? w.app)} icon={appDef(w.app)?.icon ?? "layout"} params={w.params} />
      ))}
    </nav>
  );
}

/* ------------------------------- top bar -------------------------------- */

function TopBar({ mobile, onSearch, onNotif, onLayouts, onShortcuts }: { mobile: boolean; onSearch: () => void; onNotif: () => void; onLayouts: () => void; onShortcuts: () => void }) {
  const me = app.use((s) => s.me);
  const connected = app.use((s) => s.connected);
  const unread = app.use(unreadNotifs);
  const prefs = usePrefs();
  const inVoice = voiceStore.use((s) => !!s.roomId);
  const presence = usePresence(me ?? { id: "", presence: "offline" });
  const setAvail = async (a: string) => {
    try {
      await api("/me", { method: "PATCH", body: { availability: a } });
      await refreshMe();
    } catch (e) {
      fail(e);
    }
  };
  if (!me) return null;
  return (
    <header className="glass z-30 flex h-12 shrink-0 items-center gap-2 border-x-0 border-t-0 px-2">
      <Dropdown
        align="left"
        title="Menu principal"
        trigger={<Logo size={28} />}
        items={[
          { label: "Layouts de janelas…", icon: "layout", onClick: onLayouts },
          { label: "Reabrir janela fechada", icon: "refresh", onClick: () => reopenClosed() || toast({ kind: "info", title: "Nenhuma janela fechada recentemente." }) },
          { label: "Busca global", icon: "search", onClick: onSearch },
          { label: "Atalhos de teclado", icon: "keyboard", onClick: onShortcuts },
          ...APPS.filter((a) => a.dock).map((a) => ({ label: a.label, icon: a.icon, onClick: () => openApp(a.id) })),
        ]}
      />
      <span className="font-heading hidden text-sm font-bold tracking-[0.18em] text-accent sm:block">SUNNER</span>
      <button className="btn ml-2 hidden max-w-xs flex-1 justify-start !text-muted sm:flex" onClick={onSearch} aria-label="Busca global">
        <Icon name="search" size={15} /> <span className="flex-1 text-left">Buscar…</span>
        <kbd className="chip">{shortcutOf("search", prefs)}</kbd>
      </button>
      <div className="flex-1" />
      {!mobile && inVoice && <CallBar />}
      <div className="flex items-center gap-1">
        {!connected && (
          <span className="chip !border-amber-500/40 !text-amber-400" title="Reconectando ao servidor…">
            <Spinner size={10} /> offline
          </span>
        )}
        {mobile && (
          <button className="btn btn-ghost btn-icon" onClick={onSearch} aria-label="Buscar">
            <Icon name="search" />
          </button>
        )}
        <button className={cx("btn btn-ghost btn-icon relative", prefs.dnd && "!text-red-400")} onClick={onNotif} aria-label="Notificações" title="Notificações (Alt+N)">
          <Icon name={prefs.dnd ? "bellOff" : "bell"} />
          {unread > 0 && <span className="badge absolute -right-0.5 -top-0.5">{unread > 99 ? "99+" : unread}</span>}
        </button>
        <Dropdown
          title="Disponibilidade e conta"
          trigger={
            <span className="relative flex items-center">
              <Avatar user={me} size={28} />
              <PresenceDot presence={presence} size={10} className="absolute -bottom-0.5 -right-0.5" />
            </span>
          }
          items={[
            { label: "Meu perfil", icon: "user", onClick: () => openApp("profile", { userId: me.id }) },
            ...(["online", "idle", "dnd", "invisible"] as const).map((a) => ({ label: `${me.availability === a ? "✓ " : ""}${AVAILABILITY_LABEL[a]}`, icon: a === "invisible" ? "eye" : a === "dnd" ? "bellOff" : a === "idle" ? "moon" : "zap", onClick: () => setAvail(a) })),
            { label: "Configurações", icon: "settings", onClick: () => openApp("settings") },
          ]}
        />
      </div>
    </header>
  );
}

/* -------------------------------- toasts -------------------------------- */

function Toasts({ bottom }: { bottom: number }) {
  const list = app.use((s) => s.toasts);
  return (
    <div className="pointer-events-none fixed right-3 z-[9800] flex w-[min(360px,calc(100vw-1.5rem))] flex-col gap-2" style={{ bottom }} aria-live="polite">
      {list.map((t) => (
        <div key={t.id} className={cx("anim-up glass r shadow-theme pointer-events-auto flex items-start gap-3 p-3", t.kind === "error" && "!border-red-500/50", t.kind === "success" && "!border-emerald-500/50")} style={{ background: "var(--surface)" }} role="status">
          <Icon name={t.kind === "error" ? "ban" : t.kind === "success" ? "check" : "bell"} className={t.kind === "error" ? "text-red-400" : t.kind === "success" ? "text-emerald-400" : "text-accent"} />
          <div className="min-w-0 flex-1">
            <div className="text-sm font-medium leading-snug">{t.title}</div>
            {t.body && <div className="text-muted line-clamp-3 text-xs">{t.body}</div>}
            {t.action && (
              <button className="btn btn-primary mt-2 !py-1 text-xs" onClick={() => { t.action!.run(); dismissToast(t.id); }}>
                {t.action.label}
              </button>
            )}
          </div>
          <button className="text-muted hover:text-fg" onClick={() => dismissToast(t.id)} aria-label="Dispensar">
            <Icon name="x" size={14} />
          </button>
        </div>
      ))}
    </div>
  );
}

/* -------------------------------- desktop ------------------------------- */

export default function Desktop() {
  const prefs = usePrefs();
  const windows = wm.use((s) => s.windows);
  const activeId = wm.use((s) => s.activeId);
  const area = wm.use((s) => s.area);
  const mobile = area.w < 820 && typeof window !== "undefined" && window.innerWidth < 820;
  const [palette, setPalette] = useState(false);
  const [notif, setNotif] = useState(false);
  const [layouts, setLayouts] = useState(false);
  const [help, setHelp] = useState(false);
  const [more, setMore] = useState(false);
  const wsRef = useRef<HTMLDivElement>(null);
  const [isMobile, setIsMobile] = useState(false);
  const inited = useRef(false);

  useEffect(() => {
    hydratePrefs();
    wireVoice();
    const unsub = watchWm();
    const off = bus.on<{ app: string; params?: Record<string, string> }>("wm:open", (d) => openWindow(d.app, d.params ?? {}));
    return () => {
      unsub();
      off();
    };
  }, []);

  useEffect(() => {
    const el = wsRef.current;
    if (!el) return;
    const apply = () => {
      const r = el.getBoundingClientRect();
      const m = window.innerWidth < 820;
      setIsMobile(m);
      setArea(Math.round(r.width), Math.round(r.height));
      if (!inited.current && r.width > 0) {
        inited.current = true;
        initWm("social");
        if (m) openWindow(prefsStore.get().mobileTab || "chats");
      }
    };
    apply();
    const ro = new ResizeObserver(apply);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // keyboard shortcuts
  useEffect(() => {
    const typing = (t: EventTarget | null) => {
      const el = t as HTMLElement | null;
      return !!el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.tagName === "SELECT" || el.isContentEditable);
    };
    const down = (e: KeyboardEvent) => {
      const p = prefsStore.get();
      if (p.voiceMode === "ptt" && voiceStore.get().roomId && !typing(e.target) && e.code === shortcutOf("ptt", p) && !e.repeat) setPtt(true);
      const combo = comboFromEvent(e);
      if (!combo) return;
      const is = (id: string) => combo.toLowerCase() === shortcutOf(id, p).toLowerCase();
      const run = (fn: () => void) => {
        e.preventDefault();
        fn();
      };
      if (is("search")) run(() => setPalette((x) => !x));
      else if (is("settings")) run(() => openApp("settings"));
      else if (is("notifications")) run(() => setNotif((x) => !x));
      else if (is("shortcutsHelp")) run(() => setHelp(true));
      else if (is("toggleMic")) run(() => void toggleMute());
      else if (is("toggleDeafen")) run(() => void toggleDeafen());
      else if (is("closeWindow") && wm.get().activeId) run(() => closeWindow(wm.get().activeId!));
      else if (is("minimizeWindow") && wm.get().activeId) run(() => minimizeWindow(wm.get().activeId!));
      else if (is("maximizeWindow") && wm.get().activeId) run(() => toggleMaximize(wm.get().activeId!));
      else if (is("nextWindow")) run(cycleWindow);
      else if (is("dnd")) run(() => setPrefs({ dnd: !prefsStore.get().dnd }));
      else if (e.altKey && !e.ctrlKey && /^[1-9]$/.test(e.key)) {
        const a = APPS.filter((x) => prefsStore.get().dockPinned.includes(x.id) && x.dock)[Number(e.key) - 1];
        if (a) run(() => openApp(a.id));
      } else if (e.altKey && e.shiftKey && e.key.toLowerCase() === "t") run(() => void reopenClosed());
    };
    const up = (e: KeyboardEvent) => {
      if (e.code === shortcutOf("ptt", prefsStore.get())) setPtt(false);
    };
    window.addEventListener("keydown", down);
    window.addEventListener("keyup", up);
    return () => {
      window.removeEventListener("keydown", down);
      window.removeEventListener("keyup", up);
    };
  }, []);

  // invite links (?invite=CODE)
  useEffect(() => {
    const code = new URLSearchParams(window.location.search).get("invite");
    if (!code) return;
    window.history.replaceState({}, "", "/");
    void api(`/rooms/by-code/${encodeURIComponent(code)}`)
      .then((d) =>
        toast(
          { kind: "info", title: `Convite para “${d.room.name}”`, body: d.room.role ? "Você já está nesta sala." : `${d.room.memberCount} participante(s)`, action: { label: d.room.role ? "Abrir" : "Entrar", run: () => (d.room.role ? openApp("room", { roomId: d.room.id }) : void joinRoom({ code })) } },
          30000,
        ),
      )
      .catch((e) => fail(e));
  }, []);

  const ids = Object.keys(windows);
  const topId = useMemo(() => {
    const vis = Object.values(windows).filter((w) => !w.minimized);
    if (activeId && windows[activeId] && !windows[activeId].minimized) return activeId;
    return vis.sort((a, b) => b.z - a.z)[0]?.id ?? null;
  }, [windows, activeId]);

  const extra = useMemo(
    () => [
      { key: "cmd-layouts", group: "Comandos", label: "Layouts de janelas", icon: "layout", run: () => setLayouts(true) },
      { key: "cmd-dnd", group: "Comandos", label: "Alternar não perturbe", icon: "bellOff", run: () => setPrefs({ dnd: !prefsStore.get().dnd }) },
      { key: "cmd-new-room", group: "Comandos", label: "Criar sala", icon: "plus", run: () => openApp("rooms", { tab: "create" }) },
      { key: "cmd-add-friend", group: "Comandos", label: "Adicionar amigo", icon: "userPlus", run: () => openApp("friends", { tab: "add" }) },
      { key: "cmd-shortcuts", group: "Comandos", label: "Atalhos de teclado", icon: "keyboard", run: () => setHelp(true) },
      { key: "cmd-reopen", group: "Comandos", label: "Reabrir janela fechada", icon: "refresh", run: () => void reopenClosed() },
    ],
    [],
  );

  const vertical = prefs.dockPosition === "left" && !isMobile;
  const mobileTabs = [
    { id: "chats", icon: "chat", label: "Conversas" },
    { id: "rooms", icon: "rooms", label: "Salas" },
    { id: "friends", icon: "users", label: "Amigos" },
    { id: "home", icon: "home", label: "Início" },
  ];
  const chatUnread = app.use(unreadTotal);
  const mTop = topId ? windows[topId]?.app : null;

  return (
    <div className="flex h-dvh w-screen flex-col overflow-hidden">
      <TopBar mobile={isMobile} onSearch={() => setPalette(true)} onNotif={() => setNotif((x) => !x)} onLayouts={() => setLayouts(true)} onShortcuts={() => setHelp(true)} />
      <div className={cx("flex min-h-0 flex-1", vertical ? "flex-row" : "flex-col")}>
        {vertical && <Dock vertical />}
        <main ref={wsRef} className="workspace min-h-0 min-w-0 flex-1">
          {ids.length === 0 && (
            <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 text-center">
              <Logo size={72} />
              <div className="font-heading text-lg font-semibold">Seu espaço está vazio</div>
              <p className="text-muted max-w-sm text-sm">Abra um app pelo dock, use {shortcutOf("search", prefs)} para buscar ou escolha um layout.</p>
              <div className="flex gap-2">
                <button className="btn btn-primary" onClick={() => setLayouts(true)}>
                  Escolher layout
                </button>
                <button className="btn" onClick={() => openApp("chats")}>
                  Abrir conversas
                </button>
              </div>
            </div>
          )}
          {ids.map((id) => (
            <Frame key={id} id={id} mobile={isMobile} isTop={id === topId} />
          ))}
        </main>
      </div>
      {isMobile ? (
        <>
          {voiceStore.get().roomId && <CallBar compact />}
          <nav className="glass z-20 flex shrink-0 items-stretch border-x-0 border-b-0 pb-[env(safe-area-inset-bottom)]" aria-label="Navegação">
            {mobileTabs.map((t) => (
              <button
                key={t.id}
                onClick={() => {
                  setPrefs({ mobileTab: t.id });
                  openWindow(t.id);
                }}
                className={cx("relative flex flex-1 flex-col items-center gap-0.5 py-2 text-[0.65rem]", mTop === t.id ? "text-accent" : "text-muted")}
              >
                <Icon name={t.icon} size={20} />
                {t.label}
                {t.id === "chats" && chatUnread > 0 && <span className="badge absolute right-[28%] top-1">{chatUnread}</span>}
              </button>
            ))}
            <button onClick={() => setMore(true)} className="text-muted relative flex flex-1 flex-col items-center gap-0.5 py-2 text-[0.65rem]">
              <Icon name="menu" size={20} />
              Mais
            </button>
          </nav>
          <Modal open={more} onClose={() => setMore(false)} title="Todos os apps">
            <div className="grid grid-cols-3 gap-2">
              {APPS.filter((a) => a.dock).map((a) => (
                <button key={a.id} className="bd r flex flex-col items-center gap-1 bg-surface2 p-3 text-xs" onClick={() => { setMore(false); openWindow(a.id); }}>
                  <Icon name={a.icon} size={22} className="text-accent" />
                  {a.label}
                </button>
              ))}
            </div>
          </Modal>
        </>
      ) : (
        !vertical && <Dock vertical={false} />
      )}
      {notif && <NotificationCenter onClose={() => setNotif(false)} />}
      {palette && <CommandPalette onClose={() => setPalette(false)} extra={extra} />}
      <LayoutsModal open={layouts} onClose={() => setLayouts(false)} />
      <ShortcutsHelp open={help} onClose={() => setHelp(false)} />
      <Toasts bottom={isMobile ? 76 : vertical ? 16 : 80} />
    </div>
  );
}
