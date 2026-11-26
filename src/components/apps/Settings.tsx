"use client";
import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { api } from "@/lib/api";
import { app, fail, getLocalKey, openApp, recoverIdentity, refreshMe, setLocalKey, toast } from "@/lib/app-state";
import { APPS } from "../shell/wm";
import { allThemes, comboFromEvent, DEFAULT_PREFS, idbClear, resetPrefs, SHORTCUT_DEFS, setActiveTheme, setPrefs, shortcutOf, themeStore, usePrefs, type Prefs } from "@/lib/prefs";
import { NOTIF_SOUNDS, playBuiltin } from "@/lib/sounds";
import { listDevices, requestMicPermission, startMicTest, switchInput } from "@/lib/voice";
import type { ServerSettings } from "@/lib/types";
import { Confirm, Field, Icon, Segmented, Slider, Toggle, cx } from "../ui";
import { downloadText } from "../Boot";
import type { AppProps } from "../shared";

const CATS = [
  { id: "account", label: "Conta e identidade", icon: "shield" },
  { id: "profile", label: "Perfil", icon: "user" },
  { id: "privacy", label: "Privacidade", icon: "lock" },
  { id: "friends", label: "Amigos", icon: "users" },
  { id: "chat", label: "Conversas", icon: "chat" },
  { id: "rooms", label: "Salas", icon: "rooms" },
  { id: "audio", label: "Áudio", icon: "mic" },
  { id: "video", label: "Vídeo e transmissão", icon: "screen" },
  { id: "notifications", label: "Notificações", icon: "bell" },
  { id: "appearance", label: "Aparência", icon: "layout" },
  { id: "themes", label: "Temas", icon: "palette" },
  { id: "a11y", label: "Acessibilidade", icon: "eye" },
  { id: "shortcuts", label: "Atalhos", icon: "keyboard" },
  { id: "performance", label: "Desempenho", icon: "zap" },
  { id: "storage", label: "Armazenamento", icon: "download" },
];

async function saveServer(patch: Partial<{ privacy: Partial<ServerSettings["privacy"]>; notif: Partial<ServerSettings["notif"]>; mutedUsers: string[] }>) {
  try {
    await api("/me/settings", { method: "PATCH", body: patch });
    await refreshMe();
  } catch (e) {
    fail(e);
  }
}

function Sel<T extends string>({ value, onChange, options }: { value: T; onChange: (v: T) => void; options: [T, string][] }) {
  return (
    <select className="input" value={value} onChange={(e) => onChange(e.target.value as T)}>
      {options.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
    </select>
  );
}

/* ------------------------------ identity -------------------------------- */

function Identity() {
  const me = app.use((s) => s.me)!;
  const prefs = usePrefs();
  const [key, setKey] = useState<string | null>(null);
  const [recover, setRecover] = useState("");
  const [confirm, setConfirm] = useState<null | "rotate" | "delete" | "signout">(null);
  const [typed, setTyped] = useState("");
  const reveal = async () => setKey((await api("/identity/reveal", { body: {} })).key);

  const exportBackup = async () => {
    try {
      const k = (await api("/identity/reveal", { body: {} })).key;
      const layouts: Record<string, unknown> = {};
      try {
        const { idbKeys, idbGet } = await import("@/lib/prefs");
        for (const n of (await idbKeys("layouts")) as string[]) layouts[n] = await idbGet("layouts", n);
      } catch {}
      downloadText(`sunner-backup-${me.handle}.json`, JSON.stringify({ sunnerBackup: 1, handle: me.handle, key: k, prefs: JSON.parse(localStorage.getItem("sunner.prefs") ?? "{}"), themes: JSON.parse(localStorage.getItem("sunner.themes") ?? "null"), customSounds: JSON.parse(localStorage.getItem("sunner.customSounds") ?? "[]"), layouts }, null, 2));
    } catch (e) {
      fail(e);
    }
  };
  const importBackup = async (file: File) => {
    try {
      const j = JSON.parse(await file.text());
      const k = j.key ?? j.sunnerIdentity?.key;
      if (typeof k !== "string") throw new Error("Arquivo sem chave de recuperação.");
      await recoverIdentity(k);
      if (j.sunnerBackup === 1) {
        if (j.prefs) localStorage.setItem("sunner.prefs", JSON.stringify(j.prefs));
        if (j.themes) localStorage.setItem("sunner.themes", JSON.stringify(j.themes));
        if (j.customSounds) localStorage.setItem("sunner.customSounds", JSON.stringify(j.customSounds));
        const { idbSet } = await import("@/lib/prefs");
        for (const [n, v] of Object.entries(j.layouts ?? {})) await idbSet("layouts", n, v);
        localStorage.removeItem("sunner.wm");
      }
      toast({ kind: "success", title: "Identidade restaurada! Recarregando…" });
      setTimeout(() => location.reload(), 800);
    } catch (e) {
      fail(e);
    }
  };
  return (
    <div className="space-y-4">
      <div className="bd r bg-accent-soft p-3 text-xs leading-relaxed">
        <b>Como sua identidade funciona.</b> Não há e-mail nem senha. O servidor guarda um identificador anônimo e o <i>hash</i> da sua chave; o navegador guarda a chave em um cookie seguro (HttpOnly) e, se você permitir, uma cópia local. <b>Ao limpar dados do site ou trocar de aparelho, só a chave de recuperação traz sua conta de volta.</b> Não existe sincronização automática entre dispositivos — para usar em outro, importe a chave (ou o backup) lá. Quem tiver a chave controla a identidade: guarde-a como uma senha.
      </div>
      <Field label="Identificador" desc={me.id}><span className="chip">@{me.handle}</span></Field>
      <Field label="Cópia local da chave" desc="Permite recuperar a identidade automaticamente se o cookie for apagado (mas não protege contra limpar todos os dados do site)."><Toggle checked={prefs.localBackup} onChange={(v) => { setPrefs({ localBackup: v }); if (!v) setLocalKey(null); else void api("/identity/reveal", { body: {} }).then((d) => setLocalKey(d.key)); }} label="Cópia local" /></Field>
      <div className="space-y-2">
        <div className="flex flex-wrap gap-2">
          <button className="btn" onClick={reveal}><Icon name="eye" size={14} /> Mostrar chave</button>
          <button className="btn btn-primary" onClick={exportBackup}><Icon name="download" size={14} /> Baixar backup completo</button>
          <button className="btn" onClick={() => setConfirm("rotate")}><Icon name="refresh" size={14} /> Gerar nova chave</button>
        </div>
        {key && <input className="input font-mono text-xs" readOnly value={key} onFocus={(e) => e.target.select()} aria-label="Chave de recuperação" />}
        <p className="text-muted text-xs">O backup inclui chave, preferências, temas, layouts e sons personalizados deste navegador. Mensagens e amigos ficam no servidor e voltam com a chave.</p>
      </div>
      <div className="border-line space-y-2 border-t pt-4">
        <div className="text-sm font-medium">Recuperar identidade</div>
        <div className="flex gap-2">
          <input className="input font-mono text-xs" placeholder="snr_…" value={recover} onChange={(e) => setRecover(e.target.value)} aria-label="Chave para recuperar" />
          <button className="btn btn-primary" disabled={!recover.trim()} onClick={async () => { try { await recoverIdentity(recover); toast({ kind: "success", title: "Identidade recuperada! Recarregando…" }); setTimeout(() => location.reload(), 700); } catch (e) { fail(e); } }}>Recuperar</button>
        </div>
        <label className="btn w-fit cursor-pointer"><Icon name="upload" size={14} /> Importar arquivo de backup<input type="file" accept=".json,application/json" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; if (f && f.size < 2_000_000) void importBackup(f); e.target.value = ""; }} /></label>
        <p className="text-muted text-xs">Atenção: recuperar substitui a identidade atual deste navegador.</p>
      </div>
      <div className="border-line flex flex-wrap gap-2 border-t pt-4">
        <button className="btn" onClick={() => setConfirm("signout")}>Esquecer identidade neste aparelho</button>
        <button className="btn btn-danger" onClick={() => setConfirm("delete")}><Icon name="trash" size={14} /> Excluir identidade permanentemente</button>
      </div>
      <Confirm open={confirm === "rotate"} title="Gerar nova chave" text="A chave atual deixa de funcionar imediatamente. Baixe a nova chave depois." confirmLabel="Gerar" onClose={() => setConfirm(null)} onConfirm={async () => { try { const d = await api("/identity/rotate", { body: {} }); setKey(d.key); if (prefs.localBackup) setLocalKey(d.key); toast({ kind: "success", title: "Nova chave gerada. Guarde-a!" }); } catch (e) { fail(e); } }} />
      <Confirm open={confirm === "signout"} title="Esquecer identidade" text={`Este navegador será desconectado e a cópia local removida. ${getLocalKey() ? "" : ""}Sem a chave de recuperação você perderá o acesso a @${me.handle}.`} danger confirmLabel="Esquecer" onClose={() => setConfirm(null)} onConfirm={async () => { await api("/identity/signout", { body: {} }).catch(() => {}); setLocalKey(null); location.reload(); }} />
      {confirm === "delete" && (
        <div className="bd r space-y-2 bg-red-500/10 p-3">
          <div className="text-sm font-semibold text-red-400">Excluir identidade</div>
          <p className="text-xs">Apaga seu perfil, amizades, mensagens enviadas, salas que você criou e arquivos. Não há volta. Digite <b>{me.handle}</b> para confirmar.</p>
          <input className="input" value={typed} onChange={(e) => setTyped(e.target.value)} aria-label="Confirmação" />
          <div className="flex gap-2">
            <button className="btn" onClick={() => setConfirm(null)}>Cancelar</button>
            <button className="btn btn-danger" disabled={typed !== me.handle} onClick={async () => { try { await api("/me/delete", { body: { confirm: typed } }); setLocalKey(null); localStorage.clear(); location.reload(); } catch (e) { fail(e); } }}>Excluir para sempre</button>
          </div>
        </div>
      )}
    </div>
  );
}

/* ------------------------------ audio parts ----------------------------- */

function MicTest() {
  const [on, setOn] = useState(false);
  const [level, setLevel] = useState(0);
  const [loop, setLoop] = useState(false);
  const prefs = usePrefs();
  useEffect(() => {
    if (!on) return;
    let stop: (() => void) | null = null;
    let dead = false;
    startMicTest((l) => setLevel(l), loop).then((s) => (dead ? s() : (stop = s))).catch((e) => { fail(e); setOn(false); });
    return () => {
      dead = true;
      stop?.();
      setLevel(0);
    };
  }, [on, loop, prefs.inputDeviceId, prefs.outputDeviceId, prefs.echoCancellation, prefs.noiseSuppression, prefs.autoGainControl]);
  const thr = 0.005 + (1 - prefs.sensitivity / 100) * 0.115;
  const pct = Math.min(100, (level / 0.25) * 100);
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <button className={cx("btn", on ? "btn-danger" : "btn-primary")} onClick={() => setOn(!on)}><Icon name={on ? "micOff" : "mic"} size={14} /> {on ? "Parar teste" : "Testar microfone"}</button>
        <label className="flex items-center gap-1.5 text-xs"><input type="checkbox" checked={loop} onChange={(e) => setLoop(e.target.checked)} /> Ouvir a mim mesmo (use fones!)</label>
      </div>
      <div className="bg-surface2 relative h-3 overflow-hidden rounded-full">
        <div className="bg-accent-grad h-full transition-[width] duration-75" style={{ width: `${pct}%` }} />
        <div className="absolute inset-y-0 w-0.5 bg-white/70" style={{ left: `${Math.min(100, (thr / 0.25) * 100)}%` }} title="Limiar de detecção de voz" />
      </div>
      <div className="text-muted text-xs">A linha branca é o limiar do modo “Detecção de voz”: acima dele, seu microfone transmite.</div>
    </div>
  );
}

function Devices() {
  const prefs = usePrefs();
  const [d, setD] = useState<{ inputs: MediaDeviceInfo[]; outputs: MediaDeviceInfo[]; labelsHidden: boolean } | null>(null);
  const refresh = useCallback(() => void listDevices().then(setD), []);
  useEffect(() => {
    refresh();
    navigator.mediaDevices?.addEventListener?.("devicechange", refresh);
    return () => navigator.mediaDevices?.removeEventListener?.("devicechange", refresh);
  }, [refresh]);
  const sink = typeof HTMLMediaElement !== "undefined" && "setSinkId" in HTMLMediaElement.prototype;
  return (
    <>
      {d?.labelsHidden && <button className="btn mb-2" onClick={() => requestMicPermission().then(refresh).catch(fail)}>Permitir microfone para listar dispositivos</button>}
      <Field label="Dispositivo de entrada (microfone)">
        <select className="input" value={prefs.inputDeviceId} onChange={(e) => { setPrefs({ inputDeviceId: e.target.value }); void switchInput(); }}>
          <option value="default">Padrão do sistema</option>
          {d?.inputs.filter((x) => x.deviceId !== "default").map((x) => <option key={x.deviceId} value={x.deviceId}>{x.label || "Microfone"}</option>)}
        </select>
      </Field>
      <Field label="Dispositivo de saída" desc={sink ? undefined : "Seu navegador não permite escolher a saída (Safari/Firefox) — o som usa o padrão do sistema."}>
        <select className="input" disabled={!sink} value={prefs.outputDeviceId} onChange={(e) => setPrefs({ outputDeviceId: e.target.value })}>
          <option value="default">Padrão do sistema</option>
          {d?.outputs.filter((x) => x.deviceId !== "default").map((x) => <option key={x.deviceId} value={x.deviceId}>{x.label || "Saída"}</option>)}
        </select>
      </Field>
    </>
  );
}

function KeyCapture({ id }: { id: string }) {
  const prefs = usePrefs();
  const [cap, setCap] = useState(false);
  const def = SHORTCUT_DEFS.find((s) => s.id === id)!;
  useEffect(() => {
    if (!cap) return;
    const h = (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopPropagation();
      if (e.key === "Escape") return setCap(false);
      const v = id === "ptt" ? e.code : comboFromEvent(e);
      if (!v) return;
      setPrefs({ shortcuts: { ...prefs.shortcuts, [id]: v } });
      setCap(false);
    };
    window.addEventListener("keydown", h, true);
    return () => window.removeEventListener("keydown", h, true);
  }, [cap, id, prefs.shortcuts]);
  const cur = shortcutOf(id, prefs);
  return (
    <div className="flex items-center gap-2">
      <button className={cx("btn min-w-28", cap && "btn-primary")} onClick={() => setCap(true)}>{cap ? "Pressione… (Esc cancela)" : cur.replace("Key", "")}</button>
      {cur !== def.def && <button className="btn btn-ghost !p-1 text-xs" onClick={() => { const { [id]: _, ...rest } = prefs.shortcuts; void _; setPrefs({ shortcuts: rest }); }}>padrão</button>}
    </div>
  );
}

function Storage() {
  const [est, setEst] = useState<{ usage?: number; quota?: number } | null>(null);
  const [files, setFiles] = useState<{ count: number; bytes: number; quota: number } | null>(null);
  const [confirm, setConfirm] = useState(false);
  const mb = (n?: number) => (n === undefined ? "—" : `${(n / 1048576).toFixed(1)} MB`);
  useEffect(() => {
    navigator.storage?.estimate?.().then(setEst);
    api("/files-usage").then(setFiles).catch(() => {});
  }, []);
  return (
    <div className="space-y-1">
      <Field label="Armazenamento deste navegador" desc="Preferências, temas, layouts, rascunhos e sons personalizados."><span className="chip">{mb(est?.usage)} de {mb(est?.quota)}</span></Field>
      <Field label="Seus arquivos no servidor" desc={`${files?.count ?? 0} arquivo(s) enviados (anexos, avatares, sons). Cota: ${mb(files?.quota)}.`}><span className="chip">{mb(files?.bytes)}</span></Field>
      <Field label="Rascunhos salvos" desc="Mensagens não enviadas guardadas no IndexedDB."><button className="btn" onClick={() => idbClear("drafts").then(() => toast({ kind: "success", title: "Rascunhos apagados." }, 2000))}>Limpar</button></Field>
      <Field label="Layouts salvos"><button className="btn" onClick={() => idbClear("layouts").then(() => toast({ kind: "success", title: "Layouts apagados." }, 2000))}>Limpar</button></Field>
      <Field label="Restaurar preferências" desc="Volta todas as opções locais ao padrão (não mexe em identidade, temas ou mensagens)."><button className="btn" onClick={() => { resetPrefs(); toast({ kind: "success", title: "Preferências restauradas." }, 2000); }}>Restaurar</button></Field>
      <Field label="Apagar todos os dados locais" desc="Remove cópia da chave, preferências, temas e layouts deste navegador. Sua identidade só volta com a chave de recuperação."><button className="btn btn-danger" onClick={() => setConfirm(true)}>Apagar tudo</button></Field>
      <Confirm open={confirm} title="Apagar dados locais" text="Tem certeza? Certifique-se de ter baixado sua chave de recuperação." danger confirmLabel="Apagar" onClose={() => setConfirm(false)} onConfirm={async () => { localStorage.clear(); await idbClear("drafts"); await idbClear("layouts"); location.reload(); }} />
    </div>
  );
}

/* -------------------------------- sections ------------------------------- */

interface Item {
  cat: string;
  label: string;
  desc?: string;
  keywords?: string;
  node: ReactNode;
}

export default function Settings({ params }: AppProps) {
  const prefs = usePrefs();
  const me = app.use((s) => s.me)!;
  const friends = app.use((s) => s.friends);
  const themes = themeStore.use((s) => s);
  const [cat, setCat] = useState(params.section ?? "account");
  const [q, setQ] = useState("");
  useEffect(() => {
    if (params.section) setCat(params.section);
  }, [params.section]);
  const sv = me.settings;
  const P = <K extends keyof Prefs>(k: K) => (v: Prefs[K]) => setPrefs({ [k]: v } as Partial<Prefs>);
  const T = (k: keyof Prefs, label: string, desc?: string, cat_ = "") => ({ cat: cat_, label, desc, node: <Field label={label} desc={desc}><Toggle checked={prefs[k] as boolean} onChange={P(k) as (v: boolean) => void} label={label} /></Field> });
  const vis3: [string, string][] = [["everyone", "Todos"], ["friends", "Só amigos"], ["nobody", "Ninguém"]];
  const mutedList = sv.mutedUsers.map((id) => ({ id, name: friends.friends.find((f) => f.user.id === id)?.user.displayName ?? id.slice(0, 8) }));

  const items: Item[] = useMemo(() => {
    const it: Item[] = [
      { cat: "account", label: "Identidade e recuperação", keywords: "chave backup exportar importar recuperar excluir", node: <Identity /> },
      { cat: "profile", label: "Editar perfil", desc: "Nome, foto, banner, biografia, status, cor e decorações", node: <Field label="Editar perfil" desc="Nome, foto, banner, biografia, status, cor e decorações"><button className="btn btn-primary" onClick={() => openApp("profile", { userId: me.id })}>Abrir meu perfil</button></Field> },
      { cat: "profile", label: "Disponibilidade", desc: "Aparecer como disponível, ausente, não perturbe ou invisível", node: <Field label="Disponibilidade" desc="Ausente é definido automaticamente após 5 min sem atividade."><Sel value={me.availability} onChange={async (v) => { try { await api("/me", { method: "PATCH", body: { availability: v } }); await refreshMe(); } catch (e) { fail(e); } }} options={[["online", "Disponível"], ["idle", "Ausente"], ["dnd", "Não perturbe"], ["invisible", "Invisível"]]} /></Field> },
      { cat: "privacy", label: "Quem pode me enviar solicitações de amizade", node: <Field label="Solicitações de amizade" desc="Quem pode me enviar solicitações."><Sel value={sv.privacy.friendRequests} onChange={(v) => saveServer({ privacy: { friendRequests: v } })} options={[["everyone", "Todos"], ["nobody", "Ninguém"]]} /></Field> },
      { cat: "privacy", label: "Quem pode me enviar mensagens privadas", node: <Field label="Mensagens privadas" desc="Aplica-se a novas conversas; conversas existentes continuam."><Sel value={sv.privacy.messages} onChange={(v) => saveServer({ privacy: { messages: v } })} options={vis3 as [ServerSettings["privacy"]["messages"], string][]} /></Field> },
      { cat: "privacy", label: "Quem pode me convidar para salas e chamadas", node: <Field label="Convites para salas e chamadas"><Sel value={sv.privacy.invites} onChange={(v) => saveServer({ privacy: { invites: v } })} options={vis3 as [ServerSettings["privacy"]["invites"], string][]} /></Field> },
      { cat: "privacy", label: "Quem vê minha atividade", desc: "Ex.: “Em voz · Sala X”", node: <Field label="Atividade compartilhada" desc="Quem pode ver em que sala de voz estou e receber avisos quando entro em salas."><Sel value={sv.privacy.shareActivity} onChange={(v) => saveServer({ privacy: { shareActivity: v } })} options={vis3 as [ServerSettings["privacy"]["shareActivity"], string][]} /></Field> },
      { cat: "privacy", label: "Mostrar meu status online", desc: "Se desativado, todos veem você como offline", node: <Field label="Mostrar status online e último acesso" desc="Desativado: você aparece offline para os outros."><Toggle checked={sv.privacy.showPresence} onChange={(v) => saveServer({ privacy: { showPresence: v } })} label="Mostrar status" /></Field> },
      { cat: "privacy", label: "Usuários bloqueados", node: <Field label="Usuários bloqueados" desc={`${friends.blocked.length} bloqueado(s)`}><button className="btn" onClick={() => openApp("friends", { tab: "blocked" })}>Gerenciar</button></Field> },
      { cat: "friends", label: "Solicitações pendentes", node: <Field label="Solicitações pendentes" desc={`${friends.incoming.length} recebida(s), ${friends.outgoing.length} enviada(s)`}><button className="btn" onClick={() => openApp("friends", { tab: "pending" })}>Ver</button></Field> },
      { cat: "friends", label: "Usuários silenciados", desc: "Não geram toasts nem sons", node: <div><div className="py-3 text-sm font-medium">Usuários silenciados</div>{mutedList.length === 0 ? <p className="text-muted pb-3 text-xs">Ninguém silenciado. Use o menu de um amigo para silenciar suas notificações.</p> : mutedList.map((m) => <div key={m.id} className="row"><span className="flex-1 text-sm">{m.name}</span><button className="btn" onClick={() => saveServer({ mutedUsers: sv.mutedUsers.filter((x) => x !== m.id) })}>Reativar</button></div>)}</div> },
      { cat: "friends", label: "Gerenciar amigos", node: <Field label="Lista de amigos"><button className="btn" onClick={() => openApp("friends")}>Abrir Amigos</button></Field> },
      { ...T("enterToSend", "Enter envia a mensagem", "Desativado: use Ctrl+Enter para enviar e Enter para quebrar linha.", "chat") },
      { ...T("linkPreviews", "Pré-visualização de links", "Busca título e imagem de links (feito pelo servidor, com proteção contra endereços internos).", "chat") },
      { ...T("compactMessages", "Mensagens compactas", undefined, "chat") },
      { ...T("hour24", "Relógio de 24 horas", undefined, "chat") },
      { ...T("showTyping", "Mostrar “está digitando…”", undefined, "chat") },
      { ...T("hideBlocked", "Ocultar mensagens de usuários bloqueados em salas", undefined, "chat") },
      { cat: "chat", label: "Mensagens carregadas por vez", node: <Field label="Mensagens por página" desc="Quantas mensagens o servidor envia a cada carregamento."><Sel value={String(prefs.pageSize)} onChange={(v) => setPrefs({ pageSize: Number(v) })} options={[["30", "30"], ["50", "50"], ["100", "100"]]} /></Field> },
      { ...T("autoOpenRoom", "Abrir a sala ao entrar", "Abre a janela da sala logo depois de entrar por convite ou busca.", "rooms") },
      { ...T("joinMuted", "Entrar na voz com microfone mudo", undefined, "rooms") },
      { ...T("soundboardIncoming", "Ouvir sons do soundboard enviados por outros", undefined, "rooms") },
      { cat: "rooms", label: "Minhas salas", node: <Field label="Gerenciar salas" desc="Criar, sair ou explorar salas."><button className="btn" onClick={() => openApp("rooms")}>Abrir Salas</button></Field> },
      { cat: "audio", label: "Dispositivos de áudio", keywords: "microfone entrada saída fone", node: <Devices /> },
      { cat: "audio", label: "Volume de saída geral", node: <Field label="Volume geral de saída" desc="Multiplica o volume individual de cada pessoa." stack><Slider value={prefs.outputVolume} onChange={P("outputVolume")} suffix="%" /></Field> },
      { cat: "audio", label: "Modo de transmissão da voz", keywords: "push to talk ptt detecção de voz", node: <Field label="Modo do microfone" desc="Aberto: sempre transmite. Detecção de voz: só acima do limiar. Push-to-talk: segure a tecla (funciona com o SUNNER em foco)."><Segmented value={prefs.voiceMode} onChange={P("voiceMode")} options={[{ value: "open", label: "Aberto" }, { value: "vad", label: "Voz" }, { value: "ptt", label: "PTT" }]} /></Field> },
      { cat: "audio", label: "Sensibilidade do microfone", node: <Field label="Sensibilidade (detecção de voz)" desc="Maior = transmite com vozes mais baixas. Também afeta o indicador de fala." stack><Slider value={prefs.sensitivity} onChange={P("sensitivity")} /></Field> },
      { cat: "audio", label: "Teste de microfone", node: <Field label="Teste de microfone" stack><MicTest /></Field> },
      { ...T("echoCancellation", "Cancelamento de eco", "Aplicado pelo navegador (WebRTC).", "audio") },
      { ...T("noiseSuppression", "Supressão de ruído", "Quando suportada pelo navegador.", "audio") },
      { ...T("autoGainControl", "Ganho automático do microfone", undefined, "audio") },
      { cat: "audio", label: "Tecla push-to-talk", node: <Field label="Tecla push-to-talk"><KeyCapture id="ptt" /></Field> },
      { cat: "audio", label: "Volume do soundboard", node: <Field label="Volume do soundboard" stack><Slider value={prefs.soundboardVolume} onChange={P("soundboardVolume")} suffix="%" /></Field> },
      { cat: "video", label: "Resolução da transmissão de tela", node: <Field label="Resolução da transmissão"><Sel value={prefs.screenResolution} onChange={P("screenResolution")} options={[["720", "720p"], ["1080", "1080p"], ["source", "Original da fonte"]]} /></Field> },
      { cat: "video", label: "Quadros por segundo", node: <Field label="Taxa de quadros" desc="Valores altos exigem mais CPU e banda (cada espectador recebe um fluxo)."><Sel value={String(prefs.screenFps)} onChange={(v) => setPrefs({ screenFps: Number(v) as 15 | 30 | 60 })} options={[["15", "15 fps"], ["30", "30 fps"], ["60", "60 fps"]]} /></Field> },
      { ...T("screenAudio", "Incluir áudio da aba/tela", "Disponível apenas quando o navegador oferece (principalmente ao compartilhar uma aba no Chrome/Edge).", "video") },
      { cat: "video", label: "Cursor na transmissão", node: <Field label="Cursor do mouse"><Sel value={prefs.screenCursor} onChange={P("screenCursor")} options={[["always", "Sempre"], ["motion", "Ao mover"], ["never", "Oculto"]]} /></Field> },
      { cat: "video", label: "Sobre transmissão de tela", node: <p className="text-muted py-3 text-xs leading-relaxed">A transmissão usa a API oficial do navegador (<code className="msg-code">getDisplayMedia</code>): você escolhe tela inteira, janela ou aba. Nenhuma extensão é necessária. Inicie pela aba <b>Voz</b> dentro de uma sala.</p> },
      { ...T("notifToast", "Avisos na tela (toasts)", undefined, "notifications") },
      { ...T("notifSound", "Som de notificação", undefined, "notifications") },
      { cat: "notifications", label: "Som escolhido", node: <Field label="Som de notificação"><div className="flex gap-2"><Sel value={prefs.notifSoundId} onChange={(v) => { setPrefs({ notifSoundId: v }); playBuiltin(v, prefs.notifVolume / 100); }} options={NOTIF_SOUNDS.map((s) => [s.id, s.label] as [string, string])} /><button className="btn" onClick={() => playBuiltin(prefs.notifSoundId, prefs.notifVolume / 100)}>Testar</button></div></Field> },
      { cat: "notifications", label: "Volume das notificações", node: <Field label="Volume das notificações" stack><Slider value={prefs.notifVolume} onChange={P("notifVolume")} suffix="%" /></Field> },
      { cat: "notifications", label: "Notificações do navegador", desc: "Aparecem com o SUNNER em segundo plano", node: <Field label="Notificações do navegador" desc="Respeitam a permissão do navegador e só aparecem quando a aba não está em foco."><Toggle checked={prefs.notifDesktop} onChange={async (v) => { if (v && typeof Notification !== "undefined" && Notification.permission !== "granted") { const p = await Notification.requestPermission(); if (p !== "granted") return toast({ kind: "error", title: "Permissão negada no navegador. Altere nas configurações do site." }); } setPrefs({ notifDesktop: v }); }} label="Notificações do navegador" /></Field> },
      { ...T("dnd", "Não perturbe", "Silencia toasts, sons e notificações do navegador (o histórico continua registrando).", "notifications") },
      ...(["message", "mention", "friend", "invite", "call", "event", "activity"] as const).map((k) => ({ cat: "notifications", label: `Receber: ${{ message: "mensagens", mention: "menções", friend: "amizades", invite: "convites", call: "chamadas", event: "eventos", activity: "atividades" }[k]}`, node: <Field label={`Notificações de ${{ message: "mensagens", mention: "menções", friend: "amizade e presença de amigos", invite: "convites", call: "chamadas de voz", event: "eventos", activity: "atividades" }[k]}`}><Toggle checked={sv.notif[k]} onChange={(v) => saveServer({ notif: { [k]: v } })} label={k} /></Field> })),
      { cat: "appearance", label: "Tema ativo", node: <Field label="Tema ativo"><Sel value={themes.activeId} onChange={(v) => setActiveTheme(v)} options={allThemes(themes).map((t) => [t.id, t.name] as [string, string])} /></Field> },
      { cat: "appearance", label: "Posição do dock", node: <Field label="Posição do dock"><Segmented value={prefs.dockPosition} onChange={P("dockPosition")} options={[{ value: "bottom", label: "Embaixo" }, { value: "left", label: "À esquerda" }]} /></Field> },
      { cat: "appearance", label: "Tamanho do dock", node: <Field label="Tamanho dos ícones do dock" stack><Slider value={prefs.dockSize} min={34} max={64} onChange={P("dockSize")} suffix="px" /></Field> },
      { ...T("dockLabels", "Rótulos no dock", undefined, "appearance") },
      { cat: "appearance", label: "Apps no dock", keywords: "personalizar dock fixar", node: <Field label="Apps fixados no dock" stack desc="Escolha quais apps aparecem (Alt+1…9 abre na ordem)."><div className="flex flex-wrap gap-2">{APPS.filter((a) => a.dock).map((a) => { const on = prefs.dockPinned.includes(a.id); return <button key={a.id} className={cx("btn", on && "btn-primary")} onClick={() => setPrefs({ dockPinned: on ? prefs.dockPinned.filter((x) => x !== a.id) : [...prefs.dockPinned, a.id] })}><Icon name={a.icon} size={14} /> {a.label}</button>; })}</div></Field> },
      { cat: "appearance", label: "Layout das janelas", node: <Field label="Layouts de janelas" desc="Abra o menu do SUNNER (logo) → Layouts para restaurar ou salvar."><button className="btn" onClick={() => { localStorage.removeItem("sunner.wm"); toast({ kind: "info", title: "Layout inicial será restaurado ao recarregar." }, 2500); }}>Restaurar layout inicial</button></Field> },
      { cat: "themes", label: "Theme Studio", keywords: "criar editar duplicar exportar importar tema cores", node: <Field label="Theme Studio" desc="Crie, edite, duplique, exporte e importe temas."><button className="btn btn-primary" onClick={() => openApp("themes")}>Abrir Theme Studio</button></Field> },
      { ...T("reduceMotion", "Reduzir movimento", "Desativa animações e transições.", "a11y") },
      { ...T("highContrast", "Alto contraste", "Bordas e textos mais fortes.", "a11y") },
      { ...T("focusRing", "Anel de foco visível", "Destaca o elemento focado ao navegar pelo teclado.", "a11y") },
      { ...T("largeTargets", "Alvos de toque maiores", undefined, "a11y") },
      { cat: "a11y", label: "Tamanho do texto", node: <Field label="Tamanho do texto" desc="Ajusta a escala no tema ativo (Theme Studio)."><button className="btn" onClick={() => openApp("themes")}>Ajustar no Theme Studio</button></Field> },
      ...SHORTCUT_DEFS.map((s) => ({ cat: "shortcuts", label: s.label, node: <Field label={s.label}><KeyCapture id={s.id} /></Field> })),
      { cat: "shortcuts", label: "Restaurar atalhos", node: <Field label="Restaurar todos os atalhos"><button className="btn" onClick={() => setPrefs({ shortcuts: {} })}>Restaurar</button></Field> },
      { ...T("blurEffects", "Efeitos de desfoque (vidro)", "Desative em computadores mais lentos.", "performance") },
      { ...T("lowPower", "Modo econômico", "Desliga animações e desfoques e pausa efeitos extras.", "performance") },
      { cat: "performance", label: "Mensagens renderizadas", node: <Field label="Mensagens mantidas na tela" desc="Limita quantas mensagens ficam desenhadas por conversa (listas longas ficam mais leves)."><Sel value={String(prefs.maxRendered)} onChange={(v) => setPrefs({ maxRendered: Number(v) })} options={[["80", "80"], ["150", "150"], ["300", "300"]]} /></Field> },
      { cat: "storage", label: "Armazenamento", keywords: "cache rascunhos limpar dados", node: <Storage /> },
    ];
    return it.map((x) => (x.cat === "" ? { ...x, cat: "chat" } : x));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [prefs, sv, me.availability, friends, themes, mutedList.length]);

  const term = q.trim().toLowerCase();
  const shown = term ? items.filter((i) => `${i.label} ${i.desc ?? ""} ${i.keywords ?? ""} ${CATS.find((c) => c.id === i.cat)?.label}`.toLowerCase().includes(term)) : items.filter((i) => i.cat === cat);
  void DEFAULT_PREFS;

  return (
    <div className="flex h-full min-h-0 flex-col md:flex-row">
      <aside className="border-line flex shrink-0 flex-col border-b md:w-52 md:border-b-0 md:border-r">
        <div className="p-2"><input className="input" placeholder="Buscar nas configurações…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Buscar nas configurações" /></div>
        <nav className="flex gap-1 overflow-x-auto px-2 pb-2 md:flex-1 md:flex-col md:overflow-y-auto md:overflow-x-visible" aria-label="Categorias">
          {CATS.map((c) => (
            <button key={c.id} onClick={() => { setCat(c.id); setQ(""); }} className={cx("row shrink-0 whitespace-nowrap text-sm", !term && cat === c.id && "sel")}>
              <Icon name={c.icon} size={15} className={!term && cat === c.id ? "text-accent" : "text-muted"} />
              {c.label}
            </button>
          ))}
        </nav>
      </aside>
      <div className="min-h-0 flex-1 overflow-y-auto p-4">
        <h2 className="font-heading mb-2 text-base font-bold">{term ? `Resultados para “${q}”` : CATS.find((c) => c.id === cat)?.label}</h2>
        {shown.length === 0 && <p className="text-muted text-sm">Nenhuma configuração encontrada.</p>}
        {shown.map((i, idx) => (
          <div key={`${i.cat}-${i.label}-${idx}`}>
            {term && (idx === 0 || shown[idx - 1].cat !== i.cat) && <div className="label pb-1 pt-3">{CATS.find((c) => c.id === i.cat)?.label}</div>}
            {i.node}
          </div>
        ))}
      </div>
    </div>
  );
}
