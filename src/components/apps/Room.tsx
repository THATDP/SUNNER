"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "@/lib/api";
import { app, fail, joinRoom, openApp, openDm, refreshConversations, refreshRooms, toast } from "@/lib/app-state";
import { QUICK_REACTIONS, ROOM_KIND_LABEL } from "@/lib/constants";
import { setPrefs, usePrefs } from "@/lib/prefs";
import { bus } from "@/lib/store";
import { joinVoice, leaveVoice, setUserVolume, startScreen, stopScreen, toggleDeafen, toggleMute, voiceStore } from "@/lib/voice";
import type { Room, RoomMember, UserLite } from "@/lib/types";
import { Avatar, Confirm, Dropdown, Empty, Icon, Segmented, Slider, Spinner, Tabs, Toggle, cx } from "../ui";
import { InviteFriendsModal, ReportModal, copyText, inviteLink, leaveRoomFlow, pickAndUploadImage, type AppProps } from "../shared";
import { ChatThread } from "./Chats";
import { ActivityHub } from "./Activities";

interface Data {
  room: Room;
  members: RoomMember[];
  banned: UserLite[];
}

function ScreenTile({ userId, stream, name, self }: { userId: string; stream: MediaStream; name: string; self: boolean }) {
  const ref = useRef<HTMLVideoElement>(null);
  const deaf = voiceStore.use((s) => s.deafened);
  const [vol, setVol] = useState(100);
  useEffect(() => {
    if (ref.current) ref.current.srcObject = stream;
  }, [stream]);
  useEffect(() => {
    if (ref.current) ref.current.volume = vol / 100;
  }, [vol]);
  return (
    <div className="bd r relative overflow-hidden bg-black" data-user={userId}>
      <video ref={ref} autoPlay playsInline muted={self || deaf} className="max-h-[50vh] w-full object-contain" />
      <div className="absolute inset-x-0 top-0 flex items-center gap-2 bg-gradient-to-b from-black/70 to-transparent px-3 py-2 text-xs text-white">
        <span className="h-2 w-2 animate-pulse rounded-full bg-red-500" /> {self ? "Você está transmitindo" : `${name} está transmitindo`}
      </div>
      <div className="absolute inset-x-0 bottom-0 flex items-center gap-3 bg-gradient-to-t from-black/70 to-transparent px-3 py-2">
        {!self && (
          <div className="flex w-36 items-center gap-2 text-white">
            <Icon name="speaker" size={14} />
            <input type="range" min={0} max={100} value={vol} onChange={(e) => setVol(Number(e.target.value))} aria-label="Volume da transmissão" />
          </div>
        )}
        <div className="flex-1" />
        <button className="btn !border-white/30 !bg-black/40 !py-1 !text-white" onClick={() => ref.current?.requestFullscreen?.()} aria-label="Tela cheia">
          <Icon name="fullscreen" size={14} /> Tela cheia
        </button>
        {self && (
          <button className="btn btn-danger !py-1" onClick={() => stopScreen()}>
            Parar
          </button>
        )}
      </div>
    </div>
  );
}

function VoicePanel({ room, members }: { room: Room; members: RoomMember[] }) {
  const v = voiceStore.use((s) => s);
  const me = app.use((s) => s.me)!;
  const parts = app.use((s) => s.voice[room.id]);
  const prefs = usePrefs();
  const [fx, setFx] = useState<{ id: number; emoji: string; x: number }[]>([]);
  const inThis = v.roomId === room.id;
  const [busy, setBusy] = useState(false);
  const byId = new Map(members.map((m) => [m.user.id, m]));
  const list = parts ?? [];
  const sharing = Object.entries(v.screens);

  useEffect(
    () =>
      bus.on<{ conversationId: string; emoji: string }>("reaction", (e) => {
        if (e.conversationId !== room.conversationId) return;
        const id = Math.random();
        setFx((l) => [...l.slice(-12), { id, emoji: e.emoji, x: 10 + Math.random() * 80 }]);
        setTimeout(() => setFx((l) => l.filter((x) => x.id !== id)), 2200);
      }),
    [room.conversationId],
  );

  return (
    <div className="relative flex h-full min-h-0 flex-col overflow-y-auto p-3">
      {fx.map((f) => (
        <span key={f.id} className="pointer-events-none absolute bottom-16 z-20 text-3xl" style={{ left: `${f.x}%`, animation: "float-up 2.2s ease-out forwards" }}>
          {f.emoji}
        </span>
      ))}
      {room.kind === "text" && <Empty icon="chat" title="Sala apenas de texto" desc="O dono pode mudar o tipo da sala para habilitar voz." />}
      {room.kind !== "text" && (
        <>
          {!inThis ? (
            <div className="bd r bg-accent-soft mb-3 flex flex-col items-center gap-2 p-5 text-center">
              <Icon name="mic" size={26} className="text-accent" />
              <div className="font-heading text-sm font-semibold">{list.length ? `${list.length} pessoa(s) na voz` : "Ninguém na voz agora"}</div>
              <p className="text-muted max-w-sm text-xs">O áudio vai direto entre os navegadores (WebRTC). Seu navegador pedirá permissão para usar o microfone.</p>
              <button className="btn btn-primary" disabled={busy} onClick={async () => { setBusy(true); await joinVoice(room.id); setBusy(false); }}>
                {busy ? <Spinner size={14} /> : <><Icon name="phone" size={15} /> Entrar na voz</>}
              </button>
              {v.roomId && <p className="text-xs text-amber-400">Você está em outra sala de voz; entrar aqui sai de lá.</p>}
            </div>
          ) : (
            <div className="bd r mb-3 flex flex-wrap items-center gap-2 bg-surface2/60 p-2">
              <span className={cx("chip", v.status === "connected" ? "!text-emerald-400" : "!text-amber-400")}>{v.status === "connected" ? "Conectado" : v.status === "reconnecting" ? "Reconectando…" : "Conectando…"}</span>
              {!v.turn && <span className="chip" title="Sem servidor TURN configurado: redes restritivas (NAT simétrico/firewall) podem não conectar.">só STUN</span>}
              <div className="flex-1" />
              <button className={cx("btn", v.muted && "btn-danger")} onClick={() => toggleMute()} disabled={v.forcedMute} title={v.forcedMute ? "Silenciado por um moderador" : "Ctrl+Shift+M"}>
                <Icon name={v.muted ? "micOff" : "mic"} size={15} /> {v.muted ? "Mudo" : "Mic"}
              </button>
              <button className={cx("btn", v.deafened && "btn-danger")} onClick={() => toggleDeafen()}><Icon name="headphones" size={15} /> {v.deafened ? "Surdo" : "Áudio"}</button>
              <button className={cx("btn", v.screenSharing && "btn-primary")} onClick={() => (v.screenSharing ? stopScreen() : startScreen())}>
                <Icon name="screen" size={15} /> {v.screenSharing ? "Parar tela" : "Compartilhar tela"}
              </button>
              <button className="btn btn-danger" onClick={() => leaveVoice()}><Icon name="logout" size={15} /> Sair</button>
              <div className="flex w-full flex-wrap items-center gap-3 pt-1 text-xs">
                <Segmented value={prefs.voiceMode} onChange={(m) => setPrefs({ voiceMode: m })} options={[{ value: "open", label: "Aberto" }, { value: "vad", label: "Voz" }, { value: "ptt", label: "Push-to-talk" }]} />
                {prefs.voiceMode === "ptt" && <span className={cx("chip", v.pttActive && "!bg-accent-grad !text-accentfg")}>Segure {String(prefs.shortcuts.ptt ?? "KeyV").replace("Key", "")} para falar</span>}
                {prefs.voiceMode === "vad" && <div className="flex w-44 items-center gap-2"><span className="text-muted">Sens.</span><Slider value={prefs.sensitivity} onChange={(n) => setPrefs({ sensitivity: n })} /></div>}
                {v.listenOnly && <span className="chip !text-amber-400">somente ouvindo (sem microfone)</span>}
              </div>
            </div>
          )}
          {sharing.length > 0 && (
            <div className="mb-3 grid gap-2">
              {sharing.map(([uid, stream]) => (
                <ScreenTile key={uid} userId={uid} stream={stream} self={uid === me.id} name={byId.get(uid)?.user.displayName ?? "Alguém"} />
              ))}
            </div>
          )}
          <div className="label mb-2">Na voz ({list.length})</div>
          <div className="grid grid-cols-[repeat(auto-fill,minmax(130px,1fr))] gap-2">
            {list.map((p) => {
              const u = p.userId === me.id ? me : byId.get(p.userId)?.user;
              if (!u) return null;
              const self = p.userId === me.id;
              const speaking = !!v.speaking[p.userId];
              return (
                <div key={p.userId} className="bd r relative flex flex-col items-center gap-2 bg-surface2/50 p-3">
                  <Avatar user={u} size={52} speaking={speaking && inThis} />
                  <div className="max-w-full truncate text-xs font-medium">{u.displayName}{self && " (você)"}</div>
                  <div className="text-muted flex items-center gap-1.5">
                    {p.muted && <Icon name="micOff" size={13} className="text-red-400" />}
                    {p.deafened && <Icon name="headphones" size={13} className="text-red-400" />}
                    {p.screen && <Icon name="screen" size={13} className="text-accent" />}
                    {inThis && !self && <span className="text-[0.6rem]">{v.peers[p.userId] === "connected" || v.peers[p.userId] === "completed" ? "●" : "…"}</span>}
                  </div>
                  {inThis && !self && (
                    <div className="flex w-full items-center gap-1.5" title="Volume individual">
                      <Icon name="speaker" size={12} className="text-muted" />
                      <input type="range" min={0} max={100} value={prefs.userVolumes[p.userId] ?? 100} onChange={(e) => setUserVolume(p.userId, Number(e.target.value))} aria-label={`Volume de ${u.displayName}`} />
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </>
      )}
      <div className="mt-4 flex flex-wrap items-center gap-1.5">
        <span className="label mr-1">Reações</span>
        {QUICK_REACTIONS.map((e) => (
          <button key={e} className="btn btn-ghost btn-icon text-lg" onClick={() => api(`/rooms/${room.id}/react`, { body: { emoji: e } }).catch(fail)} aria-label={`Reagir com ${e}`}>{e}</button>
        ))}
        <button className="btn ml-auto" onClick={() => openApp("sounds", { conversationId: room.conversationId ?? "" })}><Icon name="speaker" size={14} /> Soundboard</button>
      </div>
    </div>
  );
}

function MembersPanel({ room, members, banned, refresh }: Data & { refresh: () => void }) {
  const me = app.use((s) => s.me)!;
  const speaking = voiceStore.use((s) => s.speaking);
  const myRole = room.role;
  const isMod = myRole === "owner" || myRole === "mod";
  const [report, setReport] = useState<string | null>(null);
  const call = async (path: string, body: unknown) => {
    try {
      await api(`/rooms/${room.id}${path}`, { body });
      refresh();
    } catch (e) {
      fail(e);
    }
  };
  return (
    <div className="h-full overflow-y-auto p-2">
      {members.map((m) => {
        const target = m.user.id;
        const canAct = isMod && target !== me.id && m.role !== "owner" && (myRole === "owner" || m.role !== "mod");
        return (
          <div key={target} className="row">
            <Avatar user={m.user} size={34} showPresence speaking={!!speaking[target]} />
            <button className="min-w-0 flex-1 text-left" onClick={() => openApp("profile", { userId: target })}>
              <div className="flex items-center gap-1.5 text-sm font-medium">
                <span className="truncate">{m.user.displayName}</span>
                {m.role === "owner" && <Icon name="crown" size={13} className="text-accent" />}
                {m.role === "mod" && <Icon name="shield" size={13} className="text-accent" />}
                {m.mutedByMod && <Icon name="micOff" size={12} className="text-red-400" />}
                {m.inVoice && <Icon name="mic" size={12} className="text-emerald-400" />}
              </div>
              <div className="text-muted truncate text-xs">@{m.user.handle}{m.role !== "member" && ` · ${m.role === "owner" ? "dono" : "moderador"}`}</div>
            </button>
            <Dropdown
              trigger={<Icon name="more" size={16} />}
              items={[
                { label: "Ver perfil", icon: "user", onClick: () => openApp("profile", { userId: target }) },
                { label: "Mensagem privada", icon: "chat", hidden: target === me.id, onClick: async () => { const id = await openDm(target); if (id) openApp("chat", { conversationId: id }); } },
                { label: m.mutedByMod ? "Remover silêncio" : "Silenciar (texto e voz)", icon: "micOff", hidden: !canAct, onClick: () => call("/mute", { userId: target, muted: !m.mutedByMod }) },
                { label: m.role === "mod" ? "Remover moderação" : "Tornar moderador", icon: "shield", hidden: !(myRole === "owner" && target !== me.id), onClick: () => call("/role", { userId: target, role: m.role === "mod" ? "member" : "mod" }) },
                { label: "Transferir propriedade", icon: "crown", hidden: !(myRole === "owner" && target !== me.id), onClick: () => window.confirm(`Transferir a sala para ${m.user.displayName}?`) && call("/transfer", { userId: target }) },
                { label: "Remover da sala", icon: "logout", danger: true, hidden: !canAct, onClick: () => call("/kick", { userId: target }) },
                { label: "Banir", icon: "ban", danger: true, hidden: !canAct, onClick: () => call("/kick", { userId: target, ban: true }) },
                { label: "Denunciar", icon: "flag", hidden: target === me.id, onClick: () => setReport(target) },
              ]}
            />
          </div>
        );
      })}
      {banned.length > 0 && (
        <>
          <div className="label px-2 pb-1 pt-4">Banidos</div>
          {banned.map((u) => (
            <div key={u.id} className="row">
              <Avatar user={u} size={28} />
              <span className="flex-1 truncate text-sm">{u.displayName}</span>
              <button className="btn" onClick={() => call("/unban", { userId: u.id })}>Desbanir</button>
            </div>
          ))}
        </>
      )}
      <ReportModal open={!!report} onClose={() => setReport(null)} target={{ userId: report ?? undefined, roomId: room.id }} />
    </div>
  );
}

function SettingsPanel({ room, refresh }: { room: Room; refresh: () => void }) {
  const conv = app.use((s) => (room.conversationId ? s.conversations[room.conversationId] : undefined));
  const isOwner = room.role === "owner";
  const isMod = isOwner || room.role === "mod";
  const [f, setF] = useState({ name: room.name, description: room.description, kind: room.kind, privacy: room.privacy, maxMembers: room.maxMembers, color: room.color, imageUrl: room.imageUrl ?? "" });
  const [confirm, setConfirm] = useState<null | "delete" | "leave">(null);
  const [invite, setInvite] = useState(false);
  const patch = async (body: unknown, ok?: string) => {
    try {
      await api(`/rooms/${room.id}`, { method: "PATCH", body });
      await refreshRooms();
      refresh();
      if (ok) toast({ kind: "success", title: ok }, 2000);
    } catch (e) {
      fail(e);
    }
  };
  return (
    <div className="h-full space-y-5 overflow-y-auto p-4">
      <section>
        <div className="label mb-2">Convite</div>
        <div className="flex gap-2">
          <input className="input" readOnly value={room.inviteCode ? inviteLink(room.inviteCode) : "—"} onFocus={(e) => e.target.select()} aria-label="Link de convite" />
          <button className="btn" onClick={() => room.inviteCode && copyText(inviteLink(room.inviteCode), "Link copiado!")}><Icon name="link" size={15} /> Copiar</button>
        </div>
        <div className="mt-2 flex flex-wrap gap-2">
          <button className="btn" onClick={() => setInvite(true)}><Icon name="userPlus" size={15} /> Convidar amigos</button>
          {isMod && <button className="btn" onClick={() => api(`/rooms/${room.id}/regenerate-invite`, { body: {} }).then(() => { toast({ kind: "success", title: "Novo link gerado; o anterior não funciona mais." }); refresh(); }).catch(fail)}><Icon name="refresh" size={15} /> Gerar novo link</button>}
        </div>
      </section>
      {isMod && (
        <section className="flex items-center justify-between gap-3">
          <div><div className="text-sm font-medium">Bloquear novas entradas</div><div className="text-muted text-xs">Ninguém novo consegue entrar, nem com convite.</div></div>
          <Toggle checked={room.locked} onChange={(v) => patch({ locked: v })} label="Bloquear entradas" />
        </section>
      )}
      <section className="flex items-center justify-between gap-3">
        <div><div className="text-sm font-medium">Silenciar notificações da sala</div><div className="text-muted text-xs">Só para você.</div></div>
        <Toggle checked={!!conv?.muted} onChange={(v) => room.conversationId && api(`/conversations/${room.conversationId}/member`, { method: "PATCH", body: { muted: v } }).catch(fail)} label="Silenciar sala" />
      </section>
      {isOwner ? (
        <section className="space-y-3">
          <div className="label">Configurações da sala (proprietário)</div>
          <input className="input" value={f.name} maxLength={40} onChange={(e) => setF({ ...f, name: e.target.value })} aria-label="Nome" />
          <textarea className="input" rows={2} value={f.description} maxLength={300} onChange={(e) => setF({ ...f, description: e.target.value })} aria-label="Descrição" />
          <Segmented value={f.kind} onChange={(v) => setF({ ...f, kind: v })} options={[{ value: "social", label: "Social" }, { value: "text", label: "Só texto" }, { value: "voice", label: "Voz" }]} />
          <Segmented value={f.privacy} onChange={(v) => setF({ ...f, privacy: v })} options={[{ value: "public", label: "Pública" }, { value: "private", label: "Privada" }]} />
          <div className="flex items-center gap-4">
            <label className="text-xs">Limite<input type="number" className="input mt-1 w-24" min={2} max={100} value={f.maxMembers} onChange={(e) => setF({ ...f, maxMembers: Number(e.target.value) })} /></label>
            <label className="text-xs">Cor<div className="mt-1"><input type="color" value={f.color} onChange={(e) => setF({ ...f, color: e.target.value })} /></div></label>
            <label className="btn mt-4 cursor-pointer"><Icon name="image" size={15} /> Imagem<input type="file" accept="image/*" className="hidden" onChange={async (e) => { const fl = e.target.files?.[0]; if (fl) { const u = await pickAndUploadImage(fl); if (u) setF((x) => ({ ...x, imageUrl: u })); } }} /></label>
            {f.imageUrl && <button className="btn btn-ghost text-xs" onClick={() => setF({ ...f, imageUrl: "" })}>remover imagem</button>}
          </div>
          <button className="btn btn-primary" onClick={() => patch({ ...f, imageUrl: f.imageUrl || null }, "Sala atualizada.")}>Salvar alterações</button>
        </section>
      ) : (
        <p className="text-muted text-xs">Somente o proprietário altera nome, tipo, privacidade e limite. Moderadores podem silenciar, remover participantes, fixar mensagens e bloquear entradas.</p>
      )}
      <section className="border-line flex flex-wrap gap-2 border-t pt-4">
        <button className="btn btn-danger" onClick={() => setConfirm("leave")}><Icon name="logout" size={15} /> Sair da sala</button>
        {isOwner && <button className="btn btn-danger" onClick={() => setConfirm("delete")}><Icon name="trash" size={15} /> Excluir sala</button>}
      </section>
      <InviteFriendsModal open={invite} onClose={() => setInvite(false)} room={room} />
      <Confirm open={confirm === "leave"} title="Sair da sala" text="Você sairá da sala e do histórico dela." danger confirmLabel="Sair" onClose={() => setConfirm(null)} onConfirm={() => leaveRoomFlow(room)} />
      <Confirm open={confirm === "delete"} title="Excluir sala" text="A sala e todas as suas mensagens serão apagadas para todos. Isso não pode ser desfeito." danger confirmLabel="Excluir" onClose={() => setConfirm(null)} onConfirm={() => api(`/rooms/${room.id}`, { method: "DELETE" }).catch(fail)} />
    </div>
  );
}

export default function RoomApp({ params, winId }: AppProps) {
  const roomId = params.roomId;
  const stored = app.use((s) => s.rooms[roomId]);
  const [data, setData] = useState<Data | null>(null);
  const [preview, setPreview] = useState<Room | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [tab, setTab] = useState<string | null>(null);
  const [invite, setInvite] = useState(false);
  const inVoiceCount = app.use((s) => s.voice[roomId]?.length ?? 0);

  const load = useCallback(async () => {
    try {
      const d = await api(`/rooms/${roomId}`);
      setData(d);
      setErr(null);
      if (!d.room.role) setPreview(d.room);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Erro");
    }
  }, [roomId]);
  useEffect(() => {
    void load();
    const a = bus.on<string>("room:changed", (id) => id === roomId && void load());
    const b = bus.on<string>("room:removed", (id) => id === roomId && setErr("Esta sala não está mais disponível para você."));
    return () => {
      a();
      b();
    };
  }, [load, roomId]);
  useEffect(() => {
    if (stored && !data) void load();
  }, [stored, data, load]);
  void winId;

  const room = stored ?? data?.room ?? null;
  const defaultTab = room?.kind === "voice" ? "voice" : "chat";
  const cur = tab ?? defaultTab;

  if (err && !stored) return <Empty icon="rooms" title={err} desc="A sala pode ter sido removida ou expirado." />;
  if (!room) return <div className="text-muted flex h-full items-center justify-center"><Spinner /></div>;
  if (!room.role)
    return (
      <div className="flex h-full flex-col items-center justify-center gap-3 p-6 text-center">
        <div className="flex h-16 w-16 items-center justify-center rounded-2xl text-2xl font-bold" style={{ background: `${room.color}33`, color: room.color }}>{room.name.charAt(0)}</div>
        <div className="font-heading text-lg font-semibold">{room.name}</div>
        <p className="text-muted max-w-sm text-sm">{room.description || "Sem descrição."}</p>
        <div className="flex gap-1.5"><span className="chip">{ROOM_KIND_LABEL[room.kind]}</span><span className="chip">{room.memberCount}/{room.maxMembers}</span>{room.locked && <span className="chip">fechada</span>}</div>
        <button className="btn btn-primary" disabled={room.locked || (room.privacy === "private" && !preview?.inviteCode)} onClick={async () => { if (await joinRoom({ roomId: room.id }, false)) void load(); }}>Entrar na sala</button>
        {room.privacy === "private" && <p className="text-muted text-xs">Sala privada: use um link de convite.</p>}
      </div>
    );

  const members = data?.members ?? [];
  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="border-line flex items-center gap-3 border-b px-3 py-2" style={{ background: `linear-gradient(90deg, ${room.color}22, transparent)` }}>
        <div className="flex h-9 w-9 shrink-0 items-center justify-center overflow-hidden rounded-xl font-heading font-bold" style={{ background: `${room.color}33`, color: room.color }}>
          {room.imageUrl ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={room.imageUrl} alt="" className="h-full w-full object-cover" />
          ) : (
            room.name.charAt(0).toUpperCase()
          )}
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5">
            <span className="font-heading truncate text-sm font-semibold">{room.name}</span>
            {room.privacy === "private" && <Icon name="lock" size={12} className="text-muted" />}
            {room.locked && <span className="chip">fechada</span>}
            {room.temporary && room.expiresAt && <span className="chip" title={`Expira em ${new Date(room.expiresAt).toLocaleString("pt-BR")}`}>temporária</span>}
          </div>
          <div className="text-muted truncate text-xs">{ROOM_KIND_LABEL[room.kind]} · {room.onlineCount} online · {room.memberCount}/{room.maxMembers}{room.description ? ` · ${room.description}` : ""}</div>
        </div>
        <button className="btn" onClick={() => setInvite(true)}><Icon name="userPlus" size={15} /><span className="hidden sm:inline">Convidar</span></button>
      </div>
      <Tabs
        value={cur}
        onChange={setTab}
        tabs={[
          { id: "chat", label: "Chat" },
          { id: "voice", label: "Voz", badge: inVoiceCount || undefined },
          { id: "activities", label: "Atividades" },
          { id: "members", label: `Membros · ${room.memberCount}` },
          { id: "settings", label: "Sala" },
        ]}
      />
      <div className="min-h-0 flex-1">
        {cur === "chat" && room.conversationId && <ChatThread key={room.conversationId} conversationId={room.conversationId} embedded mentionUsers={members.map((m) => m.user)} roomRole={room.role} />}
        {cur === "voice" && <VoicePanel room={room} members={members} />}
        {cur === "activities" && room.conversationId && <ActivityHub conversationId={room.conversationId} />}
        {cur === "members" && <MembersPanel room={room} members={members} banned={data?.banned ?? []} refresh={load} />}
        {cur === "settings" && <SettingsPanel room={room} refresh={load} />}
      </div>
      <InviteFriendsModal open={invite} onClose={() => setInvite(false)} room={room} />
    </div>
  );
}
void refreshConversations;
