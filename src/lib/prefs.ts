import { createStore } from "./store";

/* ------------------------------------------------------------------ */
/* Local preferences (localStorage)                                     */
/* ------------------------------------------------------------------ */

export interface Prefs {
  dockPosition: "bottom" | "left";
  dockPinned: string[];
  dockSize: number;
  dockLabels: boolean;
  enterToSend: boolean;
  linkPreviews: boolean;
  autoplayGifs: boolean;
  compactMessages: boolean;
  hour24: boolean;
  showTyping: boolean;
  hideBlocked: boolean;
  pageSize: number;
  maxRendered: number;
  confirmLeave: boolean;
  autoOpenRoom: boolean;
  inputDeviceId: string;
  outputDeviceId: string;
  outputVolume: number;
  voiceMode: "open" | "vad" | "ptt";
  sensitivity: number;
  echoCancellation: boolean;
  noiseSuppression: boolean;
  autoGainControl: boolean;
  userVolumes: Record<string, number>;
  joinMuted: boolean;
  soundboardIncoming: boolean;
  soundboardVolume: number;
  screenResolution: "720" | "1080" | "source";
  screenFps: 15 | 30 | 60;
  screenAudio: boolean;
  screenCursor: "always" | "motion" | "never";
  notifSound: boolean;
  notifToast: boolean;
  notifDesktop: boolean;
  notifVolume: number;
  notifSoundId: string;
  dnd: boolean;
  reduceMotion: boolean;
  highContrast: boolean;
  focusRing: boolean;
  largeTargets: boolean;
  blurEffects: boolean;
  lowPower: boolean;
  shortcuts: Record<string, string>;
  localBackup: boolean;
  mobileTab: string;
}

export const DEFAULT_PREFS: Prefs = {
  dockPosition: "bottom",
  dockPinned: ["home", "chats", "friends", "rooms", "activities", "sounds", "events", "playlist", "themes", "settings"],
  dockSize: 44,
  dockLabels: false,
  enterToSend: true,
  linkPreviews: true,
  autoplayGifs: true,
  compactMessages: false,
  hour24: true,
  showTyping: true,
  hideBlocked: true,
  pageSize: 50,
  maxRendered: 150,
  confirmLeave: true,
  autoOpenRoom: true,
  inputDeviceId: "default",
  outputDeviceId: "default",
  outputVolume: 100,
  voiceMode: "open",
  sensitivity: 35,
  echoCancellation: true,
  noiseSuppression: true,
  autoGainControl: true,
  userVolumes: {},
  joinMuted: false,
  soundboardIncoming: true,
  soundboardVolume: 70,
  screenResolution: "1080",
  screenFps: 30,
  screenAudio: true,
  screenCursor: "motion",
  notifSound: true,
  notifToast: true,
  notifDesktop: false,
  notifVolume: 60,
  notifSoundId: "notif-soft",
  dnd: false,
  reduceMotion: false,
  highContrast: false,
  focusRing: true,
  largeTargets: false,
  blurEffects: true,
  lowPower: false,
  shortcuts: {},
  localBackup: true,
  mobileTab: "chats",
};

function loadJson<T>(key: string, fallback: T): T {
  if (typeof localStorage === "undefined") return fallback;
  try {
    const raw = localStorage.getItem(key);
    return raw ? { ...fallback, ...JSON.parse(raw) } : fallback;
  } catch {
    return fallback;
  }
}

export const prefsStore = createStore<Prefs>(DEFAULT_PREFS);
let hydrated = false;
export function hydratePrefs() {
  if (hydrated) return;
  hydrated = true;
  prefsStore.set(loadJson("sunner.prefs", DEFAULT_PREFS));
}
export function setPrefs(patch: Partial<Prefs>) {
  prefsStore.set(patch);
  try {
    localStorage.setItem("sunner.prefs", JSON.stringify(prefsStore.get()));
  } catch {}
}
export const usePrefs = () => prefsStore.use((s) => s);
export function resetPrefs() {
  setPrefs({ ...DEFAULT_PREFS });
}

/* ------------------------------------------------------------------ */
/* Shortcuts                                                            */
/* ------------------------------------------------------------------ */

export const SHORTCUT_DEFS: { id: string; label: string; def: string }[] = [
  { id: "search", label: "Busca global", def: "Ctrl+K" },
  { id: "settings", label: "Abrir configurações", def: "Ctrl+," },
  { id: "notifications", label: "Central de notificações", def: "Alt+N" },
  { id: "shortcutsHelp", label: "Ver atalhos", def: "Ctrl+/" },
  { id: "toggleMic", label: "Ligar/desligar microfone", def: "Ctrl+Shift+M" },
  { id: "toggleDeafen", label: "Ensurdecer/ouvir", def: "Ctrl+Shift+D" },
  { id: "closeWindow", label: "Fechar janela ativa", def: "Alt+W" },
  { id: "minimizeWindow", label: "Minimizar janela ativa", def: "Alt+M" },
  { id: "maximizeWindow", label: "Maximizar/restaurar janela", def: "Alt+F" },
  { id: "nextWindow", label: "Próxima janela", def: "Alt+J" },
  { id: "dnd", label: "Alternar não perturbe", def: "Alt+D" },
  { id: "ptt", label: "Push-to-talk (segurar)", def: "KeyV" },
];

export function comboFromEvent(e: KeyboardEvent): string {
  const parts: string[] = [];
  if (e.ctrlKey || e.metaKey) parts.push("Ctrl");
  if (e.altKey) parts.push("Alt");
  if (e.shiftKey) parts.push("Shift");
  let k = e.key;
  if (["Control", "Alt", "Shift", "Meta"].includes(k)) return "";
  if (k.length === 1) k = k.toUpperCase();
  parts.push(k);
  return parts.join("+");
}

export function shortcutOf(id: string, prefs: Prefs): string {
  return prefs.shortcuts[id] ?? SHORTCUT_DEFS.find((s) => s.id === id)?.def ?? "";
}

/* ------------------------------------------------------------------ */
/* IndexedDB (drafts, layouts, custom sounds)                           */
/* ------------------------------------------------------------------ */

let dbp: Promise<IDBDatabase> | null = null;
function idb(): Promise<IDBDatabase> {
  if (!dbp)
    dbp = new Promise((resolve, reject) => {
      const r = indexedDB.open("sunner", 1);
      r.onupgradeneeded = () => {
        for (const s of ["drafts", "layouts", "kv"]) if (!r.result.objectStoreNames.contains(s)) r.result.createObjectStore(s);
      };
      r.onsuccess = () => resolve(r.result);
      r.onerror = () => reject(r.error);
    });
  return dbp;
}
async function tx<T>(store: string, mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const d = await idb();
  return new Promise((resolve, reject) => {
    const req = fn(d.transaction(store, mode).objectStore(store));
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}
export const idbGet = <T>(store: string, key: string) => tx<T | undefined>(store, "readonly", (s) => s.get(key)).catch(() => undefined);
export const idbSet = (store: string, key: string, v: unknown) => tx(store, "readwrite", (s) => s.put(v, key)).catch(() => undefined);
export const idbDel = (store: string, key: string) => tx(store, "readwrite", (s) => s.delete(key)).catch(() => undefined);
export const idbKeys = (store: string) => tx<IDBValidKey[]>(store, "readonly", (s) => s.getAllKeys()).catch(() => [] as IDBValidKey[]);
export const idbClear = (store: string) => tx(store, "readwrite", (s) => s.clear()).catch(() => undefined);

/* ------------------------------------------------------------------ */
/* Themes                                                               */
/* ------------------------------------------------------------------ */

export interface Theme {
  id: string;
  name: string;
  base: "dark" | "light" | "amoled";
  accent: string;
  accent2: string;
  gradient: boolean;
  surfaceColor: string;
  textColor: string;
  radius: number;
  border: number;
  opacity: number;
  shadow: number;
  font: "inter" | "sora" | "system" | "serif" | "mono";
  fontScale: number;
  iconStroke: number;
  animations: "full" | "reduced" | "off";
  bgType: "solid" | "gradient" | "aurora" | "image";
  bgColor: string;
  bgColor2: string;
  bgImage: string;
  bgBlur: number;
  bgDim: number;
  density: "compact" | "comfortable" | "spacious";
  spacing: number;
}

const BASE: Omit<Theme, "id" | "name"> = {
  base: "dark",
  accent: "#f9a826",
  accent2: "#ff7a1a",
  gradient: false,
  surfaceColor: "",
  textColor: "",
  radius: 14,
  border: 1,
  opacity: 0.96,
  shadow: 55,
  font: "inter",
  fontScale: 1,
  iconStroke: 1.8,
  animations: "full",
  bgType: "aurora",
  bgColor: "#141414",
  bgColor2: "#3a2508",
  bgImage: "",
  bgBlur: 0,
  bgDim: 0.35,
  density: "comfortable",
  spacing: 1,
};

export const BUILTIN_THEMES: Theme[] = [
  { ...BASE, id: "builtin:dark", name: "SUNNER Escuro" },
  { ...BASE, id: "builtin:light", name: "SUNNER Claro", base: "light", bgType: "gradient", bgColor: "#f4efe3", bgColor2: "#ffe7b8", accent: "#d98300", accent2: "#f26a1b" },
  { ...BASE, id: "builtin:amoled", name: "SUNNER AMOLED", base: "amoled", bgType: "solid", bgColor: "#000000", radius: 12 },
  { ...BASE, id: "builtin:sunset", name: "Entardecer", gradient: true, accent: "#ff9d3c", accent2: "#ff4d6d", bgType: "gradient", bgColor: "#1a0f14", bgColor2: "#4a1d2a", radius: 18 },
  { ...BASE, id: "builtin:mint", name: "Menta Noturna", accent: "#3ddc97", accent2: "#2bb7ff", bgType: "gradient", bgColor: "#0d1614", bgColor2: "#10362e", radius: 10 },
];

const HEX = /^#[0-9a-fA-F]{6}$/;
const clamp = (n: unknown, min: number, max: number, def: number) => (typeof n === "number" && Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : def);
const pick = <T extends string>(v: unknown, list: readonly T[], def: T): T => (typeof v === "string" && (list as readonly string[]).includes(v) ? (v as T) : def);
const hex = (v: unknown, def: string, allowEmpty = false) => (typeof v === "string" && HEX.test(v) ? v.toLowerCase() : allowEmpty && v === "" ? "" : def);

/** Strict validation: themes are data only, never raw CSS. */
export function sanitizeTheme(raw: unknown, id?: string): Theme {
  const r = (typeof raw === "object" && raw ? raw : {}) as Record<string, unknown>;
  let img = typeof r.bgImage === "string" ? r.bgImage : "";
  if (!/^(https:\/\/[^\s"'()<>\\]{3,400}|\/api\/files\/[a-zA-Z0-9-]{20,60})$/.test(img)) img = "";
  const name = typeof r.name === "string" ? r.name.replace(/[\u0000-\u001f<>]/g, "").trim().slice(0, 40) : "";
  return {
    id: id ?? (typeof r.id === "string" && /^custom:[a-z0-9-]{6,40}$/.test(r.id) ? r.id : `custom:${crypto.randomUUID()}`),
    name: name || "Tema sem nome",
    base: pick(r.base, ["dark", "light", "amoled"], "dark"),
    accent: hex(r.accent, BASE.accent),
    accent2: hex(r.accent2, BASE.accent2),
    gradient: r.gradient === true,
    surfaceColor: hex(r.surfaceColor, "", true),
    textColor: hex(r.textColor, "", true),
    radius: clamp(r.radius, 0, 28, 14),
    border: clamp(r.border, 0, 3, 1),
    opacity: clamp(r.opacity, 0.55, 1, 0.96),
    shadow: clamp(r.shadow, 0, 100, 55),
    font: pick(r.font, ["inter", "sora", "system", "serif", "mono"], "inter"),
    fontScale: clamp(r.fontScale, 0.85, 1.35, 1),
    iconStroke: clamp(r.iconStroke, 1, 3, 1.8),
    animations: pick(r.animations, ["full", "reduced", "off"], "full"),
    bgType: pick(r.bgType, ["solid", "gradient", "aurora", "image"], "aurora"),
    bgColor: hex(r.bgColor, BASE.bgColor),
    bgColor2: hex(r.bgColor2, BASE.bgColor2),
    bgImage: img,
    bgBlur: clamp(r.bgBlur, 0, 24, 0),
    bgDim: clamp(r.bgDim, 0, 0.9, 0.35),
    density: pick(r.density, ["compact", "comfortable", "spacious"], "comfortable"),
    spacing: clamp(r.spacing, 0.8, 1.4, 1),
  };
}

interface ThemeState {
  custom: Theme[];
  activeId: string;
  preview: Theme | null;
}
export const themeStore = createStore<ThemeState>({ custom: [], activeId: "builtin:dark", preview: null });

export function hydrateThemes() {
  try {
    const raw = JSON.parse(localStorage.getItem("sunner.themes") ?? "null");
    if (raw) {
      const custom = (Array.isArray(raw.custom) ? raw.custom : []).slice(0, 40).map((t: unknown) => sanitizeTheme(t, (t as Theme).id));
      themeStore.set({ custom, activeId: typeof raw.activeId === "string" ? raw.activeId : "builtin:dark" });
    }
  } catch {}
}
function persistThemes() {
  const { custom, activeId } = themeStore.get();
  try {
    localStorage.setItem("sunner.themes", JSON.stringify({ custom, activeId }));
  } catch {}
}
export const allThemes = (s: ThemeState) => [...BUILTIN_THEMES, ...s.custom];
export const getActiveTheme = (s: ThemeState): Theme => s.preview ?? allThemes(s).find((t) => t.id === s.activeId) ?? BUILTIN_THEMES[0];

export function setActiveTheme(id: string) {
  themeStore.set({ activeId: id, preview: null });
  persistThemes();
}
export function previewTheme(t: Theme | null) {
  themeStore.set({ preview: t });
}
export function saveTheme(t: Theme) {
  const s = themeStore.get();
  const clean = sanitizeTheme(t, t.id);
  const custom = s.custom.some((x) => x.id === clean.id) ? s.custom.map((x) => (x.id === clean.id ? clean : x)) : [...s.custom, clean];
  themeStore.set({ custom, preview: null });
  persistThemes();
  return clean;
}
export function newTheme(from?: Theme, name?: string): Theme {
  const t = sanitizeTheme({ ...(from ?? BUILTIN_THEMES[0]), name: name ?? (from ? `${from.name} (cópia)` : "Meu tema"), id: undefined });
  return saveTheme(t);
}
export function deleteTheme(id: string) {
  const s = themeStore.get();
  themeStore.set({ custom: s.custom.filter((t) => t.id !== id), activeId: s.activeId === id ? "builtin:dark" : s.activeId, preview: null });
  persistThemes();
}
export function resetThemes() {
  themeStore.set({ custom: [], activeId: "builtin:dark", preview: null });
  persistThemes();
}
export function exportTheme(t: Theme) {
  return JSON.stringify({ sunnerTheme: 1, ...t, id: undefined }, null, 2);
}
export function importTheme(json: string): Theme {
  let raw: unknown;
  try {
    raw = JSON.parse(json);
  } catch {
    throw new Error("Arquivo de tema inválido (JSON malformado).");
  }
  if (!raw || typeof raw !== "object" || (raw as Record<string, unknown>).sunnerTheme !== 1) throw new Error("Este arquivo não é um tema do SUNNER.");
  const t = sanitizeTheme({ ...(raw as object), id: undefined });
  return saveTheme(t);
}

const PALETTES = {
  dark: { bg: "#141414", surface: "#1c1c1d", surface2: "#262628", text: "#f3f1ec", muted: "#a09b90", line: "#323235" },
  light: { bg: "#f4f1ea", surface: "#fffdf8", surface2: "#efeae0", text: "#1c1a16", muted: "#6b6558", line: "#ddd6c6" },
  amoled: { bg: "#000000", surface: "#0b0b0b", surface2: "#161616", text: "#f5f3ee", muted: "#9a968c", line: "#222222" },
} as const;

const FONTS = {
  inter: { body: `"Inter Variable", system-ui, sans-serif`, head: `"Sora Variable", "Inter Variable", sans-serif` },
  sora: { body: `"Sora Variable", system-ui, sans-serif`, head: `"Sora Variable", sans-serif` },
  system: { body: `system-ui, -apple-system, "Segoe UI", sans-serif`, head: `system-ui, -apple-system, "Segoe UI", sans-serif` },
  serif: { body: `Georgia, "Times New Roman", serif`, head: `Georgia, "Times New Roman", serif` },
  mono: { body: `"JetBrains Mono Variable", ui-monospace, monospace`, head: `"JetBrains Mono Variable", ui-monospace, monospace` },
} as const;

function luminance(h: string) {
  const n = parseInt(h.slice(1), 16);
  const f = (c: number) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * f((n >> 16) & 255) + 0.7152 * f((n >> 8) & 255) + 0.0722 * f(n & 255);
}

export function applyTheme(t: Theme, p: Prefs) {
  const root = document.documentElement;
  const pal = PALETTES[t.base];
  const set = (k: string, v: string) => root.style.setProperty(k, v);
  const surface = t.surfaceColor || pal.surface;
  set("--bg", pal.bg);
  set("--surface", surface);
  set("--surface2", t.surfaceColor ? `color-mix(in srgb, ${surface} 88%, ${t.base === "light" ? "#000" : "#fff"})` : pal.surface2);
  set("--text", t.textColor || pal.text);
  set("--muted", pal.muted);
  set("--line", p.highContrast ? (t.base === "light" ? "#000000" : "#ffffff") : pal.line);
  set("--accent", t.accent);
  set("--accent2", t.accent2);
  set("--accent-fg", luminance(t.accent) > 0.38 ? "#1a1305" : "#ffffff");
  set("--accent-bg", t.gradient ? `linear-gradient(135deg, ${t.accent}, ${t.accent2})` : t.accent);
  set("--radius", `${t.radius}px`);
  set("--border-w", `${p.highContrast ? Math.max(2, t.border) : t.border}px`);
  set("--win-alpha", `${Math.round(t.opacity * 100)}%`);
  const sh = t.shadow / 100;
  set("--shadow", t.shadow === 0 ? "none" : `0 ${Math.round(8 + 22 * sh)}px ${Math.round(20 + 50 * sh)}px rgba(0,0,0,${(0.12 + 0.4 * sh).toFixed(2)})`);
  set("--font-body", FONTS[t.font].body);
  set("--font-heading", FONTS[t.font].head);
  set("--icon-stroke", String(t.iconStroke));
  const dens = { compact: 0.78, comfortable: 1, spacious: 1.28 }[t.density];
  set("--space", String(dens * t.spacing));
  root.style.fontSize = `${16 * t.fontScale}px`;
  let bg: string = pal.bg;
  if (t.bgType === "solid") bg = t.bgColor;
  else if (t.bgType === "gradient") bg = `linear-gradient(135deg, ${t.bgColor}, ${t.bgColor2})`;
  else if (t.bgType === "aurora")
    bg = `radial-gradient(60% 50% at 15% 10%, ${t.accent}26, transparent 70%), radial-gradient(50% 45% at 90% 85%, ${t.accent2}22, transparent 70%), ${t.bgColor}`;
  else if (t.bgType === "image" && t.bgImage) bg = `${t.bgColor}`;
  set("--workspace-bg", bg);
  set("--bg-image", t.bgType === "image" && t.bgImage ? `url("${t.bgImage}")` : "none");
  set("--bg-blur", `${t.bgBlur}px`);
  set("--bg-dim", String(t.bgType === "image" ? t.bgDim : 0));
  root.dataset.base = t.base;
  root.dataset.anim = p.reduceMotion || p.lowPower ? "off" : t.animations;
  root.dataset.contrast = p.highContrast ? "high" : "normal";
  root.dataset.large = p.largeTargets ? "1" : "0";
  root.dataset.focus = p.focusRing ? "1" : "0";
  root.dataset.blur = p.blurEffects && !p.lowPower ? "1" : "0";
  root.style.colorScheme = t.base === "light" ? "light" : "dark";
}

let appearanceStarted = false;
export function initAppearance() {
  if (appearanceStarted) return;
  appearanceStarted = true;
  hydratePrefs();
  hydrateThemes();
  const run = () => applyTheme(getActiveTheme(themeStore.get()), prefsStore.get());
  run();
  themeStore.subscribe(run);
  prefsStore.subscribe(run);
}
