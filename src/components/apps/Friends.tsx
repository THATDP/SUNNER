"use client";
import { useEffect, useMemo, useState } from "react";
import { api } from "@/lib/api";
import { app, fail, openApp, openDm, refreshFriends, refreshMe, toast, usePresence } from "@/lib/app-state";
import { AVAILABILITY_LABEL } from "@/lib/constants";
import type { FriendEntry, PublicUser } from "@/lib/types";
import { Avatar, Confirm, Dropdown, Empty, Icon, Spinner, Tabs, cx } from "../ui";
import { InviteToRoomModal, ReportModal, startCall, type AppProps } from "../shared";

async function act(fn: () => Promise<unknown>, ok?: string) {
  try {
    await fn();
    if (ok) toast({ kind: "success", title: ok }, 2500);
  } catch (e) {
    fail(e);
  }
}

function FriendRow({ f }: { f: FriendEntry }) {
  const u = f.user;
  const presence = usePresence(u);
  const live = app.use((s) => s.presence[u.id]);
  const muted = app.use((s) => s.me?.settings.mutedUsers.includes(u.id) ?? false);
  const [invite, setInvite] = useState(false);
  const [confirm, setConfirm] = useState<null | "remove" | "block">(null);
  const [report, setReport] = useState(false);
  const status = live?.activity ?? u.activity ?? (live?.statusText ?? u.statusText) ?? "";
  const toggleMute = async () => {
    const cur = app.get().me?.settings.mutedUsers ?? [];
    await act(async () => {
      await api("/me/settings", { method: "PATCH", body: { mutedUsers: muted ? cur.filter((x) => x !== u.id) : [...cur, u.id] } });
      await refreshMe();
    }, muted ? "Notificações reativadas." : "Usuário silenciado.");
  };
  return (
    <div className="row group" onDoubleClick={async () => { const id = await openDm(u.id); if (id) openApp("chat", { conversationId: id }); }}>
      <Avatar user={u} size={38} showPresence />
      <button className="min-w-0 flex-1 text-left" onClick={() => openApp("profile", { userId: u.id })}>
        <div className="flex items-center gap-1.5 text-sm font-medium">
          <span className="truncate">{u.displayName}</span>
          {f.favorite && <Icon name="star" size={12} className="text-accent fill-current" />}
          {muted && <Icon name="bellOff" size={12} className="text-muted" />}
        </div>
        <div className="text-muted truncate text-xs">{status || AVAILABILITY_LABEL[presence]}</div>
      </button>
      <button className="btn btn-ghost btn-icon" aria-label="Enviar mensagem" title="Mensagem" onClick={async () => { const id = await openDm(u.id); if (id) openApp("chat", { conversationId: id }); }}>
        <Icon name="chat" size={16} />
      </button>
      <Dropdown
        trigger={<Icon name="more" size={16} />}
        items={[
          { label: "Ver perfil", icon: "user", onClick: () => openApp("profile", { userId: u.id }) },
          { label: "Ligar (voz)", icon: "phone", onClick: () => startCall(u.id) },
          { label: "Convidar para sala", icon: "rooms", onClick: () => setInvite(true) },
          { label: f.favorite ? "Remover dos favoritos" : "Favoritar", icon: "star", onClick: () => act(() => api(`/friends/${u.id}/favorite`, { body: { value: !f.favorite } })) },
          { label: muted ? "Reativar notificações" : "Silenciar notificações", icon: "bellOff", onClick: toggleMute },
          { label: "Denunciar", icon: "flag", onClick: () => setReport(true) },
          { label: "Remover amigo", icon: "trash", danger: true, onClick: () => setConfirm("remove") },
          { label: "Bloquear", icon: "ban", danger: true, onClick: () => setConfirm("block") },
        ]}
      />
      <InviteToRoomModal open={invite} onClose={() => setInvite(false)} userId={u.id} />
      <ReportModal open={report} onClose={() => setReport(false)} target={{ userId: u.id }} />
      <Confirm open={confirm === "remove"} title="Remover amigo" text={`Remover ${u.displayName} da sua lista de amigos?`} danger confirmLabel="Remover" onClose={() => setConfirm(null)} onConfirm={() => act(() => api(`/friends/${u.id}`, { method: "DELETE" }))} />
      <Confirm open={confirm === "block"} title="Bloquear usuário" text={`${u.displayName} não poderá enviar mensagens, solicitações ou convites, e a amizade será desfeita.`} danger confirmLabel="Bloquear" onClose={() => setConfirm(null)} onConfirm={() => act(() => api("/blocks", { body: { userId: u.id } }), "Usuário bloqueado.")} />
    </div>
  );
}

function SmallUser({ u, children }: { u: PublicUser; children: React.ReactNode }) {
  return (
    <div className="row">
      <Avatar user={u} size={34} />
      <button className="min-w-0 flex-1 text-left" onClick={() => openApp("profile", { userId: u.id })}>
        <div className="truncate text-sm font-medium">{u.displayName}</div>
        <div className="text-muted truncate text-xs">@{u.handle}</div>
      </button>
      {children}
    </div>
  );
}

export default function Friends({ params }: AppProps) {
  const friends = app.use((s) => s.friends);
  const presence = app.use((s) => s.presence);
  const [tab, setTab] = useState(params.tab ?? "friends");
  const [filter, setFilter] = useState("");
  const [handle, setHandle] = useState("");
  const [results, setResults] = useState<PublicUser[]>([]);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (params.tab) setTab(params.tab);
  }, [params.tab]);
  useEffect(() => void refreshFriends().catch(() => {}), []);

  useEffect(() => {
    const q = handle.trim().replace(/^@/, "");
    if (tab !== "add" || q.length < 2) {
      setResults([]);
      return;
    }
    const t = setTimeout(() => api(`/users/search?q=${encodeURIComponent(q)}`).then((d) => setResults(d.users)).catch(() => {}), 300);
    return () => clearTimeout(t);
  }, [handle, tab]);

  const list = useMemo(() => {
    const rank = (f: FriendEntry) => {
      const p = presence[f.user.id]?.presence ?? f.user.presence;
      return (f.favorite ? 0 : 10) + (p === "offline" ? 5 : p === "idle" ? 2 : p === "dnd" ? 1 : 0);
    };
    return friends.friends
      .filter((f) => !filter || f.user.displayName.toLowerCase().includes(filter.toLowerCase()) || f.user.handle.includes(filter.toLowerCase()))
      .sort((a, b) => rank(a) - rank(b) || a.user.displayName.localeCompare(b.user.displayName));
  }, [friends.friends, presence, filter]);
  const online = list.filter((f) => (presence[f.user.id]?.presence ?? f.user.presence) !== "offline").length;

  const request = async (body: { handle?: string; userId?: string }) => {
    setBusy(true);
    try {
      const d = await api("/friends/request", { body });
      toast({ kind: "success", title: d.status === "accepted" ? "Vocês agora são amigos!" : "Solicitação enviada." });
      setHandle("");
      setResults([]);
      await refreshFriends();
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
    }
  };

  const pendingCount = friends.incoming.length;
  return (
    <div className="flex h-full flex-col">
      <Tabs
        value={tab}
        onChange={setTab}
        tabs={[
          { id: "friends", label: `Amigos${friends.friends.length ? ` · ${online}/${friends.friends.length}` : ""}` },
          { id: "pending", label: "Pendentes", badge: pendingCount || undefined },
          { id: "add", label: "Adicionar" },
          { id: "blocked", label: "Bloqueados" },
        ]}
      />
      <div className="min-h-0 flex-1 overflow-y-auto p-2">
        {tab === "friends" && (
          <>
            {friends.friends.length > 0 && <input className="input mb-2" placeholder="Filtrar amigos…" value={filter} onChange={(e) => setFilter(e.target.value)} aria-label="Filtrar amigos" />}
            {friends.friends.length === 0 && (
              <Empty icon="users" title="Nenhum amigo ainda" desc="Adicione pessoas pelo nome de usuário. Seu @ está no seu perfil — compartilhe com quem quiser conversar.">
                <button className="btn btn-primary mt-2" onClick={() => setTab("add")}>
                  <Icon name="userPlus" size={15} /> Adicionar amigo
                </button>
              </Empty>
            )}
            {list.map((f) => (
              <FriendRow key={f.user.id} f={f} />
            ))}
          </>
        )}
        {tab === "pending" && (
          <>
            {friends.incoming.length === 0 && friends.outgoing.length === 0 && <Empty icon="bell" title="Sem solicitações pendentes" />}
            {friends.incoming.length > 0 && <div className="label px-2 pb-1">Recebidas</div>}
            {friends.incoming.map((u) => (
              <SmallUser key={u.id} u={u}>
                <button className="btn btn-primary" onClick={() => act(() => api(`/friends/${u.id}/accept`, { body: {} }), "Amizade aceita!")}>
                  Aceitar
                </button>
                <button className="btn btn-ghost btn-icon" aria-label="Rejeitar" onClick={() => act(() => api(`/friends/${u.id}/reject`, { body: {} }))}>
                  <Icon name="x" size={16} />
                </button>
              </SmallUser>
            ))}
            {friends.outgoing.length > 0 && <div className="label px-2 pb-1 pt-3">Enviadas</div>}
            {friends.outgoing.map((u) => (
              <SmallUser key={u.id} u={u}>
                <button className="btn" onClick={() => act(() => api(`/friends/${u.id}/reject`, { body: {} }), "Solicitação cancelada.")}>
                  Cancelar
                </button>
              </SmallUser>
            ))}
          </>
        )}
        {tab === "add" && (
          <div className="space-y-3 p-1">
            <form
              className="flex gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                if (handle.trim()) void request({ handle: handle.trim() });
              }}
            >
              <input className="input" placeholder="Nome de usuário, ex.: brasa_1234" value={handle} onChange={(e) => setHandle(e.target.value)} aria-label="Nome de usuário" maxLength={40} />
              <button className="btn btn-primary" disabled={busy || !handle.trim()}>
                {busy ? <Spinner size={14} /> : "Enviar"}
              </button>
            </form>
            <p className="text-muted text-xs">Digite o @ exato para enviar uma solicitação, ou pesquise abaixo. Quem preferir pode desativar solicitações em Configurações → Privacidade.</p>
            {results.map((u) => (
              <SmallUser key={u.id} u={u}>
                {u.relation === "none" && (
                  <button className="btn btn-primary" onClick={() => request({ userId: u.id })}>
                    Adicionar
                  </button>
                )}
                {u.relation === "friend" && <span className="chip">Amigo</span>}
                {u.relation === "outgoing" && <span className="chip">Enviada</span>}
                {u.relation === "incoming" && (
                  <button className="btn btn-primary" onClick={() => request({ userId: u.id })}>
                    Aceitar
                  </button>
                )}
                {u.relation === "self" && <span className="chip">Você</span>}
                {u.relation === "blocked" && <span className="chip">Bloqueado</span>}
              </SmallUser>
            ))}
          </div>
        )}
        {tab === "blocked" && (
          <>
            {friends.blocked.length === 0 && <Empty icon="shield" title="Ninguém bloqueado" desc="Usuários bloqueados não podem enviar mensagens, solicitações nem convites." />}
            {friends.blocked.map((u) => (
              <SmallUser key={u.id} u={u}>
                <button className={cx("btn")} onClick={() => act(() => api(`/blocks/${u.id}`, { method: "DELETE" }), "Usuário desbloqueado.")}>
                  Desbloquear
                </button>
              </SmallUser>
            ))}
          </>
        )}
      </div>
    </div>
  );
}
