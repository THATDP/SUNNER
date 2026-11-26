"use client";
import { useCallback, useEffect, useState } from "react";
import { api } from "@/lib/api";
import { app, fail, joinRoom, openApp, refreshConversations, refreshRooms, toast } from "@/lib/app-state";
import { ROOM_KIND_LABEL } from "@/lib/constants";
import type { Room } from "@/lib/types";
import { Confirm, Empty, Icon, Segmented, Spinner, Tabs, cx } from "../ui";
import { pickAndUploadImage, type AppProps } from "../shared";

export function RoomCard({ r, onOpen }: { r: Room; onOpen: () => void }) {
  return (
    <div className="bd r anim-fade flex items-center gap-3 bg-surface2/50 p-3">
      <div className="flex h-11 w-11 shrink-0 items-center justify-center overflow-hidden rounded-xl font-heading font-bold" style={{ background: `${r.color}33`, color: r.color, border: `1px solid ${r.color}66` }}>
        {r.imageUrl ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={r.imageUrl} alt="" className="h-full w-full object-cover" />
        ) : (
          r.name.charAt(0).toUpperCase()
        )}
      </div>
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-1.5">
          <span className="font-heading truncate text-sm font-semibold">{r.name}</span>
          {r.privacy === "private" && <Icon name="lock" size={12} className="text-muted" />}
          {r.locked && <span className="chip">fechada</span>}
        </div>
        <div className="text-muted truncate text-xs">{r.description || `#${r.id}`}</div>
        <div className="mt-1 flex flex-wrap gap-1">
          <span className="chip">{ROOM_KIND_LABEL[r.kind]}</span>
          <span className="chip"><Icon name="users" size={10} /> {r.memberCount}/{r.maxMembers}</span>
          {r.onlineCount > 0 && <span className="chip !text-emerald-400">{r.onlineCount} online</span>}
          {r.voiceCount > 0 && <span className="chip !text-accent"><Icon name="mic" size={10} /> {r.voiceCount} na voz</span>}
          {r.temporary && <span className="chip">temporária</span>}
        </div>
      </div>
      <button className="btn btn-primary" onClick={onOpen}>{r.role ? "Abrir" : "Entrar"}</button>
    </div>
  );
}

export default function Rooms({ params }: AppProps) {
  const rooms = app.use((s) => s.rooms);
  const [tab, setTab] = useState(params.tab ?? "mine");
  useEffect(() => {
    if (params.tab) setTab(params.tab);
  }, [params.tab]);

  const [disc, setDisc] = useState<Room[] | null>(null);
  const [q, setQ] = useState("");
  const loadDisc = useCallback(() => api(`/rooms/discover?q=${encodeURIComponent(q)}`).then((d) => setDisc(d.rooms)).catch(fail), [q]);
  useEffect(() => {
    if (tab !== "discover") return;
    const t = setTimeout(loadDisc, q ? 300 : 0);
    return () => clearTimeout(t);
  }, [tab, q, loadDisc]);

  const [code, setCode] = useState("");
  const [f, setF] = useState({ name: "", description: "", kind: "social", privacy: "public", temporary: false, durationHours: 6, maxMembers: 25, color: "#f9a826", imageUrl: "" });
  const [busy, setBusy] = useState(false);
  const [leaveTarget, setLeaveTarget] = useState<Room | null>(null);
  const mine = Object.values(rooms).sort((a, b) => b.createdAt.localeCompare(a.createdAt));

  const create = async () => {
    setBusy(true);
    try {
      const d = await api("/rooms", { body: { ...f, imageUrl: f.imageUrl || undefined } });
      await refreshRooms();
      await refreshConversations();
      toast({ kind: "success", title: `Sala “${d.room.name}” criada!` });
      setF({ ...f, name: "", description: "", imageUrl: "" });
      setTab("mine");
      openApp("room", { roomId: d.room.id });
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
    }
  };
  const joinByCode = async () => {
    let c = code.trim();
    try {
      c = new URL(c).searchParams.get("invite") ?? c;
    } catch {}
    if (!c) return;
    const r = await joinRoom({ code: c });
    if (r) setCode("");
  };

  return (
    <div className="flex h-full flex-col">
      <Tabs value={tab} onChange={setTab} tabs={[{ id: "mine", label: `Minhas salas${mine.length ? ` · ${mine.length}` : ""}` }, { id: "discover", label: "Descobrir" }, { id: "join", label: "Entrar" }, { id: "create", label: "Criar" }]} />
      <div className="min-h-0 flex-1 overflow-y-auto p-3">
        {tab === "mine" && (
          <div className="space-y-2">
            {mine.length === 0 && (
              <Empty icon="rooms" title="Você ainda não está em nenhuma sala" desc="Crie uma sala para reunir amigos ou descubra salas públicas.">
                <div className="mt-2 flex gap-2">
                  <button className="btn btn-primary" onClick={() => setTab("create")}>Criar sala</button>
                  <button className="btn" onClick={() => setTab("discover")}>Descobrir</button>
                </div>
              </Empty>
            )}
            {mine.map((r) => (
              <div key={r.id} className="relative">
                <RoomCard r={r} onOpen={() => openApp("room", { roomId: r.id })} />
                <button className="btn btn-ghost btn-icon absolute right-1 top-1 !p-1 opacity-60 hover:opacity-100" aria-label={`Sair de ${r.name}`} title="Sair da sala" onClick={() => setLeaveTarget(r)}>
                  <Icon name="logout" size={13} />
                </button>
              </div>
            ))}
          </div>
        )}
        {tab === "discover" && (
          <div className="space-y-2">
            <input className="input" placeholder="Buscar salas públicas por nome…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Buscar salas" />
            {!disc && <div className="text-muted flex justify-center p-6"><Spinner /></div>}
            {disc?.length === 0 && <Empty icon="globe" title="Nenhuma sala pública encontrada" desc="Seja o primeiro: crie uma sala pública e convide pessoas." />}
            {disc?.map((r) => (
              <RoomCard key={r.id} r={r} onOpen={() => (r.role ? openApp("room", { roomId: r.id }) : void joinRoom({ roomId: r.id }))} />
            ))}
          </div>
        )}
        {tab === "join" && (
          <div className="space-y-3">
            <p className="text-muted text-sm">Cole um link de convite (ou apenas o código) para entrar em uma sala, inclusive privadas.</p>
            <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); void joinByCode(); }}>
              <input className="input" placeholder="https://…/?invite=CÓDIGO" value={code} onChange={(e) => setCode(e.target.value)} aria-label="Código de convite" />
              <button className="btn btn-primary" disabled={!code.trim()}>Entrar</button>
            </form>
          </div>
        )}
        {tab === "create" && (
          <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); void create(); }}>
            <label className="block"><span className="label">Nome</span><input className="input mt-1" value={f.name} maxLength={40} onChange={(e) => setF({ ...f, name: e.target.value })} placeholder="Noite de jogos" required minLength={2} /></label>
            <label className="block"><span className="label">Descrição</span><textarea className="input mt-1" rows={2} maxLength={300} value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} placeholder="Sobre o que é a sala?" /></label>
            <div>
              <span className="label">Tipo</span>
              <div className="mt-1"><Segmented value={f.kind} onChange={(v) => setF({ ...f, kind: v })} options={[{ value: "social", label: "Social (texto + voz)" }, { value: "text", label: "Só texto" }, { value: "voice", label: "Voz" }]} /></div>
            </div>
            <div>
              <span className="label">Privacidade</span>
              <div className="mt-1"><Segmented value={f.privacy} onChange={(v) => setF({ ...f, privacy: v })} options={[{ value: "public", label: "Pública (aparece em Descobrir)" }, { value: "private", label: "Privada (só por convite)" }]} /></div>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <label className="block"><span className="label">Limite de participantes</span><input type="number" min={2} max={100} className="input mt-1" value={f.maxMembers} onChange={(e) => setF({ ...f, maxMembers: Number(e.target.value) })} /></label>
              <label className="block"><span className="label">Cor</span><div className="mt-1"><input type="color" value={f.color} onChange={(e) => setF({ ...f, color: e.target.value })} /></div></label>
            </div>
            <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={f.temporary} onChange={(e) => setF({ ...f, temporary: e.target.checked })} /> Sala temporária (é apagada automaticamente)</label>
            {f.temporary && (
              <select className="input" value={f.durationHours} onChange={(e) => setF({ ...f, durationHours: Number(e.target.value) })} aria-label="Duração">
                {[1, 3, 6, 12, 24, 72].map((h) => <option key={h} value={h}>{h} hora(s)</option>)}
              </select>
            )}
            <div className="flex items-center gap-3">
              <label className="btn cursor-pointer">
                <Icon name="image" size={15} /> Imagem da sala
                <input type="file" accept="image/*" className="hidden" onChange={async (e) => { const fl = e.target.files?.[0]; if (fl) { const u = await pickAndUploadImage(fl); if (u) setF((x) => ({ ...x, imageUrl: u })); } }} />
              </label>
              {f.imageUrl && <span className="text-xs text-emerald-400">✓ imagem enviada</span>}
            </div>
            <button className={cx("btn btn-primary w-full")} disabled={busy || f.name.trim().length < 2}>{busy ? <Spinner size={14} /> : "Criar sala"}</button>
          </form>
        )}
      </div>
      <Confirm open={!!leaveTarget} title="Sair da sala" text={`Deseja sair de “${leaveTarget?.name}”?${leaveTarget?.role === "owner" ? " Como proprietário, a propriedade passará para outro participante (ou a sala será encerrada se estiver vazia)." : ""}`} confirmLabel="Sair" danger onClose={() => setLeaveTarget(null)} onConfirm={async () => { try { await api(`/rooms/${leaveTarget!.id}/leave`, { body: {} }); await refreshRooms(); await refreshConversations(); } catch (e) { fail(e); } }} />
    </div>
  );
}
