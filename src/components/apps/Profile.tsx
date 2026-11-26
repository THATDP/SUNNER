"use client";
import { useCallback, useEffect, useState } from "react";
import { api } from "@/lib/api";
import { app, fail, openApp, openDm, refreshFriends, refreshMe, toast, usePresence } from "@/lib/app-state";
import { ACHIEVEMENTS, AVAILABILITY_LABEL, DECORATIONS } from "@/lib/constants";
import { bus } from "@/lib/store";
import type { PublicUser } from "@/lib/types";
import { Avatar, Confirm, Icon, Spinner, cx } from "../ui";
import { InviteToRoomModal, ReportModal, copyText, pickAndUploadImage, startCall, type AppProps } from "../shared";

function Editor({ u, onDone }: { u: PublicUser; onDone: () => void }) {
  const me = app.use((s) => s.me)!;
  const [f, setF] = useState({ displayName: u.displayName, handle: u.handle, bio: u.bio, statusText: u.statusText, accent: u.accent, avatarUrl: u.avatarUrl ?? "", bannerUrl: u.bannerUrl ?? "", availability: me.availability, decorations: u.decorations });
  const [busy, setBusy] = useState(false);
  const up = async (file: File | undefined, key: "avatarUrl" | "bannerUrl") => {
    if (!file) return;
    const url = await pickAndUploadImage(file, key === "avatarUrl" ? 3 : 6);
    if (url) setF((x) => ({ ...x, [key]: url }));
  };
  const save = async () => {
    setBusy(true);
    try {
      await api("/me", { method: "PATCH", body: { ...f, avatarUrl: f.avatarUrl || null, bannerUrl: f.bannerUrl || null } });
      await refreshMe();
      toast({ kind: "success", title: "Perfil atualizado." }, 2000);
      onDone();
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="space-y-4 p-4">
      <div className="flex flex-wrap items-center gap-3">
        <Avatar user={{ ...me, avatarUrl: f.avatarUrl || null, accent: f.accent, displayName: f.displayName, decorations: f.decorations }} size={64} />
        <label className="btn cursor-pointer"><Icon name="upload" size={14} /> Foto<input type="file" accept="image/*" className="hidden" onChange={(e) => up(e.target.files?.[0], "avatarUrl")} /></label>
        {f.avatarUrl && <button className="btn btn-ghost" onClick={() => setF({ ...f, avatarUrl: "" })}>Remover</button>}
        <label className="btn cursor-pointer"><Icon name="image" size={14} /> Banner<input type="file" accept="image/*" className="hidden" onChange={(e) => up(e.target.files?.[0], "bannerUrl")} /></label>
        {f.bannerUrl && <button className="btn btn-ghost" onClick={() => setF({ ...f, bannerUrl: "" })}>Remover banner</button>}
      </div>
      <label className="block"><span className="label">Nome de exibição</span><input className="input mt-1" value={f.displayName} maxLength={32} onChange={(e) => setF({ ...f, displayName: e.target.value })} /></label>
      <label className="block"><span className="label">Nome de usuário</span><div className="mt-1 flex items-center gap-1"><span className="text-muted">@</span><input className="input" value={f.handle} maxLength={24} onChange={(e) => setF({ ...f, handle: e.target.value.toLowerCase().replace(/[^a-z0-9_]/g, "") })} /></div></label>
      <label className="block"><span className="label">Status personalizado</span><input className="input mt-1" value={f.statusText} maxLength={80} placeholder="O que você está fazendo?" onChange={(e) => setF({ ...f, statusText: e.target.value })} /></label>
      <label className="block"><span className="label">Biografia</span><textarea className="input mt-1" rows={3} value={f.bio} maxLength={300} onChange={(e) => setF({ ...f, bio: e.target.value })} /></label>
      <div className="flex flex-wrap items-center gap-4">
        <label className="text-xs"><span className="label block pb-1">Cor de destaque</span><input type="color" value={f.accent} onChange={(e) => setF({ ...f, accent: e.target.value })} /></label>
        <label className="text-xs"><span className="label block pb-1">Disponibilidade</span>
          <select className="input" value={f.availability} onChange={(e) => setF({ ...f, availability: e.target.value as typeof f.availability })}>
            {(["online", "idle", "dnd", "invisible"] as const).map((a) => <option key={a} value={a}>{AVAILABILITY_LABEL[a]}</option>)}
          </select>
        </label>
      </div>
      <div>
        <span className="label">Decorações (até 3)</span>
        <div className="mt-1 flex flex-wrap gap-2">
          {Object.entries(DECORATIONS).map(([k, d]) => {
            const on = f.decorations.includes(k);
            return (
              <button key={k} className={cx("btn", on && "btn-primary")} onClick={() => setF({ ...f, decorations: on ? f.decorations.filter((x) => x !== k) : f.decorations.length < 3 ? [...f.decorations, k] : f.decorations })}>
                {d.icon} {d.label}
              </button>
            );
          })}
        </div>
      </div>
      <div className="flex justify-end gap-2">
        <button className="btn" onClick={onDone}>Cancelar</button>
        <button className="btn btn-primary" onClick={save} disabled={busy || f.displayName.trim().length < 1}>{busy ? <Spinner size={14} /> : "Salvar perfil"}</button>
      </div>
    </div>
  );
}

export default function Profile({ params }: AppProps) {
  const id = params.userId;
  const meId = app.use((s) => s.me?.id);
  const meStore = app.use((s) => s.me);
  const [u, setU] = useState<PublicUser | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [edit, setEdit] = useState(false);
  const [invite, setInvite] = useState(false);
  const [report, setReport] = useState(false);
  const [block, setBlock] = useState(false);
  const load = useCallback(() => {
    api(`/users/${id}`).then((d) => { setU(d.user); setErr(null); }).catch((e) => setErr(e.message));
  }, [id]);
  useEffect(() => {
    load();
    return bus.on<string>("profile", (uid) => uid === id && load());
  }, [load, id]);
  useEffect(() => {
    if (meId === id) load();
  }, [meStore, meId, id, load]);
  const presence = usePresence(u ?? { id: "", presence: "offline" });
  if (err) return <div className="text-muted flex h-full items-center justify-center p-6 text-sm">{err}</div>;
  if (!u) return <div className="text-muted flex h-full items-center justify-center"><Spinner /></div>;
  const self = u.relation === "self";
  const act = async (fn: () => Promise<unknown>, ok?: string) => {
    try {
      await fn();
      if (ok) toast({ kind: "success", title: ok }, 2500);
      await refreshFriends();
      load();
    } catch (e) {
      fail(e);
    }
  };
  if (self && edit) return <div className="h-full overflow-y-auto"><Editor u={u} onDone={() => { setEdit(false); load(); }} /></div>;
  return (
    <div className="h-full overflow-y-auto">
      <div className="relative h-28 w-full" style={{ background: u.bannerUrl ? undefined : `linear-gradient(120deg, ${u.accent}, color-mix(in srgb, ${u.accent} 30%, #000))` }}>
        {u.bannerUrl && (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={u.bannerUrl} alt="" className="h-full w-full object-cover" />
        )}
      </div>
      <div className="px-4 pb-4">
        <div className="-mt-9 flex items-end gap-3">
          <div className="rounded-full p-1" style={{ background: "var(--surface)" }}><Avatar user={u} size={72} showPresence /></div>
          <div className="min-w-0 flex-1 pb-1">
            <div className="font-heading truncate text-lg font-bold">{u.displayName}</div>
            <button className="text-muted hover:text-fg text-xs" onClick={() => copyText(`@${u.handle}`, "Nome de usuário copiado!")}>@{u.handle} <Icon name="copy" size={10} className="inline" /></button>
          </div>
        </div>
        <div className="mt-3 flex flex-wrap items-center gap-2 text-xs">
          <span className="chip !text-fg">{AVAILABILITY_LABEL[presence]}</span>
          {u.activity && <span className="chip !text-accent"><Icon name="mic" size={10} /> {u.activity}</span>}
          {u.statusText && <span className="chip !text-fg">💬 {u.statusText}</span>}
          {u.relation === "friend" && <span className="chip !text-emerald-400">Amigo</span>}
        </div>
        {u.bio && <p className="mt-3 whitespace-pre-wrap text-sm leading-relaxed">{u.bio}</p>}
        <div className="text-muted mt-2 text-xs">No SUNNER desde {new Date(u.createdAt).toLocaleDateString("pt-BR", { month: "long", year: "numeric" })}{u.lastSeen && presence === "offline" ? ` · visto ${new Date(u.lastSeen).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" })}` : ""}</div>
        <div className="mt-4 flex flex-wrap gap-2">
          {self ? (
            <button className="btn btn-primary" onClick={() => setEdit(true)}><Icon name="edit" size={14} /> Editar perfil</button>
          ) : (
            <>
              {u.relation === "none" && <button className="btn btn-primary" onClick={() => act(() => api("/friends/request", { body: { userId: u.id } }), "Solicitação enviada.")}><Icon name="userPlus" size={14} /> Adicionar</button>}
              {u.relation === "incoming" && <button className="btn btn-primary" onClick={() => act(() => api(`/friends/${u.id}/accept`, { body: {} }), "Amizade aceita!")}>Aceitar amizade</button>}
              {u.relation === "outgoing" && <button className="btn" onClick={() => act(() => api(`/friends/${u.id}/reject`, { body: {} }), "Solicitação cancelada.")}>Cancelar solicitação</button>}
              {u.relation !== "blocked" && <button className="btn" onClick={async () => { const c = await openDm(u.id); if (c) openApp("chat", { conversationId: c }); }}><Icon name="chat" size={14} /> Mensagem</button>}
              {u.relation !== "blocked" && <button className="btn" onClick={() => startCall(u.id)}><Icon name="phone" size={14} /> Ligar</button>}
              {u.relation !== "blocked" && <button className="btn" onClick={() => setInvite(true)}><Icon name="rooms" size={14} /> Convidar</button>}
              {u.relation === "blocked" ? <button className="btn" onClick={() => act(() => api(`/blocks/${u.id}`, { method: "DELETE" }), "Desbloqueado.")}>Desbloquear</button> : <button className="btn btn-danger" onClick={() => setBlock(true)}><Icon name="ban" size={14} /> Bloquear</button>}
              <button className="btn btn-ghost" onClick={() => setReport(true)}><Icon name="flag" size={14} /> Denunciar</button>
            </>
          )}
        </div>
        {u.decorations.length > 0 && (
          <div className="mt-4 flex gap-1.5">{u.decorations.map((d) => <span key={d} className="chip !text-fg" title={DECORATIONS[d]?.label}>{DECORATIONS[d]?.icon} {DECORATIONS[d]?.label}</span>)}</div>
        )}
        <div className="label mb-2 mt-5">Conquistas · {u.achievements.length}/{Object.keys(ACHIEVEMENTS).length}</div>
        <div className="grid grid-cols-2 gap-2">
          {Object.entries(ACHIEVEMENTS).map(([k, a]) => {
            const has = u.achievements.includes(k);
            return (
              <div key={k} className={cx("bd r-sm flex items-center gap-2 p-2", has ? "bg-accent-soft" : "opacity-40 grayscale")} title={a.desc}>
                <span className="text-xl">{a.icon}</span>
                <div className="min-w-0"><div className="truncate text-xs font-semibold">{a.label}</div><div className="text-muted truncate text-[0.65rem]">{a.desc}</div></div>
              </div>
            );
          })}
        </div>
      </div>
      <InviteToRoomModal open={invite} onClose={() => setInvite(false)} userId={u.id} />
      <ReportModal open={report} onClose={() => setReport(false)} target={{ userId: u.id }} />
      <Confirm open={block} title="Bloquear usuário" text={`${u.displayName} não poderá enviar mensagens, solicitações ou convites.`} danger confirmLabel="Bloquear" onClose={() => setBlock(false)} onConfirm={() => act(() => api("/blocks", { body: { userId: u.id } }), "Usuário bloqueado.")} />
    </div>
  );
}
