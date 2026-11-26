import { api } from "./api";
import { app } from "./app-state";
import type { Activity } from "./types";

const KEY = "sunner.reminded";
let started = false;

/** Fires a server-side "event started" notification once for events the user created or confirmed (RSVP yes). */
export function startReminders() {
  if (started || typeof window === "undefined") return;
  started = true;
  const tick = async () => {
    if (!app.get().connected || !app.get().me) return;
    let reminded: string[] = [];
    try {
      reminded = JSON.parse(localStorage.getItem(KEY) ?? "[]");
    } catch {}
    try {
      const d = await api("/events");
      const now = Date.now();
      for (const a of d.activities as Activity[]) {
        const at = new Date(a.data.at as string).getTime();
        const mine = a.createdBy.id === app.get().me!.id || (a.mine as { rsvp?: string } | null)?.rsvp === "yes";
        if (a.kind === "event" && mine && at <= now && now - at < 10 * 60_000 && !reminded.includes(a.id)) {
          reminded.push(a.id);
          await api(`/events/${a.id}/remind`, { body: {} }).catch(() => {});
        }
      }
      localStorage.setItem(KEY, JSON.stringify(reminded.slice(-100)));
    } catch {}
  };
  setTimeout(tick, 4000);
  setInterval(tick, 45_000);
}
