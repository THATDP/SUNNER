"use client";
import { useState } from "react";
import { api, upload } from "@/lib/api";
import { app, fail, openApp, refreshConversations, refreshRooms, toast } from "@/lib/app-state";
import { joinVoice } from "@/lib/voice";
import type { Room } from "@/lib/types";
import { Avatar, Icon, Modal, Spinner } from "./ui";

export type AppProps = { params: Record<string, string>; winId: string };

export async function copyText(text: string, ok = "Copiado!") {
  try {
    await navigator.clipboard.writeText(text);
    toast({ kind: "success", title: ok }, 2000);
  } catch {
    toast({ kind: "error", title: "Não foi possível copiar automaticamente." });
  }
}

export const inviteLink = (code: string) => `${window.location.origin}/?invite=${code}`;

export async function startCall(userId: string) {
  try {
    const d = await api("/calls", { body: { userId } });
    const room = d.room as Room;
    app.set((s) => ({ rooms: { ...s.rooms, [room.id]: room } }));
    await refreshConversations();
    openApp("room", { roomId: room.id });
    await joinVoice(room.id);
    toast({ kind: "success", title: "Chamando… o convite foi enviado." }, 3000);
  } catch (e) {
    fail(e);
  }
}

export async function pickAndUploadImage(file: File, maxMb = 5): Promise<string | null> {
  if (!/^image\/(png|jpe?g|gif|webp|avif)$/.test(file.type)) {
    toast({ kind: "error", title: "Escolha uma imagem PNG, JPG, GIF, WebP ou AVIF." });
    return null;
  }
  if (file.size > maxMb * 1048576) {
    toast({ kind: "error", title: `A imagem deve ter até ${maxMb} MB.` });
    return null;
  }
  try {
    return (await upload(file, () => {}).promise).url;
  } catch (e) {
    fail(e);
    return null;
  }
}

const REASONS = [
  ["spam", "Spam"],
  ["abuse", "Conteúdo abusivo"],
  ["harassment", "Assédio"],
  ["inappropriate", "Conteúdo impróprio"],
  ["impersonation", "Falsa identidade"],
  ["other", "Outro"],
];

export function ReportModal({ open, onClose, target }: { open: boolean; onClose: () => void; target: { userId?: string; messageId?: number; roomId?: string } }) {
  const [reason, setReason] = useState("spam");
  const [details, setDetails] = useState("");
  const [busy, setBusy] = useState(false);
  return (
    <Modal open={open} onClose={onClose} title="Denunciar" width={400}>
      <div className="space-y-3">
        <select className="input" value={reason} onChange={(e) => setReason(e.target.value)} aria-label="Motivo">
          {REASONS.map(([v, l]) => (
            <option key={v} value={v}>
              {l}
            </option>
          ))}
        </select>
        <textarea className="input min-h-20" placeholder="Detalhes (opcional)" maxLength={500} value={details} onChange={(e) => setDetails(e.target.value)} />
        <p className="text-muted text-xs">Denúncias são registradas no servidor para análise do operador da instância. Você também pode bloquear o usuário.</p>
        <div className="flex justify-end gap-2">
          <button className="btn" onClick={onClose}>
            Cancelar
          </button>
          <button
            className="btn btn-primary"
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              try {
                await api("/reports", { body: { ...target, reason, details } });
                toast({ kind: "success", title: "Denúncia enviada. Obrigado." });
                onClose();
                setDetails("");
              } catch (e) {
                fail(e);
              } finally {
                setBusy(false);
              }
            }}
          >
            {busy ? <Spinner size={14} /> : "Enviar denúncia"}
          </button>
        </div>
      </div>
    </Modal>
  );
}

/** Invite friends into a given room. */
export function InviteFriendsModal({ open, onClose, room }: { open: boolean; onClose: () => void; room: Room }) {
  const friends = app.use((s) => s.friends.friends);
  const [sel, setSel] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  return (
    <Modal open={open} onClose={onClose} title={`Convidar para ${room.name}`}>
      <div className="space-y-3">
        {room.inviteCode && (
          <div className="flex gap-2">
            <input className="input" readOnly value={inviteLink(room.inviteCode)} onFocus={(e) => e.target.select()} aria-label="Link de convite" />
            <button className="btn" onClick={() => copyText(inviteLink(room.inviteCode!), "Link copiado!")}>
              <Icon name="copy" size={15} /> Copiar
            </button>
          </div>
        )}
        <div className="label">Amigos</div>
        <div className="max-h-64 space-y-1 overflow-y-auto">
          {friends.length === 0 && <div className="text-muted text-sm">Você ainda não tem amigos para convidar. Compartilhe o link acima.</div>}
          {friends.map((f) => (
            <label key={f.user.id} className="row">
              <input type="checkbox" checked={sel.includes(f.user.id)} onChange={(e) => setSel((s) => (e.target.checked ? [...s, f.user.id] : s.filter((x) => x !== f.user.id)))} />
              <Avatar user={f.user} size={28} showPresence />
              <span className="text-sm">{f.user.displayName}</span>
            </label>
          ))}
        </div>
        <div className="flex justify-end gap-2">
          <button className="btn" onClick={onClose}>
            Fechar
          </button>
          <button
            className="btn btn-primary"
            disabled={!sel.length || busy}
            onClick={async () => {
              setBusy(true);
              try {
                const d = await api(`/rooms/${room.id}/invite`, { body: { userIds: sel } });
                toast({ kind: "success", title: `${d.sent} convite(s) enviado(s)${d.skipped ? ` · ${d.skipped} ignorado(s) pelas configurações de privacidade` : ""}.` });
                setSel([]);
                onClose();
              } catch (e) {
                fail(e);
              } finally {
                setBusy(false);
              }
            }}
          >
            Enviar convites
          </button>
        </div>
      </div>
    </Modal>
  );
}

/** Pick one of my rooms to invite a specific user. */
export function InviteToRoomModal({ open, onClose, userId }: { open: boolean; onClose: () => void; userId: string }) {
  const rooms = app.use((s) => s.rooms);
  const list = Object.values(rooms);
  return (
    <Modal open={open} onClose={onClose} title="Convidar para uma sala">
      <div className="space-y-1">
        {list.length === 0 && <div className="text-muted text-sm">Você ainda não está em nenhuma sala. Crie uma primeiro.</div>}
        {list.map((r) => (
          <button
            key={r.id}
            className="row w-full text-left"
            onClick={async () => {
              try {
                const d = await api(`/rooms/${r.id}/invite`, { body: { userIds: [userId] } });
                toast({ kind: d.sent ? "success" : "error", title: d.sent ? "Convite enviado." : "Este usuário não aceita convites seus (privacidade)." });
                onClose();
              } catch (e) {
                fail(e);
              }
            }}
          >
            <Icon name="rooms" className="text-accent" />
            <span className="flex-1 truncate text-sm">{r.name}</span>
            <span className="chip">{r.memberCount}</span>
          </button>
        ))}
      </div>
    </Modal>
  );
}

export async function leaveRoomFlow(room: Room) {
  try {
    await api(`/rooms/${room.id}/leave`, { body: {} });
    await refreshRooms();
    await refreshConversations();
  } catch (e) {
    fail(e);
  }
}
