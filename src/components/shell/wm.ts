import { createStore } from "@/lib/store";
import { idbDel, idbGet, idbKeys, idbSet } from "@/lib/prefs";

export interface AppDef {
  id: string;
  label: string;
  icon: string;
  singleton: boolean;
  w: number;
  h: number;
  desc: string;
  dock: boolean;
}

export const APPS: AppDef[] = [
  { id: "home", label: "Início", icon: "home", singleton: true, w: 460, h: 560, desc: "Resumo do que está acontecendo", dock: true },
  { id: "chats", label: "Conversas", icon: "chat", singleton: true, w: 860, h: 580, desc: "Mensagens privadas e grupos", dock: true },
  { id: "friends", label: "Amigos", icon: "users", singleton: true, w: 420, h: 560, desc: "Amigos, solicitações e bloqueios", dock: true },
  { id: "rooms", label: "Salas", icon: "rooms", singleton: true, w: 520, h: 560, desc: "Criar, descobrir e entrar em salas", dock: true },
  { id: "activities", label: "Atividades", icon: "game", singleton: true, w: 560, h: 600, desc: "Quiz, enquetes, sorteios, dados e mais", dock: true },
  { id: "sounds", label: "Soundboard", icon: "speaker", singleton: true, w: 440, h: 520, desc: "Sons para tocar nas conversas", dock: true },
  { id: "events", label: "Eventos", icon: "calendar", singleton: true, w: 560, h: 580, desc: "Calendário e contagens regressivas", dock: true },
  { id: "playlist", label: "Playlist", icon: "music", singleton: true, w: 520, h: 560, desc: "Fila de mídia compartilhada", dock: true },
  { id: "themes", label: "Theme Studio", icon: "palette", singleton: true, w: 600, h: 620, desc: "Editor visual de temas", dock: true },
  { id: "settings", label: "Configurações", icon: "settings", singleton: true, w: 780, h: 600, desc: "Preferências do SUNNER", dock: true },
  { id: "profile", label: "Perfil", icon: "user", singleton: false, w: 420, h: 600, desc: "Perfil de um usuário", dock: false },
  { id: "room", label: "Sala", icon: "rooms", singleton: false, w: 720, h: 600, desc: "Uma sala", dock: false },
  { id: "chat", label: "Conversa", icon: "chat", singleton: false, w: 440, h: 560, desc: "Conversa em janela própria", dock: false },
];
export const appDef = (id: string) => APPS.find((a) => a.id === id);

export interface Win {
  id: string;
  app: string;
  params: Record<string, string>;
  x: number;
  y: number;
  w: number;
  h: number;
  minimized: boolean;
  maximized: boolean;
  z: number;
  prev?: { x: number; y: number; w: number; h: number };
}

interface WmState {
  windows: Record<string, Win>;
  activeId: string | null;
  zTop: number;
  area: { w: number; h: number };
  closed: { app: string; params: Record<string, string> }[];
}

export const wm = createStore<WmState>({ windows: {}, activeId: null, zTop: 10, area: { w: 1200, h: 700 }, closed: [] });

const keyOf = (app: string, params: Record<string, string>) => {
  const d = appDef(app);
  if (!d || d.singleton) return app;
  return `${app}:${params.roomId ?? params.conversationId ?? params.userId ?? Object.values(params)[0] ?? ""}`;
};

const MIN_W = 320;
const MIN_H = 240;

export function openWindow(app: string, params: Record<string, string> = {}) {
  const d = appDef(app);
  if (!d) return;
  const id = keyOf(app, params);
  const s = wm.get();
  const ex = s.windows[id];
  const z = s.zTop + 1;
  if (ex) {
    wm.set({ windows: { ...s.windows, [id]: { ...ex, params: { ...ex.params, ...params }, minimized: false, z } }, activeId: id, zTop: z });
    return;
  }
  const n = Object.keys(s.windows).length;
  const w = Math.min(d.w, s.area.w - 24);
  const h = Math.min(d.h, s.area.h - 24);
  const x = Math.max(8, Math.min(s.area.w - w - 8, 40 + (n % 8) * 30 + (n > 7 ? 15 : 0)));
  const y = Math.max(8, Math.min(s.area.h - h - 8, 30 + (n % 8) * 26));
  wm.set({ windows: { ...s.windows, [id]: { id, app, params, x, y, w, h, minimized: false, maximized: false, z } }, activeId: id, zTop: z });
}

export function closeWindow(id: string) {
  const s = wm.get();
  const win = s.windows[id];
  if (!win) return;
  const { [id]: _, ...rest } = s.windows;
  void _;
  const next = Object.values(rest).filter((w) => !w.minimized).sort((a, b) => b.z - a.z)[0];
  wm.set({ windows: rest, activeId: s.activeId === id ? (next?.id ?? null) : s.activeId, closed: [{ app: win.app, params: win.params }, ...s.closed].slice(0, 12) });
}

export function reopenClosed() {
  const s = wm.get();
  const c = s.closed[0];
  if (!c) return false;
  wm.set({ closed: s.closed.slice(1) });
  openWindow(c.app, c.params);
  return true;
}

export function focusWindow(id: string) {
  const s = wm.get();
  const w = s.windows[id];
  if (!w || (s.activeId === id && !w.minimized)) return;
  const z = s.zTop + 1;
  wm.set({ windows: { ...s.windows, [id]: { ...w, z, minimized: false } }, activeId: id, zTop: z });
}

export function minimizeWindow(id: string) {
  const s = wm.get();
  const w = s.windows[id];
  if (!w) return;
  const next = Object.values(s.windows).filter((x) => x.id !== id && !x.minimized).sort((a, b) => b.z - a.z)[0];
  wm.set({ windows: { ...s.windows, [id]: { ...w, minimized: true } }, activeId: s.activeId === id ? (next?.id ?? null) : s.activeId });
}

export function toggleMaximize(id: string) {
  const s = wm.get();
  const w = s.windows[id];
  if (!w) return;
  if (w.maximized) {
    const p = w.prev ?? { x: 40, y: 40, w: w.w, h: w.h };
    wm.set({ windows: { ...s.windows, [id]: { ...w, ...p, maximized: false, prev: undefined } } });
  } else wm.set({ windows: { ...s.windows, [id]: { ...w, maximized: true, prev: { x: w.x, y: w.y, w: w.w, h: w.h } } } });
}

export function setRect(id: string, r: Partial<Pick<Win, "x" | "y" | "w" | "h">>) {
  const s = wm.get();
  const w = s.windows[id];
  if (!w) return;
  wm.set({ windows: { ...s.windows, [id]: { ...w, ...r } } });
}

export function snapWindow(id: string, mode: "left" | "right" | "max") {
  const s = wm.get();
  const w = s.windows[id];
  if (!w) return;
  if (mode === "max") return toggleMaximize(id);
  const half = Math.floor(s.area.w / 2);
  wm.set({
    windows: { ...s.windows, [id]: { ...w, maximized: false, prev: undefined, x: mode === "left" ? 0 : half, y: 0, w: half, h: s.area.h } },
  });
}

export function setArea(w: number, h: number) {
  const s = wm.get();
  if (s.area.w === w && s.area.h === h) return;
  const windows: Record<string, Win> = {};
  for (const [id, win] of Object.entries(s.windows)) {
    const ww = Math.min(win.w, Math.max(MIN_W, w));
    const hh = Math.min(win.h, Math.max(MIN_H, h));
    windows[id] = { ...win, w: ww, h: hh, x: Math.max(0, Math.min(win.x, w - Math.min(ww, 120))), y: Math.max(0, Math.min(win.y, h - 40)) };
  }
  wm.set({ area: { w, h }, windows });
}

export const clampMin = { w: MIN_W, h: MIN_H };

export function cycleWindow() {
  const s = wm.get();
  const list = Object.values(s.windows).sort((a, b) => a.z - b.z);
  if (list.length < 2) return;
  focusWindow(list[0].id);
}

/* ------------------------------- layouts -------------------------------- */

interface LayoutWin {
  app: string;
  params: Record<string, string>;
  fx: number;
  fy: number;
  fw: number;
  fh: number;
  minimized?: boolean;
  maximized?: boolean;
}

export const PRESETS: { id: string; label: string; desc: string; wins: LayoutWin[] }[] = [
  {
    id: "social",
    label: "Social",
    desc: "Início, conversas e amigos lado a lado",
    wins: [
      { app: "home", params: {}, fx: 0.01, fy: 0.02, fw: 0.3, fh: 0.96 },
      { app: "chats", params: {}, fx: 0.32, fy: 0.02, fw: 0.45, fh: 0.96 },
      { app: "friends", params: {}, fx: 0.78, fy: 0.02, fw: 0.21, fh: 0.96 },
    ],
  },
  { app: "", id: "focus", label: "Foco", desc: "Somente conversas, em destaque", wins: [{ app: "chats", params: {}, fx: 0.1, fy: 0.03, fw: 0.8, fh: 0.94 }] },
  {
    id: "party",
    label: "Festa",
    desc: "Salas, soundboard e atividades",
    wins: [
      { app: "rooms", params: {}, fx: 0.01, fy: 0.02, fw: 0.36, fh: 0.96 },
      { app: "activities", params: {}, fx: 0.38, fy: 0.02, fw: 0.34, fh: 0.96 },
      { app: "sounds", params: {}, fx: 0.73, fy: 0.02, fw: 0.26, fh: 0.96 },
    ],
  },
  { app: "", id: "clean", label: "Limpo", desc: "Nenhuma janela aberta", wins: [] },
].map((p) => ({ id: p.id, label: p.label, desc: p.desc, wins: p.wins }));

export function applyLayout(wins: LayoutWin[]) {
  const s = wm.get();
  const { w: W, h: H } = s.area;
  let z = s.zTop;
  const windows: Record<string, Win> = {};
  for (const l of wins) {
    if (!appDef(l.app)) continue;
    const id = keyOf(l.app, l.params);
    z += 1;
    const w = Math.max(MIN_W, Math.round(l.fw * W));
    const h = Math.max(MIN_H, Math.round(l.fh * H));
    windows[id] = { id, app: l.app, params: l.params, x: Math.round(l.fx * W), y: Math.round(l.fy * H), w, h, minimized: !!l.minimized, maximized: !!l.maximized, z };
  }
  const top = Object.values(windows).filter((w) => !w.minimized).sort((a, b) => b.z - a.z)[0];
  wm.set({ windows, zTop: z, activeId: top?.id ?? null });
}

export function snapshotLayout(): LayoutWin[] {
  const s = wm.get();
  const { w: W, h: H } = s.area;
  return Object.values(s.windows)
    .sort((a, b) => a.z - b.z)
    .map((w) => {
      const r = w.maximized && w.prev ? w.prev : w;
      return { app: w.app, params: w.params, fx: r.x / W, fy: r.y / H, fw: r.w / W, fh: r.h / H, minimized: w.minimized, maximized: w.maximized };
    });
}

export const saveLayout = (name: string) => idbSet("layouts", name, snapshotLayout());
export const deleteLayout = (name: string) => idbDel("layouts", name);
export const listLayouts = async () => ((await idbKeys("layouts")) as string[]).sort();
export async function loadLayout(name: string) {
  const l = await idbGet<LayoutWin[]>("layouts", name);
  if (l) applyLayout(l);
}

/* ------------------------------ persistence ----------------------------- */

let started = false;
export function initWm(defaultPreset: string) {
  if (started) return;
  started = true;
  try {
    const raw = JSON.parse(localStorage.getItem("sunner.wm") ?? "null");
    if (raw && raw.layout && Array.isArray(raw.layout) && raw.layout.length) {
      applyLayout(raw.layout);
      return;
    }
    if (raw && Array.isArray(raw.layout)) return; // user deliberately closed everything
  } catch {}
  const p = PRESETS.find((x) => x.id === defaultPreset);
  if (p) applyLayout(p.wins);
}

let timer: ReturnType<typeof setTimeout> | undefined;
export function watchWm() {
  return wm.subscribe(() => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      try {
        localStorage.setItem("sunner.wm", JSON.stringify({ layout: snapshotLayout() }));
      } catch {}
    }, 400);
  });
}
