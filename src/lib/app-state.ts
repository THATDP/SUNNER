import { api, ApiErr, errMsg } from "./api";
import { bus, createStore } from "./store";
import { prefsStore } from "./prefs";
import { playBuiltin, playUrl } from "./sounds";
import type { Conversation, FriendsPayload, Me, Message, NotificationItem, Presence, Room, ServerEvent, UserLite, VoiceParticipant } from "./types";

export interface Toast {
  id: number;
  title: string;
  body?: string;
  kind: "info" | "error" | "success";
  action?: { label: string; run: () => void };
}

interface S {
  phase: "loading" | "ready" | "error";
  error: string | null;
  created: boolean;
  me: Me | null;
  friends: FriendsPayload;
  conversations: Record<string, Conversation>;
  messages: Record<string, Message[]>;
  hasMore: Record<string, boolean>;
  loaded: Record<string, boolean>;
  rooms: Record<string, Room>;
  notifications: NotificationItem[];
  favoriteIds: number[];
  typing: Record<string, Record<string, { name: string; at: number }>>;
  presence: Record<string, { presence: Presence; statusText: string; activity: string | null }>;
  voice: Record<string, VoiceParticipant[]>;
  connected: boolean;
  toasts: Toast[];
  visible: Record<string, number>;
}

export const app = createStore<S>({
  phase: "loading",
  error: null,
  created: false,
  me: null,
  friends: { friends: [], incoming: [], outgoing: [], blocked: [] },
  conversations: {},
  messages: {},
  hasMore: {},
  loaded: {},
  rooms: {},
  notifications: [],
  favoriteIds: [],
  typing: {},
  presence: {},
  voice: {},
  connected: false,
  toasts: [],
  visible: {},
});

/* ------------------------------ helpers -------------------------------- */

let toastId = 1;
export function toast(t: Omit<Toast, "id">, ms = 5000) {
  const id = toastId++;
  app.set((s) => ({ toasts: [...s.toasts.slice(-4), { ...t, id }] }));
  setTimeout(() => dismissToast(id), ms);
}
export const dismissToast = (id: number) => app.set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) }));
export const fail = (e: unknown) => toast({ kind: "error", title: errMsg(e) });

export function openApp(appId: string, params?: Record<string, string>) {
  bus.emit("wm:open", { app: appId, params });
}

export function convTitle(c: Conversation | undefined, meId?: string): string {
  if (!c) return "Conversa";
  if (c.kind === "dm") return c.members.find((m) => m.id !== meId)?.displayName ?? "Conversa";
  if (c.kind === "group") return c.title || c.members.map((m) => m.displayName).join(", ");
  return c.title;
}
export function convOther(c: Conversation | undefined, meId?: string): UserLite | undefined {
  return c?.kind === "dm" ? c.members.find((m) => m.id !== meId) : undefined;
}
export const presenceOfUser = (s: S, u: { id: string; presence: Presence }): Presence => s.presence[u.id]?.presence ?? u.presence;
export const usePresence = (u: { id: string; presence: Presence }) => app.use((s) => presenceOfUser(s, u));

/* ------------------------------ identity ------------------------------- */

const KEY = "sunner.key";

export async function ensureIdentity(): Promise<void> {
  try {
    await loadAll();
    return;
  } catch (e) {
    if (!(e instanceof ApiErr) || e.status !== 401) throw e;
  }
  const saved = localStorage.getItem(KEY);
  if (saved) {
    try {
      await api("/identity/recover", { body: { key: saved } });
      await loadAll();
      return;
    } catch {
      localStorage.removeItem(KEY);
    }
  }
  const r = await api<{ key: string }>("/identity", { body: {} });
  if (prefsStore.get().localBackup) localStorage.setItem(KEY, r.key);
  app.set({ created: true });
  await loadAll();
}

export async function recoverIdentity(key: string) {
  const r = await api("/identity/recover", { body: { key: key.trim() } });
  if (prefsStore.get().localBackup) localStorage.setItem(KEY, key.trim());
  return r;
}
export const getLocalKey = () => localStorage.getItem(KEY);
export const setLocalKey = (k: string | null) => (k ? localStorage.setItem(KEY, k) : localStorage.removeItem(KEY));

export async function loadAll() {
  const d = await api("/bootstrap");
  const convs: Record<string, Conversation> = {};
  for (const c of d.conversations as Conversation[]) convs[c.id] = c;
  const rooms: Record<string, Room> = {};
  for (const r of d.rooms as Room[]) rooms[r.id] = r;
  const loaded = { ...app.get().loaded };
  // drop cached threads so they refetch after a reconnect (avoids gaps)
  for (const k of Object.keys(loaded)) if (!app.get().visible[k]) delete loaded[k];
  app.set({ phase: "ready", me: d.me, friends: d.friends, conversations: convs, rooms, notifications: d.notifications, favoriteIds: d.favoriteIds, loaded, error: null });
  for (const id of Object.keys(app.get().visible)) void loadMessages(id, { fresh: true });
}

export async function refreshFriends() {
  app.set({ friends: await api("/friends") });
}
export async function refreshConversations() {
  const d = await api("/conversations");
  const convs: Record<string, Conversation> = {};
  for (const c of d.conversations as Conversation[]) convs[c.id] = c;
  app.set({ conversations: convs });
}
export async function refreshRooms() {
  const d = await api("/rooms");
  const rooms: Record<string, Room> = {};
  for (const r of d.rooms as Room[]) rooms[r.id] = r;
  app.set({ rooms });
}
export async function refreshMe() {
  app.set({ me: (await api("/me")).me });
}

const debounced = new Map<string, ReturnType<typeof setTimeout>>();
function debounce(key: string, fn: () => void, ms = 400) {
  clearTimeout(debounced.get(key));
  debounced.set(key, setTimeout(() => fn(), ms));
}

/* ------------------------------ messages ------------------------------- */

export function upsertMessage(m: Message) {
  app.set((s) => {
    const list = s.messages[m.conversationId];
    if (!list) return {};
    const i = list.findIndex((x) => x.id === m.id);
    const next = i >= 0 ? list.map((x, j) => (j === i ? m : x)) : [...list, m].sort((a, b) => a.id - b.id);
    return { messages: { ...s.messages, [m.conversationId]: next } };
  });
}

export async function loadMessages(convId: string, o: { before?: number; fresh?: boolean } = {}) {
  const s = app.get();
  if (s.loaded[convId] && !o.before && !o.fresh) return;
  const limit = prefsStore.get().pageSize;
  const d = await api(`/conversations/${convId}/messages?limit=${limit}${o.before ? `&before=${o.before}` : ""}`);
  const incoming = d.messages as Message[];
  app.set((st) => {
    const cur = o.before ? (st.messages[convId] ?? []) : [];
    const byId = new Map<number, Message>();
    for (const m of [...incoming, ...cur]) byId.set(m.id, m);
    if (!o.before && o.fresh) for (const m of st.messages[convId] ?? []) if (!byId.has(m.id) && m.id > (incoming[incoming.length - 1]?.id ?? 0)) byId.set(m.id, m);
    return {
      messages: { ...st.messages, [convId]: [...byId.values()].sort((a, b) => a.id - b.id) },
      hasMore: { ...st.hasMore, [convId]: d.hasMore },
      loaded: { ...st.loaded, [convId]: true },
    };
  });
}

let readTimers: Record<string, ReturnType<typeof setTimeout>> = {};
export function markRead(convId: string) {
  const c = app.get().conversations[convId];
  if (!c) return;
  if (c.unread > 0) app.set((s) => ({ conversations: { ...s.conversations, [convId]: { ...s.conversations[convId], unread: 0 } } }));
  app.set((s) => ({ notifications: s.notifications.map((n) => (n.type === "message" && n.data.conversationId === convId ? { ...n, read: true } : n)) }));
  clearTimeout(readTimers[convId]);
  readTimers[convId] = setTimeout(() => api(`/conversations/${convId}/read`, { body: {} }).catch(() => {}), 300);
}

export function setVisible(convId: string, on: boolean) {
  app.set((s) => {
    const v = { ...s.visible };
    const n = (v[convId] ?? 0) + (on ? 1 : -1);
    if (n <= 0) delete v[convId];
    else v[convId] = n;
    return { visible: v };
  });
  if (on) markRead(convId);
}

export async function openDm(userId: string): Promise<string | null> {
  try {
    const d = await api("/conversations/dm", { body: { userId } });
    const c = d.conversation as Conversation;
    app.set((s) => ({ conversations: { ...s.conversations, [c.id]: c } }));
    return c.id;
  } catch (e) {
    fail(e);
    return null;
  }
}

export async function joinRoom(o: { roomId?: string; code?: string }, open = true) {
  try {
    const d = await api("/rooms/join", { body: o });
    const r = d.room as Room;
    app.set((s) => ({ rooms: { ...s.rooms, [r.id]: r } }));
    await refreshConversations();
    if (open && prefsStore.get().autoOpenRoom) openApp("room", { roomId: r.id });
    return r;
  } catch (e) {
    fail(e);
    return null;
  }
}

export function actOnNotification(n: NotificationItem) {
  const d = n.data as { conversationId?: string; roomId?: string; code?: string; userId?: string; activityId?: string };
  api("/notifications/read", { body: { ids: [n.id] } }).catch(() => {});
  app.set((s) => ({ notifications: s.notifications.map((x) => (x.id === n.id ? { ...x, read: true } : x)) }));
  if (n.type === "message" || n.type === "mention") {
    if (d.conversationId) {
      const c = app.get().conversations[d.conversationId];
      if (c?.kind === "room" && c.roomId) openApp("room", { roomId: c.roomId });
      else openApp("chat", { conversationId: d.conversationId });
    }
  } else if (n.type === "friend") openApp("friends");
  else if (n.type === "invite" || n.type === "call" || n.type === "friend_room") {
    if (d.roomId && app.get().rooms[d.roomId]) openApp("room", { roomId: d.roomId });
    else if (d.code || d.roomId) void joinRoom(d.code ? { code: d.code } : { roomId: d.roomId });
  } else if (n.type === "event") openApp("events");
  else if (d.conversationId) openApp("activities", { conversationId: d.conversationId });
}

/* ------------------------------ realtime ------------------------------- */

let es: EventSource | null = null;
let wasDown = false;
let idleTimer: ReturnType<typeof setTimeout> | undefined;
let isIdle = false;

function notifAllowed() {
  const s = app.get();
  return !(prefsStore.get().dnd || s.me?.availability === "dnd");
}

function presentNotification(n: NotificationItem) {
  const s = app.get();
  const p = prefsStore.get();
  const convId = n.data.conversationId as string | undefined;
  if (n.type === "message" && convId && s.visible[convId] && typeof document !== "undefined" && document.hasFocus()) {
    markRead(convId);
    return;
  }
  const conv = convId ? s.conversations[convId] : undefined;
  const muted = s.me?.settings.mutedUsers ?? [];
  if (conv?.kind === "dm" && conv.members.some((m) => m.id !== s.me?.id && muted.includes(m.id))) return;
  if (n.type === "message" && conv?.muted) return;
  if (!notifAllowed()) return;
  const action = { label: n.type === "call" ? "Entrar" : "Abrir", run: () => actOnNotification(n) };
  if (p.notifToast) toast({ kind: "info", title: n.title, body: n.body, action }, n.type === "call" ? 12000 : 5000);
  if (p.notifSound) playBuiltin(p.notifSoundId, p.notifVolume / 100);
  if (p.notifDesktop && typeof Notification !== "undefined" && Notification.permission === "granted" && document.hidden) {
    try {
      const nt = new Notification(n.title, { body: n.body, icon: "/logo.png", tag: `sunner-${n.type}-${convId ?? n.id}` });
      nt.onclick = () => {
        window.focus();
        actOnNotification(n);
      };
    } catch {}
  }
}

export function handleEvent(ev: ServerEvent) {
  const s = app.get();
  switch (ev.t) {
    case "presence":
      app.set((st) => ({ presence: { ...st.presence, [ev.userId]: { presence: ev.presence, statusText: ev.statusText, activity: ev.activity } } }));
      break;
    case "message": {
      const m = ev.message;
      const mine = m.author.id === s.me?.id;
      const conv = s.conversations[m.conversationId];
      if (!conv) {
        debounce("convs", () => void refreshConversations().catch(() => {}), 200);
      } else {
        const visible = !!s.visible[m.conversationId] && typeof document !== "undefined" && document.hasFocus();
        const bump = !mine && m.kind !== "system" && !visible ? 1 : 0;
        app.set((st) => ({
          conversations: {
            ...st.conversations,
            [m.conversationId]: {
              ...st.conversations[m.conversationId],
              unread: st.conversations[m.conversationId].unread + bump,
              updatedAt: m.createdAt,
              lastMessage: { snippet: m.content.slice(0, 90) || (m.attachments[0] ? `📎 ${m.attachments[0].name}` : m.kind === "sticker" ? "Figurinha" : "GIF"), at: m.createdAt, authorName: m.author.displayName },
            },
          },
        }));
        if (visible && !mine) markRead(m.conversationId);
      }
      upsertMessage(m);
      app.set((st) => {
        const t = st.typing[m.conversationId];
        if (!t?.[m.author.id]) return {};
        const { [m.author.id]: _, ...rest } = t;
        void _;
        return { typing: { ...st.typing, [m.conversationId]: rest } };
      });
      break;
    }
    case "message:update":
      upsertMessage(ev.message);
      break;
    case "typing": {
      const at = Date.now();
      app.set((st) => ({ typing: { ...st.typing, [ev.conversationId]: { ...st.typing[ev.conversationId], [ev.userId]: { name: ev.name, at } } } }));
      setTimeout(() => {
        const cur = app.get().typing[ev.conversationId]?.[ev.userId];
        if (cur && cur.at === at)
          app.set((st) => {
            const { [ev.userId]: _, ...rest } = st.typing[ev.conversationId] ?? {};
            void _;
            return { typing: { ...st.typing, [ev.conversationId]: rest } };
          });
      }, 4500);
      break;
    }
    case "conversation":
      app.set((st) => ({ conversations: { ...st.conversations, [ev.conversation.id]: ev.conversation } }));
      break;
    case "conversation:remove":
      app.set((st) => {
        const { [ev.id]: _, ...rest } = st.conversations;
        void _;
        return { conversations: rest };
      });
      break;
    case "notification": {
      app.set((st) => ({ notifications: [ev.notification, ...st.notifications.filter((n) => n.id !== ev.notification.id)].slice(0, 300) }));
      presentNotification(ev.notification);
      break;
    }
    case "friends":
      debounce("friends", () => void refreshFriends().catch(() => {}));
      break;
    case "profile":
      debounce("friends", () => void refreshFriends().catch(() => {}));
      debounce("convs", () => void refreshConversations().catch(() => {}), 600);
      bus.emit("profile", ev.userId);
      break;
    case "room":
      debounce(`room:${ev.roomId}`, () => {
        void refreshRooms().catch(() => {});
        bus.emit("room:changed", ev.roomId);
      }, 250);
      break;
    case "room:removed":
      app.set((st) => {
        const { [ev.roomId]: gone, ...rest } = st.rooms;
        const convs = { ...st.conversations };
        if (gone?.conversationId) delete convs[gone.conversationId];
        return { rooms: rest, conversations: convs };
      });
      if (ev.reason) toast({ kind: "info", title: ev.reason });
      bus.emit("room:removed", ev.roomId);
      break;
    case "voice":
      app.set((st) => ({ voice: { ...st.voice, [ev.roomId]: ev.participants }, rooms: st.rooms[ev.roomId] ? { ...st.rooms, [ev.roomId]: { ...st.rooms[ev.roomId], voiceCount: ev.participants.length } } : st.rooms }));
      bus.emit("voice", ev);
      break;
    case "signal":
      bus.emit("signal", ev);
      break;
    case "sound": {
      const p = prefsStore.get();
      if (!p.soundboardIncoming || !notifAllowed() || ev.from === s.me?.id) break;
      if (ev.fileId) playUrl(`/api/files/${ev.fileId}`, p.soundboardVolume / 100);
      else playBuiltin(ev.soundId, p.soundboardVolume / 100);
      toast({ kind: "info", title: `🔊 ${ev.fromName} tocou ${ev.name ?? ev.soundId}` }, 2000);
      break;
    }
    case "reaction":
      bus.emit("reaction", ev);
      break;
    case "activity":
      bus.emit("activity", ev);
      break;
    case "achievement":
      toast({ kind: "success", title: "🏅 Nova conquista desbloqueada!", body: "Veja no seu perfil." });
      debounce("me", () => void refreshMe().catch(() => {}));
      break;
  }
}

export function startRealtime() {
  if (es || typeof window === "undefined") return;
  const connect = () => {
    es = new EventSource("/api/stream");
    es.onopen = () => {
      app.set({ connected: true });
      if (wasDown) {
        wasDown = false;
        loadAll().catch(() => {});
        bus.emit("reconnected", true);
      }
    };
    es.onmessage = (e) => {
      try {
        handleEvent(JSON.parse(e.data));
      } catch {}
    };
    es.onerror = () => {
      app.set({ connected: false });
      wasDown = true;
      if (es && es.readyState === EventSource.CLOSED) {
        es = null;
        setTimeout(connect, 3000);
      }
    };
  };
  connect();
  const activity = () => {
    if (isIdle) {
      isIdle = false;
      api("/presence", { body: { idle: false } }).catch(() => {});
    }
    clearTimeout(idleTimer);
    idleTimer = setTimeout(() => {
      isIdle = true;
      api("/presence", { body: { idle: true } }).catch(() => {});
    }, 5 * 60_000);
  };
  for (const ev of ["mousemove", "keydown", "pointerdown", "touchstart"]) window.addEventListener(ev, activity, { passive: true });
  activity();
  window.addEventListener("online", () => {
    if (!app.get().connected) {
      es?.close();
      es = null;
      connect();
    }
  });
}

export const unreadTotal = (s: S) => Object.values(s.conversations).reduce((n, c) => n + (c.muted ? 0 : c.unread), 0);
export const unreadNotifs = (s: S) => s.notifications.filter((n) => !n.read && n.type !== "message").length;
