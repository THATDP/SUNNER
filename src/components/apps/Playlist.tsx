"use client";
import { useEffect, useMemo, useState } from "react";
import { api } from "@/lib/api";
import { app, fail } from "@/lib/app-state";
import type { Activity } from "@/lib/types";
import { Empty, Icon, Spinner } from "../ui";
import { ConversationPicker, useActivities } from "./Activities";
import type { AppProps } from "../shared";

function Player({ a, local }: { a: Activity; local: boolean }) {
  const startedAt = (a.state.startedAt as number) ?? Date.now();
  const offset = useMemo(() => Math.max(0, Math.floor((Date.now() - startedAt) / 1000)), [startedAt, a.id]); // eslint-disable-line react-hooks/exhaustive-deps
  if (local) return <div className="bg-surface2 r text-muted flex aspect-video items-center justify-center text-sm">Reprodução local pausada</div>;
  if (a.data.provider === "youtube")
    return (
      <iframe
        key={a.id}
        className="r aspect-video w-full"
        src={`https://www.youtube-nocookie.com/embed/${a.data.videoId}?autoplay=1&start=${offset}&rel=0&modestbranding=1`}
        allow="autoplay; encrypted-media; picture-in-picture"
        allowFullScreen
        referrerPolicy="strict-origin-when-cross-origin"
        title={a.data.title as string}
      />
    );
  const next = () => api(`/activities/${a.id}/next`, { body: {} }).catch(fail);
  const onMeta = (e: React.SyntheticEvent<HTMLMediaElement>) => {
    if (offset > 0 && Number.isFinite(e.currentTarget.duration) && offset < e.currentTarget.duration) e.currentTarget.currentTime = offset;
  };
  return a.data.type === "video" ? (
    <video key={a.id} src={a.data.url as string} controls autoPlay playsInline className="r aspect-video w-full bg-black" onLoadedMetadata={onMeta} onEnded={next} />
  ) : (
    <audio key={a.id} src={a.data.url as string} controls autoPlay className="w-full" onLoadedMetadata={onMeta} onEnded={next} />
  );
}

export default function Playlist({ params }: AppProps) {
  const convs = app.use((s) => s.conversations);
  const me = app.use((s) => s.me)!;
  const [cid, setCid] = useState(params.conversationId ?? "");
  useEffect(() => {
    if (!cid || !convs[cid]) {
      const first = Object.values(convs).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))[0];
      if (first) setCid(first.id);
    }
  }, [convs, cid]);
  const { list, load } = useActivities(cid || "none", "media");
  const [url, setUrl] = useState("");
  const [title, setTitle] = useState("");
  const [local, setLocal] = useState(false);
  const [busy, setBusy] = useState(false);
  const queue = (list ?? []).filter((a) => !a.closed);
  const current = queue[0];
  const history = (list ?? []).filter((a) => a.closed).slice(-5).reverse();

  const add = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      await api(`/conversations/${cid}/activities`, { body: { kind: "media", data: { url, title } } });
      setUrl("");
      setTitle("");
      load();
    } catch (er) {
      fail(er);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex h-full flex-col">
      <ConversationPicker value={cid} onChange={setCid} />
      {!cid || !convs[cid] ? (
        <Empty icon="music" title="Escolha uma conversa" desc="A fila de mídia é compartilhada por todos os participantes da conversa." />
      ) : (
        <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-3">
          {!list && <div className="text-muted flex justify-center p-6"><Spinner /></div>}
          {list && current && (
            <section>
              <div className="mb-2 flex items-center gap-2">
                <Icon name="play" size={14} className="text-accent" />
                <span className="font-heading min-w-0 flex-1 truncate text-sm font-semibold">{current.data.title as string}</span>
                <button className="btn !py-1 text-xs" onClick={() => setLocal((l) => !l)}>{local ? "Retomar aqui" : "Pausar só para mim"}</button>
                <button className="btn btn-primary !py-1 text-xs" onClick={() => api(`/activities/${current.id}/next`, { body: {} }).catch(fail)}><Icon name="skip" size={13} /> Próxima</button>
              </div>
              <Player a={current} local={local} />
              <p className="text-muted mt-1 text-[0.68rem]">Adicionada por {current.createdBy.displayName}. A reprodução começa sincronizada com o horário em que a faixa entrou; vídeos do YouTube avançam pelo botão “Próxima”.</p>
            </section>
          )}
          {list && !current && <Empty icon="music" title="A fila está vazia" desc="Cole um link do YouTube ou de um arquivo de áudio/vídeo (mp3, ogg, wav, m4a, mp4, webm) para começar." />}
          <form className="bd r space-y-2 bg-surface2/40 p-3" onSubmit={add}>
            <input className="input" placeholder="Link do YouTube ou arquivo de mídia (https://…)" value={url} onChange={(e) => setUrl(e.target.value)} required />
            <div className="flex gap-2">
              <input className="input" placeholder="Título (opcional)" value={title} maxLength={100} onChange={(e) => setTitle(e.target.value)} />
              <button className="btn btn-primary" disabled={busy || !url.trim()}>Adicionar</button>
            </div>
          </form>
          {queue.length > 1 && (
            <section>
              <div className="label mb-1">Na fila ({queue.length - 1})</div>
              {queue.slice(1).map((a, i) => (
                <div key={a.id} className="row">
                  <span className="text-muted w-5 text-xs">{i + 1}</span>
                  <Icon name={a.data.provider === "youtube" ? "play" : "music"} size={14} className="text-accent" />
                  <div className="min-w-0 flex-1"><div className="truncate text-sm">{a.data.title as string}</div><div className="text-muted text-[0.68rem]">{a.createdBy.displayName}</div></div>
                  {a.createdBy.id === me.id && <button className="btn btn-ghost btn-icon" aria-label="Remover da fila" onClick={() => api(`/activities/${a.id}`, { method: "DELETE" }).then(load).catch(fail)}><Icon name="x" size={14} /></button>}
                </div>
              ))}
            </section>
          )}
          {history.length > 0 && (
            <section>
              <div className="label mb-1">Tocadas recentemente</div>
              {history.map((a) => <div key={a.id} className="text-muted truncate px-2 py-0.5 text-xs">♪ {a.data.title as string}</div>)}
            </section>
          )}
        </div>
      )}
    </div>
  );
}
