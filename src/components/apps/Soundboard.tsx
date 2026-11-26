"use client";
import { useEffect, useState } from "react";
import { api, upload } from "@/lib/api";
import { app, fail, toast } from "@/lib/app-state";
import { setPrefs, usePrefs } from "@/lib/prefs";
import { SOUNDS, playBuiltin, playUrl } from "@/lib/sounds";
import { voiceStore } from "@/lib/voice";
import { Empty, Icon, Slider, Spinner, Toggle, cx } from "../ui";
import { ConversationPicker } from "./Activities";
import type { AppProps } from "../shared";

interface Custom {
  id: string;
  name: string;
  fileId: string;
  url: string;
}
const KEY = "sunner.customSounds";

export default function Soundboard({ params }: AppProps) {
  const prefs = usePrefs();
  const convs = app.use((s) => s.conversations);
  const rooms = app.use((s) => s.rooms);
  const voiceRoom = voiceStore.use((s) => s.roomId);
  const [cid, setCid] = useState(params.conversationId ?? "");
  const [share, setShare] = useState(true);
  const [custom, setCustom] = useState<Custom[]>([]);
  const [busy, setBusy] = useState(false);
  const [name, setName] = useState("");
  const [lastSent, setLastSent] = useState<string | null>(null);

  useEffect(() => {
    try {
      setCustom(JSON.parse(localStorage.getItem(KEY) ?? "[]"));
    } catch {}
  }, []);
  useEffect(() => {
    if (params.conversationId) setCid(params.conversationId);
  }, [params.conversationId]);
  useEffect(() => {
    if (cid && convs[cid]) return;
    const vc = voiceRoom ? rooms[voiceRoom]?.conversationId : null;
    const first = vc ?? Object.values(convs).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))[0]?.id;
    if (first) setCid(first);
  }, [convs, cid, voiceRoom, rooms]);

  const vol = prefs.soundboardVolume / 100;
  const play = async (id: string, label: string, fileId?: string, url?: string) => {
    if (fileId && url) playUrl(url, vol);
    else playBuiltin(id, vol);
    if (share && cid) {
      try {
        const d = await api("/sound", { body: { conversationId: cid, soundId: id, fileId, name: label } });
        setLastSent(`${label} → ${d.listeners} ouvinte(s)`);
      } catch (e) {
        fail(e);
      }
    }
  };
  const saveCustom = (list: Custom[]) => {
    setCustom(list);
    localStorage.setItem(KEY, JSON.stringify(list));
  };
  const addCustom = async (file?: File) => {
    if (!file) return;
    if (!file.type.startsWith("audio/")) return toast({ kind: "error", title: "Escolha um arquivo de áudio (mp3, ogg, wav…)." });
    if (file.size > 2 * 1048576) return toast({ kind: "error", title: "O som deve ter até 2 MB." });
    setBusy(true);
    try {
      const att = await upload(file, () => {}).promise;
      saveCustom([...custom, { id: att.fileId.slice(0, 8), name: (name || file.name.replace(/\.[^.]+$/, "")).slice(0, 24), fileId: att.fileId, url: att.url }]);
      setName("");
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
    }
  };
  const cats = [...new Set(SOUNDS.map((s) => s.category))];
  return (
    <div className="flex h-full flex-col">
      <ConversationPicker value={cid} onChange={setCid} />
      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-3">
        <div className="bd r space-y-2 bg-surface2/40 p-3">
          <div className="flex items-center justify-between gap-3 text-sm">
            <span>Tocar para a conversa selecionada<span className="text-muted block text-xs">{voiceRoom && cid === rooms[voiceRoom]?.conversationId ? "Todos na chamada de voz ouvem." : "Quem estiver online na conversa ouve."}</span></span>
            <Toggle checked={share} onChange={setShare} label="Compartilhar som" />
          </div>
          <div className="flex items-center gap-3 text-sm"><Icon name="speaker" size={15} /><Slider value={prefs.soundboardVolume} onChange={(v) => setPrefs({ soundboardVolume: v })} suffix="%" /></div>
          <div className="flex items-center justify-between gap-3 text-sm"><span>Ouvir sons enviados por outros</span><Toggle checked={prefs.soundboardIncoming} onChange={(v) => setPrefs({ soundboardIncoming: v })} label="Receber sons" /></div>
          {lastSent && <div className="text-muted text-xs">Último: {lastSent}</div>}
        </div>
        {cats.map((c) => (
          <section key={c}>
            <div className="label mb-2">{c}</div>
            <div className="grid grid-cols-[repeat(auto-fill,minmax(96px,1fr))] gap-2">
              {SOUNDS.filter((s) => s.category === c).map((s) => (
                <button key={s.id} onClick={() => play(s.id, s.label)} className="bd r flex flex-col items-center gap-1 bg-surface2/50 px-2 py-3 text-xs transition-transform hover:scale-[1.04] hover:border-accent active:scale-95">
                  <span className="text-2xl">{s.emoji}</span>
                  {s.label}
                </button>
              ))}
            </div>
          </section>
        ))}
        <section>
          <div className="label mb-2">Meus sons</div>
          {custom.length === 0 && <Empty icon="speaker" title="Nenhum som personalizado" desc="Envie um arquivo de áudio curto (até 2 MB) para tocar nas conversas." />}
          <div className="grid grid-cols-[repeat(auto-fill,minmax(110px,1fr))] gap-2">
            {custom.map((s) => (
              <div key={s.fileId} className="bd r relative bg-surface2/50">
                <button onClick={() => play(`custom-${s.id}`, s.name, s.fileId, s.url)} className="flex w-full flex-col items-center gap-1 px-2 py-3 text-xs hover:text-accent">
                  <Icon name="music" size={22} />
                  <span className="max-w-full truncate">{s.name}</span>
                </button>
                <button className="absolute right-1 top-1 opacity-50 hover:opacity-100" aria-label={`Remover ${s.name}`} onClick={() => saveCustom(custom.filter((x) => x.fileId !== s.fileId))}><Icon name="x" size={12} /></button>
              </div>
            ))}
          </div>
          <div className="mt-3 flex gap-2">
            <input className="input" placeholder="Nome do som" value={name} maxLength={24} onChange={(e) => setName(e.target.value)} />
            <label className={cx("btn cursor-pointer", busy && "opacity-60")}>
              {busy ? <Spinner size={14} /> : <Icon name="upload" size={14} />} Enviar áudio
              <input type="file" accept="audio/*" className="hidden" disabled={busy} onChange={(e) => { void addCustom(e.target.files?.[0]); e.target.value = ""; }} />
            </label>
          </div>
        </section>
      </div>
    </div>
  );
}
