"use client";
import { useEffect, useMemo, useState } from "react";
import { api } from "@/lib/api";
import { app, convTitle, fail, toast } from "@/lib/app-state";
import { bus } from "@/lib/store";
import type { Activity, UserLite } from "@/lib/types";
import { Avatar, Empty, Icon, Spinner, cx } from "../ui";

function useNow(ms = 1000) {
  const [n, setN] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setN(Date.now()), ms);
    return () => clearInterval(t);
  }, [ms]);
  return n;
}

export function fmtCountdown(ms: number) {
  if (ms <= 0) return "Começou!";
  const s = Math.floor(ms / 1000);
  const d = Math.floor(s / 86400);
  const h = Math.floor((s % 86400) / 3600);
  const m = Math.floor((s % 3600) / 60);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d > 0 ? `${d}d ` : ""}${pad(h)}:${pad(m)}:${pad(s % 60)}`;
}

function EventCard({ a, reload }: { a: Activity; reload: () => void }) {
  const now = useNow();
  const me = app.use((s) => s.me)!;
  const conv = app.use((s) => s.conversations[a.conversationId]);
  const at = new Date(a.data.at as string).getTime();
  const rsvp = (a.mine as { rsvp?: string } | null)?.rsvp;
  const yes = (a.summary.yes as UserLite[]) ?? [];
  const maybe = (a.summary.maybe as UserLite[]) ?? [];
  const send = async (v: string) => {
    try {
      await api(`/activities/${a.id}/respond`, { body: { value: { rsvp: v } } });
      reload();
    } catch (e) {
      fail(e);
    }
  };
  return (
    <div className="bd r anim-fade mb-2 bg-surface2/50 p-3">
      <div className="flex items-start gap-3">
        <div className="bg-accent-soft text-accent r-sm flex w-14 shrink-0 flex-col items-center py-1">
          <span className="text-[0.62rem] uppercase">{new Date(at).toLocaleDateString("pt-BR", { month: "short" })}</span>
          <span className="font-heading text-xl font-bold leading-none">{new Date(at).getDate()}</span>
          <span className="text-[0.62rem]">{new Date(at).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })}</span>
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <span className="font-heading truncate text-sm font-semibold">{a.data.title as string}</span>
            <span className="chip">{a.kind === "event" ? "evento" : "contagem"}</span>
          </div>
          {!!a.data.description && <p className="text-muted text-xs">{a.data.description as string}</p>}
          <div className="text-muted text-[0.7rem]">em {convTitle(conv, me.id)} · por {a.createdBy.displayName}</div>
          <div className={cx("font-heading mt-1 text-lg font-bold tabular-nums", at <= now ? "text-emerald-400" : "text-accent")}>{fmtCountdown(at - now)}</div>
        </div>
        {a.createdBy.id === me.id && (
          <button className="btn btn-ghost btn-icon" aria-label="Excluir" onClick={() => api(`/activities/${a.id}`, { method: "DELETE" }).then(reload).catch(fail)}>
            <Icon name="trash" size={14} />
          </button>
        )}
      </div>
      {a.kind === "event" && (
        <div className="mt-2 flex flex-wrap items-center gap-1.5">
          {([["yes", "Vou"], ["maybe", "Talvez"], ["no", "Não vou"]] as const).map(([v, l]) => (
            <button key={v} className={cx("btn !py-1 text-xs", rsvp === v && "btn-primary")} onClick={() => send(v)}>{l}</button>
          ))}
          <span className="text-muted ml-2 flex items-center gap-1 text-xs">
            {yes.slice(0, 5).map((u) => <Avatar key={u.id} user={u} size={18} />)}
            {yes.length > 0 && `${yes.length} confirmado(s)`}
            {maybe.length > 0 && ` · ${maybe.length} talvez`}
          </span>
        </div>
      )}
    </div>
  );
}

export default function Events() {
  const convs = app.use((s) => s.conversations);
  const me = app.use((s) => s.me)!;
  const [list, setList] = useState<Activity[] | null>(null);
  const [month, setMonth] = useState(() => {
    const d = new Date();
    return new Date(d.getFullYear(), d.getMonth(), 1);
  });
  const [day, setDay] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const [f, setF] = useState({ cid: "", kind: "event", title: "", description: "", at: "" });
  const load = () => api("/events").then((d) => setList(d.activities)).catch(fail);
  useEffect(() => {
    void load();
    const off = bus.on("activity", load);
    return off;
  }, []);
  useEffect(() => {
    if (!f.cid) {
      const first = Object.values(convs)[0];
      if (first) setF((x) => ({ ...x, cid: first.id }));
    }
  }, [convs, f.cid]);

  const byDay = useMemo(() => {
    const m = new Map<string, Activity[]>();
    for (const a of list ?? []) {
      const k = new Date(a.data.at as string).toDateString();
      m.set(k, [...(m.get(k) ?? []), a]);
    }
    return m;
  }, [list]);
  const cells = useMemo(() => {
    const first = month.getDay();
    const days = new Date(month.getFullYear(), month.getMonth() + 1, 0).getDate();
    return Array.from({ length: Math.ceil((first + days) / 7) * 7 }, (_, i) => (i < first || i - first >= days ? null : new Date(month.getFullYear(), month.getMonth(), i - first + 1)));
  }, [month]);
  const shown = (list ?? []).filter((a) => !day || new Date(a.data.at as string).toDateString() === day);

  const create = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await api(`/conversations/${f.cid}/activities`, { body: { kind: f.kind, data: { title: f.title, description: f.description, at: new Date(f.at).toISOString() } } });
      toast({ kind: "success", title: f.kind === "event" ? "Evento agendado!" : "Contagem iniciada!" });
      setF({ ...f, title: "", description: "", at: "" });
      setOpen(false);
      void load();
    } catch (er) {
      fail(er);
    }
  };

  return (
    <div className="flex h-full flex-col overflow-y-auto p-3">
      <div className="mb-3 flex items-center gap-2">
        <button className="btn btn-ghost btn-icon" onClick={() => setMonth(new Date(month.getFullYear(), month.getMonth() - 1, 1))} aria-label="Mês anterior"><Icon name="left" size={16} /></button>
        <div className="font-heading flex-1 text-center text-sm font-semibold capitalize">{month.toLocaleDateString("pt-BR", { month: "long", year: "numeric" })}</div>
        <button className="btn btn-ghost btn-icon" onClick={() => setMonth(new Date(month.getFullYear(), month.getMonth() + 1, 1))} aria-label="Próximo mês"><Icon name="right" size={16} /></button>
        <button className="btn btn-primary" onClick={() => setOpen((o) => !o)}>{open ? "Cancelar" : "+ Novo"}</button>
      </div>
      {open && (
        <form className="bd r mb-3 space-y-2 bg-surface2/40 p-3" onSubmit={create}>
          <select className="input" value={f.cid} onChange={(e) => setF({ ...f, cid: e.target.value })} aria-label="Conversa" required>
            {Object.values(convs).map((c) => <option key={c.id} value={c.id}>{convTitle(c, me.id)}</option>)}
          </select>
          <div className="flex gap-2">
            <button type="button" className={cx("btn flex-1", f.kind === "event" && "btn-primary")} onClick={() => setF({ ...f, kind: "event" })}>📅 Evento (com RSVP)</button>
            <button type="button" className={cx("btn flex-1", f.kind === "countdown" && "btn-primary")} onClick={() => setF({ ...f, kind: "countdown" })}>⏳ Contagem regressiva</button>
          </div>
          <input className="input" placeholder="Título" value={f.title} maxLength={100} onChange={(e) => setF({ ...f, title: e.target.value })} required />
          {f.kind === "event" && <textarea className="input" rows={2} placeholder="Descrição (opcional)" maxLength={300} value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} />}
          <input className="input" type="datetime-local" value={f.at} onChange={(e) => setF({ ...f, at: e.target.value })} required aria-label="Data e hora" />
          <button className="btn btn-primary w-full" disabled={!f.cid || !f.title.trim() || !f.at}>Criar</button>
          {Object.keys(convs).length === 0 && <p className="text-muted text-xs">Você precisa estar em uma sala, grupo ou conversa para agendar.</p>}
        </form>
      )}
      <div className="mb-4 grid grid-cols-7 gap-1 text-center text-xs" role="grid" aria-label="Calendário">
        {["D", "S", "T", "Q", "Q", "S", "S"].map((d, i) => <div key={i} className="text-muted py-1 font-semibold">{d}</div>)}
        {cells.map((d, i) => {
          if (!d) return <div key={i} />;
          const k = d.toDateString();
          const n = byDay.get(k)?.length ?? 0;
          const today = k === new Date().toDateString();
          return (
            <button key={i} onClick={() => setDay(day === k ? null : k)} className={cx("r-sm relative aspect-square max-h-12 border", day === k ? "border-accent bg-accent-soft" : "border-transparent hover:bg-surface2", today && "font-bold text-accent")}>
              {d.getDate()}
              {n > 0 && <span className="bg-accent-grad absolute bottom-1 left-1/2 h-1.5 w-1.5 -translate-x-1/2 rounded-full" />}
            </button>
          );
        })}
      </div>
      {day && <button className="btn mb-2 self-start text-xs" onClick={() => setDay(null)}>Mostrar todos os próximos</button>}
      {!list && <div className="text-muted flex justify-center p-6"><Spinner /></div>}
      {list && shown.length === 0 && <Empty icon="calendar" title="Nenhum evento" desc="Agende um evento ou contagem regressiva para uma sala ou grupo." />}
      {shown.map((a) => <EventCard key={a.id} a={a} reload={load} />)}
    </div>
  );
}
