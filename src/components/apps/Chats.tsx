"use client";
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { api, errMsg, upload } from "@/lib/api";
import { app, convOther, convTitle, fail, loadMessages, openApp, openDm, refreshConversations, setVisible, toast, upsertMessage, usePresence } from "@/lib/app-state";
import { EMOJIS, QUICK_REACTIONS, STICKERS, AVAILABILITY_LABEL } from "@/lib/constants";
import { idbDel, idbGet, idbSet, usePrefs } from "@/lib/prefs";
import type { Attachment, Conversation, Message, UserLite } from "@/lib/types";
import { AttachmentView, fmtBytes, fmtDay, fmtTime, firstUrl, LinkPreview, relTime, RichText } from "../format";
import { Avatar, Confirm, cx, Dropdown, Empty, Icon, Modal, Spinner } from "../ui";
import { ReportModal, type AppProps } from "../shared";

const EMPTY: Message[] = [];
const BLOCKED_EXT = /\.(exe|dll|bat|cmd|com|scr|msi|vbs|ps1|sh|jar|apk|app|dmg|lnk|reg)$/i;

interface Pending {
  id: number;
  name: string;
  progress: number;
  error?: string;
  att?: Attachment;
  abort?: () => void;
}

/* ------------------------------ message item ----------------------------- */

const MessageItem = memo(function MessageItem(p: {
  m: Message;
  grouped: boolean;
  meId: string;
  myHandle: string;
  fav: boolean;
  canPin: boolean;
  canModDelete: boolean;
  editing: boolean;
  compact: boolean;
  h24: boolean;
  onReply: (m: Message) => void;
  onEdit: (m: Message | null) => void;
  onThread: (id: number) => void;
  onForward: (m: Message) => void;
  onReport: (m: Message) => void;
  onDelete: (m: Message) => void;
  readOnly?: boolean;
}) {
  const { m } = p;
  const [draft, setDraft] = useState(m.content);
  const [pick, setPick] = useState(false);
  useEffect(() => {
    if (p.editing) setDraft(m.content);
  }, [p.editing, m.content]);
  const mine = m.author.id === p.meId;
  const url = m.kind === "text" ? firstUrl(m.content) : null;
  const act = (path: string, body: unknown = {}) => api(path, { body }).catch(fail);
  const react = (emoji: string) => act(`/messages/${m.id}/react`, { emoji });
  const toggleFav = async () => {
    try {
      const d = await api(`/messages/${m.id}/fav`, { body: {} });
      app.set((s) => ({ favoriteIds: d.favorite ? [...s.favoriteIds, m.id] : s.favoriteIds.filter((x) => x !== m.id) }));
    } catch (e) {
      fail(e);
    }
  };
  const saveEdit = async () => {
    const text = draft.trim();
    if (!text && !m.attachments.length) return;
    if (text === m.content) return p.onEdit(null);
    try {
      await api(`/messages/${m.id}`, { method: "PATCH", body: { content: text } });
      p.onEdit(null);
    } catch (e) {
      fail(e);
    }
  };

  if (m.kind === "system")
    return (
      <div className="text-muted my-1 px-4 text-center text-xs">
        <b className="text-fg/80">{m.author.displayName}</b> {m.content} · {fmtTime(m.createdAt, p.h24)}
      </div>
    );
  if (m.kind === "activity")
    return (
      <div className="bg-accent-soft r mx-3 my-1.5 whitespace-pre-wrap px-3 py-2 text-sm">
        <RichText text={m.content} me={p.myHandle} />
        <span className="text-muted ml-2 text-[0.68rem]">{fmtTime(m.createdAt, p.h24)}</span>
      </div>
    );

  const sticker = m.kind === "sticker" ? STICKERS.find((s) => s.id === m.content) : null;
  return (
    <div className={cx("group relative flex gap-3 px-4 transition-colors hover:bg-surface2/50", p.grouped ? "py-0.5" : "pt-2 pb-0.5", m.pinned && "border-l-2 border-accent")} id={`msg-${m.id}`}>
      <div className="w-9 shrink-0 pt-0.5">
        {!p.grouped ? (
          <button onClick={() => openApp("profile", { userId: m.author.id })} aria-label={`Perfil de ${m.author.displayName}`}>
            <Avatar user={m.author} size={36} />
          </button>
        ) : (
          <span className="text-muted hidden pt-1 text-[0.6rem] group-hover:block">{fmtTime(m.createdAt, p.h24)}</span>
        )}
      </div>
      <div className="min-w-0 flex-1">
        {!p.grouped && (
          <div className="flex items-baseline gap-2">
            <button className="font-heading text-sm font-semibold hover:underline" style={{ color: m.author.accent }} onClick={() => openApp("profile", { userId: m.author.id })}>
              {m.author.displayName}
            </button>
            <span className="text-muted text-[0.68rem]">{fmtTime(m.createdAt, p.h24)}</span>
            {m.pinned && <Icon name="pin" size={11} className="text-accent" />}
            {p.fav && <Icon name="star" size={11} className="text-accent fill-current" />}
          </div>
        )}
        {m.forwarded && (
          <div className="text-muted flex items-center gap-1 text-[0.68rem]">
            <Icon name="forward" size={11} /> encaminhada
          </div>
        )}
        {m.replyTo && (
          <button className="text-muted hover:text-fg mb-0.5 flex max-w-full items-center gap-1.5 text-xs" onClick={() => document.getElementById(`msg-${m.replyTo!.id}`)?.scrollIntoView({ block: "center", behavior: "smooth" })}>
            <Icon name="reply" size={11} className="rotate-180" />
            <b className="shrink-0">{m.replyTo.authorName}</b>
            <span className="truncate">{m.replyTo.snippet}</span>
          </button>
        )}
        {m.deleted ? (
          <div className="text-muted text-sm italic">Mensagem apagada</div>
        ) : p.editing ? (
          <div className="space-y-1.5">
            <textarea
              className="input min-h-16"
              value={draft}
              autoFocus
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey) {
                  e.preventDefault();
                  void saveEdit();
                } else if (e.key === "Escape") p.onEdit(null);
              }}
            />
            <div className="text-muted text-xs">
              Enter para salvar · Esc para cancelar
              <button className="btn ml-2 !py-0.5" onClick={saveEdit}>
                Salvar
              </button>
            </div>
          </div>
        ) : (
          <>
            {m.kind === "text" && m.content && (
              <div className={cx("break-words text-sm leading-relaxed", p.compact && "leading-snug")}>
                <RichText text={m.content} me={p.myHandle} />
                {m.editedAt && <span className="text-muted ml-1 text-[0.65rem]">(editada)</span>}
              </div>
            )}
            {sticker && (
              <div className="r mt-1 inline-flex flex-col items-center gap-1 px-5 py-3" style={{ background: `${sticker.bg}33`, border: `1px solid ${sticker.bg}66` }}>
                <span style={{ fontSize: 56 }}>{sticker.emoji}</span>
                <span className="font-heading text-xs font-semibold">{sticker.label}</span>
              </div>
            )}
            {m.kind === "gif" && (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={m.content} alt="GIF" loading="lazy" referrerPolicy="no-referrer" className="r bd mt-1 max-h-60 max-w-full" style={{ maxWidth: 320 }} />
            )}
            {m.attachments.map((a) => (
              <AttachmentView key={a.fileId} att={a} />
            ))}
            {url && <LinkPreview url={url} />}
          </>
        )}
        {m.reactions.length > 0 && (
          <div className="mt-1 flex flex-wrap gap-1">
            {m.reactions.map((r) => {
              const own = r.userIds.includes(p.meId);
              return (
                <button key={r.emoji} onClick={() => !p.readOnly && react(r.emoji)} className={cx("chip !text-fg", own && "!bg-accent-soft !border-accent")} aria-pressed={own} title={`${r.userIds.length} reação(ões)`}>
                  {r.emoji} <span className="tabular-nums">{r.userIds.length}</span>
                </button>
              );
            })}
          </div>
        )}
      </div>
      {!m.deleted && !p.editing && !p.readOnly && (
        <div className="glass r-sm absolute -top-3 right-3 z-[5] hidden items-center group-hover:flex group-focus-within:flex">
          <div className="relative">
            <button className="btn btn-ghost btn-icon !p-1.5" onClick={() => setPick((x) => !x)} aria-label="Reagir" title="Reagir">
              <Icon name="smile" size={15} />
            </button>
            {pick && (
              <div className="glass r shadow-theme absolute right-0 top-full z-20 mt-1 grid w-56 grid-cols-6 gap-1 p-2" style={{ background: "var(--surface)" }}>
                {[...QUICK_REACTIONS, ...EMOJIS.slice(0, 18)].map((e) => (
                  <button key={e} className="rounded p-1 text-lg hover:bg-surface2" onClick={() => { setPick(false); void react(e); }}>
                    {e}
                  </button>
                ))}
              </div>
            )}
          </div>
          <button className="btn btn-ghost btn-icon !p-1.5" onClick={() => p.onReply(m)} aria-label="Responder" title="Responder">
            <Icon name="reply" size={15} />
          </button>
          <Dropdown
            trigger={<Icon name="more" size={15} />}
            items={[
              { label: "Ver respostas (thread)", icon: "thread", onClick: () => p.onThread(m.threadRootId ?? m.id) },
              { label: "Editar", icon: "edit", hidden: !(mine && m.kind === "text"), onClick: () => p.onEdit(m) },
              { label: m.pinned ? "Desafixar" : "Fixar", icon: "pin", hidden: !p.canPin, onClick: () => void act(`/messages/${m.id}/pin`) },
              { label: p.fav ? "Remover dos favoritos" : "Favoritar", icon: "star", onClick: toggleFav },
              { label: "Encaminhar", icon: "forward", onClick: () => p.onForward(m) },
              { label: "Copiar texto", icon: "copy", hidden: !m.content || m.kind !== "text", onClick: () => navigator.clipboard.writeText(m.content).then(() => toast({ kind: "success", title: "Copiado!" }, 1500)) },
              { label: "Denunciar", icon: "flag", hidden: mine, onClick: () => p.onReport(m) },
              { label: "Apagar", icon: "trash", danger: true, hidden: !(mine || p.canModDelete), onClick: () => p.onDelete(m) },
            ]}
          />
        </div>
      )}
    </div>
  );
});

/* ------------------------------ side panels ------------------------------ */

function PanelShell({ title, onClose, children }: { title: string; onClose: () => void; children: React.ReactNode }) {
  return (
    <div className="anim-fade absolute inset-0 z-20 flex flex-col" style={{ background: "var(--surface)" }}>
      <div className="border-line flex items-center justify-between border-b px-3 py-2">
        <span className="font-heading text-sm font-semibold">{title}</span>
        <button className="btn btn-ghost btn-icon" onClick={onClose} aria-label="Fechar painel">
          <Icon name="x" size={16} />
        </button>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto">{children}</div>
    </div>
  );
}

function MiniList({ list, meId, myHandle, h24, loading, empty }: { list: Message[]; meId: string; myHandle: string; h24: boolean; loading?: boolean; empty: string }) {
  if (loading) return <div className="text-muted flex justify-center p-8"><Spinner /></div>;
  if (!list.length) return <Empty icon="search" title={empty} />;
  return (
    <div className="py-2">
      {list.map((m) => (
        <div key={m.id} className="px-3 py-1.5">
          <div className="text-muted text-[0.7rem]">
            <b style={{ color: m.author.accent }}>{m.author.displayName}</b> · {fmtDay(m.createdAt)} {fmtTime(m.createdAt, h24)}
          </div>
          <div className="text-sm">
            <RichText text={m.content || (m.attachments[0] ? `📎 ${m.attachments[0].name}` : "")} me={myHandle} />
          </div>
          <MessageAtt m={m} />
          <div className="border-line mt-1.5 border-b" />
        </div>
      ))}
      <span className="hidden">{meId}</span>
    </div>
  );
}
const MessageAtt = ({ m }: { m: Message }) => <>{m.attachments.map((a) => <AttachmentView key={a.fileId} att={a} />)}</>;

function SearchPanel({ convId, onClose, meId, myHandle, h24 }: { convId: string; onClose: () => void; meId: string; myHandle: string; h24: boolean }) {
  const [q, setQ] = useState("");
  const [author, setAuthor] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [res, setRes] = useState<Message[] | null>(null);
  const [busy, setBusy] = useState(false);
  const run = async () => {
    if (!q && !author && !from && !to) return;
    setBusy(true);
    try {
      const qs = new URLSearchParams({ limit: "50" });
      if (q) qs.set("q", q);
      if (author) qs.set("author", author);
      if (from) qs.set("from", from);
      if (to) qs.set("to", to);
      setRes((await api(`/conversations/${convId}/messages?${qs}`)).messages.reverse());
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
    }
  };
  return (
    <PanelShell title="Pesquisar na conversa" onClose={onClose}>
      <form className="space-y-2 p-3" onSubmit={(e) => { e.preventDefault(); void run(); }}>
        <input className="input" placeholder="Texto…" value={q} onChange={(e) => setQ(e.target.value)} autoFocus aria-label="Texto" />
        <input className="input" placeholder="Por usuário (nome ou @)" value={author} onChange={(e) => setAuthor(e.target.value)} aria-label="Usuário" />
        <div className="grid grid-cols-2 gap-2">
          <label className="text-muted text-xs">De<input type="date" className="input mt-1" value={from} onChange={(e) => setFrom(e.target.value)} /></label>
          <label className="text-muted text-xs">Até<input type="date" className="input mt-1" value={to} onChange={(e) => setTo(e.target.value)} /></label>
        </div>
        <button className="btn btn-primary w-full" disabled={busy}>{busy ? <Spinner size={14} /> : "Pesquisar"}</button>
      </form>
      {res && <MiniList list={res} meId={meId} myHandle={myHandle} h24={h24} empty="Nenhuma mensagem encontrada" />}
    </PanelShell>
  );
}

function LoadedPanel({ title, path, onClose, meId, myHandle, h24, empty, pick }: { title: string; path: string; onClose: () => void; meId: string; myHandle: string; h24: boolean; empty: string; pick?: (m: Message) => void }) {
  const [list, setList] = useState<Message[] | null>(null);
  useEffect(() => {
    api(path).then((d) => setList(d.messages)).catch((e) => { fail(e); setList([]); });
  }, [path]);
  return (
    <PanelShell title={title} onClose={onClose}>
      <MiniList list={list ?? []} loading={!list} meId={meId} myHandle={myHandle} h24={h24} empty={empty} />
      {pick && list && list.length > 0 && (
        <div className="p-3">
          <button className="btn w-full" onClick={() => pick(list[list.length - 1])}>
            <Icon name="reply" size={14} /> Responder na thread
          </button>
        </div>
      )}
    </PanelShell>
  );
}

function GifPicker({ onPick, onClose }: { onPick: (url: string) => void; onClose: () => void }) {
  const [q, setQ] = useState("");
  const [data, setData] = useState<{ configured: boolean; provider?: string; results: { id: string; url: string; preview: string }[]; error?: string } | null>(null);
  const [direct, setDirect] = useState("");
  useEffect(() => {
    const t = setTimeout(() => api(`/gifs?q=${encodeURIComponent(q)}`).then(setData).catch(() => setData({ configured: false, results: [] })), q ? 400 : 0);
    return () => clearTimeout(t);
  }, [q]);
  return (
    <PanelShell title="GIFs" onClose={onClose}>
      <div className="space-y-3 p-3">
        {data?.configured && <input className="input" placeholder={`Buscar GIFs (${data.provider})…`} value={q} onChange={(e) => setQ(e.target.value)} autoFocus />}
        {data && !data.configured && (
          <div className="bg-accent-soft r p-3 text-xs leading-relaxed">
            A busca de GIFs requer uma chave de API (<code className="msg-code">GIPHY_API_KEY</code> ou <code className="msg-code">TENOR_API_KEY</code> no servidor) — veja o README. Enquanto isso, cole o link direto (https) de um GIF abaixo.
          </div>
        )}
        {data?.error && <div className="text-xs text-red-400">{data.error}</div>}
        <div className="columns-2 gap-2">
          {data?.results.map((g) => (
            <button key={g.id} className="mb-2 block w-full overflow-hidden rounded-lg" onClick={() => onPick(g.url)}>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={g.preview} alt="GIF" loading="lazy" referrerPolicy="no-referrer" className="w-full" />
            </button>
          ))}
        </div>
        <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); if (direct.trim()) onPick(direct.trim()); }}>
          <input className="input" placeholder="https://…/animacao.gif" value={direct} onChange={(e) => setDirect(e.target.value)} />
          <button className="btn">Enviar</button>
        </form>
      </div>
    </PanelShell>
  );
}

/* --------------------------------- thread -------------------------------- */

export function ChatThread({ conversationId, embedded, mentionUsers, roomRole }: { conversationId: string; embedded?: boolean; mentionUsers?: UserLite[]; roomRole?: string | null }) {
  const prefs = usePrefs();
  const me = app.use((s) => s.me)!;
  const conv = app.use((s) => s.conversations[conversationId]);
  const list = app.use((s) => s.messages[conversationId]) ?? EMPTY;
  const hasMore = app.use((s) => s.hasMore[conversationId]);
  const loaded = app.use((s) => s.loaded[conversationId]);
  const typing = app.use((s) => s.typing[conversationId]);
  const favIds = app.use((s) => s.favoriteIds);
  const blocked = app.use((s) => s.friends.blocked);
  const [text, setText] = useState("");
  const [reply, setReply] = useState<Message | null>(null);
  const [editing, setEditing] = useState<number | null>(null);
  const [panel, setPanel] = useState<null | "emoji" | "sticker" | "gif" | "search" | "pins" | "favs" | "thread">(null);
  const [threadRoot, setThreadRoot] = useState(0);
  const [pending, setPending] = useState<Pending[]>([]);
  const [sending, setSending] = useState(false);
  const [fwd, setFwd] = useState<Message | null>(null);
  const [report, setReport] = useState<Message | null>(null);
  const [del, setDel] = useState<Message | null>(null);
  const [limit, setLimit] = useState(prefs.maxRendered);
  const [dragOver, setDragOver] = useState(false);
  const [mention, setMention] = useState<{ q: string; idx: number } | null>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const ta = useRef<HTMLTextAreaElement>(null);
  const stick = useRef(true);
  const lastTyping = useRef(0);
  const pid = useRef(1);

  useEffect(() => {
    setVisible(conversationId, true);
    loadMessages(conversationId).catch(fail);
    setLimit(prefs.maxRendered);
    return () => setVisible(conversationId, false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [conversationId]);

  // drafts (IndexedDB)
  useEffect(() => {
    let alive = true;
    setText("");
    idbGet<string>("drafts", conversationId).then((d) => alive && d && setText(d));
    return () => {
      alive = false;
    };
  }, [conversationId]);
  useEffect(() => {
    const t = setTimeout(() => (text ? idbSet("drafts", conversationId, text) : idbDel("drafts", conversationId)), 400);
    return () => clearTimeout(t);
  }, [text, conversationId]);

  useEffect(() => {
    const el = ta.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = Math.min(el.scrollHeight, 160) + "px";
  }, [text]);

  const visibleList = useMemo(() => {
    const hidden = prefs.hideBlocked ? new Set(blocked.map((b) => b.id)) : new Set<string>();
    const l = list.filter((m) => !hidden.has(m.author.id));
    return l.length > limit ? l.slice(l.length - limit) : l;
  }, [list, blocked, prefs.hideBlocked, limit]);

  useLayoutEffect(() => {
    const el = scroller.current;
    if (el && stick.current) el.scrollTop = el.scrollHeight;
  }, [visibleList.length, loaded, panel]);
  useEffect(() => {
    const last = list[list.length - 1];
    if (last?.author.id === me.id) stick.current = true;
  }, [list, me.id]);

  const roomRoleRes = roomRole ?? (conv?.kind === "room" ? app.get().rooms[conv.roomId ?? ""]?.role : null);
  const isMod = roomRoleRes === "owner" || roomRoleRes === "mod";
  const members = mentionUsers ?? conv?.members ?? [];
  const mentionList = mention ? members.filter((u) => u.id !== me.id && (u.handle.startsWith(mention.q.toLowerCase()) || u.displayName.toLowerCase().startsWith(mention.q.toLowerCase()))).slice(0, 6) : [];

  const onScroll = () => {
    const el = scroller.current;
    if (el) stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
  };

  const startUpload = useCallback((files: File[]) => {
    for (const f of files.slice(0, 8)) {
      const id = pid.current++;
      if (f.size > 10 * 1048576) {
        setPending((p) => [...p, { id, name: f.name, progress: 0, error: "Arquivo maior que 10 MB." }]);
        continue;
      }
      if (BLOCKED_EXT.test(f.name)) {
        setPending((p) => [...p, { id, name: f.name, progress: 0, error: "Tipo de arquivo não permitido." }]);
        continue;
      }
      const up = upload(f, (pr) => setPending((p) => p.map((x) => (x.id === id ? { ...x, progress: pr } : x))));
      setPending((p) => [...p, { id, name: f.name, progress: 0, abort: up.abort }]);
      up.promise
        .then((att) => setPending((p) => p.map((x) => (x.id === id ? { ...x, att, progress: 1 } : x))))
        .catch((e) => setPending((p) => p.map((x) => (x.id === id ? { ...x, error: errMsg(e) } : x))));
    }
  }, []);

  const post = async (body: { content?: string; kind?: string; attachments?: { fileId: string }[]; replyToId?: number }) => {
    const d = await api(`/conversations/${conversationId}/messages`, { body });
    upsertMessage(d.message);
    stick.current = true;
  };

  const send = async () => {
    const content = text.trim();
    const atts = pending.filter((p) => p.att).map((p) => ({ fileId: p.att!.fileId }));
    if (sending || (!content && !atts.length) || pending.some((p) => !p.att && !p.error)) return;
    setSending(true);
    try {
      await post({ content, attachments: atts, replyToId: reply?.id });
      setText("");
      setReply(null);
      setPending((p) => p.filter((x) => x.error));
      setMention(null);
    } catch (e) {
      fail(e);
    } finally {
      setSending(false);
      ta.current?.focus();
    }
  };

  const wrap = (a: string, b = a) => {
    const el = ta.current;
    if (!el) return;
    const s = el.selectionStart;
    const e = el.selectionEnd;
    setText(text.slice(0, s) + a + text.slice(s, e) + b + text.slice(e));
    requestAnimationFrame(() => {
      el.focus();
      el.setSelectionRange(s + a.length, e + a.length);
    });
  };
  const insert = (t: string) => {
    const el = ta.current;
    const s = el?.selectionStart ?? text.length;
    setText(text.slice(0, s) + t + text.slice(el?.selectionEnd ?? s));
    requestAnimationFrame(() => {
      el?.focus();
      el?.setSelectionRange(s + t.length, s + t.length);
    });
  };

  const onChange = (v: string) => {
    setText(v);
    const caret = ta.current?.selectionStart ?? v.length;
    const m = v.slice(0, caret).match(/(?:^|\s)@([a-zA-Z0-9_]*)$/);
    setMention(m ? { q: m[1], idx: 0 } : null);
    if (v && Date.now() - lastTyping.current > 3000) {
      lastTyping.current = Date.now();
      api(`/conversations/${conversationId}/typing`, { body: {} }).catch(() => {});
    }
  };
  const chooseMention = (u: UserLite) => {
    const caret = ta.current?.selectionStart ?? text.length;
    const before = text.slice(0, caret).replace(/@[a-zA-Z0-9_]*$/, `@${u.handle} `);
    setText(before + text.slice(caret));
    setMention(null);
    requestAnimationFrame(() => ta.current?.focus());
  };

  const typers = Object.entries(typing ?? {}).filter(([id]) => id !== me.id).map(([, v]) => v.name);
  const title = convTitle(conv, me.id);
  const other = convOther(conv, me.id);
  const otherPresence = usePresence(other ?? { id: "", presence: "offline" });

  const rows = useMemo(() => {
    let lastDay = "";
    return visibleList.map((m, i) => {
      const prev = visibleList[i - 1];
      const day = new Date(m.createdAt).toDateString();
      const newDay = day !== lastDay;
      lastDay = day;
      const grouped = !newDay && !!prev && prev.author.id === m.author.id && prev.kind !== "system" && prev.kind !== "activity" && !m.replyTo && new Date(m.createdAt).getTime() - new Date(prev.createdAt).getTime() < 5 * 60_000;
      return { m, grouped, newDay };
    });
  }, [visibleList]);

  if (!conv) return <Empty icon="chat" title="Conversa indisponível" desc="Você pode não ter mais acesso a ela." />;
  const readOnly = false;
  const panelProps = { meId: me.id, myHandle: me.handle, h24: prefs.hour24 };

  return (
    <div className="relative flex h-full min-h-0 flex-col" onDragOver={(e) => { e.preventDefault(); setDragOver(true); }} onDragLeave={() => setDragOver(false)} onDrop={(e) => { e.preventDefault(); setDragOver(false); startUpload([...e.dataTransfer.files]); }}>
      <div className="border-line flex h-11 shrink-0 items-center gap-2 border-b px-3">
        {!embedded && (
          <>
            {other ? <Avatar user={other} size={28} showPresence /> : <Icon name={conv.kind === "room" ? "rooms" : "users"} className="text-accent" />}
            <div className="min-w-0 flex-1">
              <div className="font-heading truncate text-sm font-semibold">{title}</div>
              <div className="text-muted truncate text-[0.68rem] leading-none">{other ? (other.statusText || AVAILABILITY_LABEL[otherPresence]) : conv.kind === "group" ? `${conv.members.length} participantes` : "Sala"}</div>
            </div>
          </>
        )}
        {embedded && <div className="flex-1" />}
        <div className="flex items-center">
          <button className="btn btn-ghost btn-icon" title="Pesquisar" aria-label="Pesquisar" onClick={() => setPanel("search")}><Icon name="search" size={16} /></button>
          <button className="btn btn-ghost btn-icon" title="Mensagens fixadas" aria-label="Fixadas" onClick={() => setPanel("pins")}><Icon name="pin" size={16} /></button>
          <button className="btn btn-ghost btn-icon" title="Favoritas" aria-label="Favoritas" onClick={() => setPanel("favs")}><Icon name="star" size={16} /></button>
          <button className="btn btn-ghost btn-icon" title="Atividades da conversa" aria-label="Atividades" onClick={() => openApp("activities", { conversationId })}><Icon name="game" size={16} /></button>
          <Dropdown
            trigger={<Icon name="more" size={16} />}
            items={[
              { label: conv.muted ? "Reativar notificações" : "Silenciar conversa", icon: "bellOff", onClick: () => api(`/conversations/${conversationId}/member`, { method: "PATCH", body: { muted: !conv.muted } }).catch(fail) },
              { label: "Abrir em janela própria", icon: "layout", hidden: embedded || conv.kind === "room", onClick: () => openApp("chat", { conversationId }) },
              { label: "Sair do grupo", icon: "logout", danger: true, hidden: conv.kind !== "group", onClick: () => api(`/conversations/${conversationId}/leave`, { body: {} }).then(refreshConversations).catch(fail) },
            ]}
          />
        </div>
      </div>

      <div ref={scroller} onScroll={onScroll} className="min-h-0 flex-1 overflow-y-auto py-2" aria-live="polite" aria-label="Mensagens">
        {!loaded && <div className="text-muted flex justify-center p-8"><Spinner /></div>}
        {loaded && (hasMore || list.length > limit) && (
          <div className="flex justify-center py-2">
            <button className="btn" onClick={() => (list.length > limit ? setLimit((l) => l + 100) : loadMessages(conversationId, { before: list[0]?.id }).catch(fail))}>
              Carregar mensagens anteriores
            </button>
          </div>
        )}
        {loaded && list.length === 0 && <Empty icon="chat" title="Comece a conversa" desc="Ainda não há mensagens aqui. Diga olá! 👋" />}
        {rows.map(({ m, grouped, newDay }) => (
          <div key={m.id}>
            {newDay && (
              <div className="text-muted my-2 flex items-center gap-3 px-4 text-[0.68rem]">
                <div className="bg-line h-px flex-1" />
                {fmtDay(m.createdAt)}
                <div className="bg-line h-px flex-1" />
              </div>
            )}
            <MessageItem
              m={m}
              grouped={grouped}
              meId={me.id}
              myHandle={me.handle}
              fav={favIds.includes(m.id)}
              canPin={conv.kind !== "room" || isMod}
              canModDelete={isMod}
              editing={editing === m.id}
              compact={prefs.compactMessages}
              h24={prefs.hour24}
              onReply={(x) => { setReply(x); ta.current?.focus(); }}
              onEdit={(x) => setEditing(x?.id ?? null)}
              onThread={(id) => { setThreadRoot(id); setPanel("thread"); }}
              onForward={setFwd}
              onReport={setReport}
              onDelete={setDel}
              readOnly={readOnly}
            />
          </div>
        ))}
      </div>

      <div className="text-muted h-5 shrink-0 px-4 text-[0.7rem]" aria-live="polite">
        {prefs.showTyping && typers.length > 0 && <span className="anim-fade">{typers.slice(0, 2).join(", ")} {typers.length > 1 ? "estão digitando…" : "está digitando…"}</span>}
      </div>

      {/* composer */}
      <div className="border-line shrink-0 border-t p-2.5">
        {reply && (
          <div className="bg-surface2 r-sm mb-2 flex items-center gap-2 px-3 py-1.5 text-xs">
            <Icon name="reply" size={13} className="text-accent" />
            <span className="min-w-0 flex-1 truncate">Respondendo a <b>{reply.author.displayName}</b>: {reply.content.slice(0, 80) || "anexo"}</span>
            <button onClick={() => setReply(null)} aria-label="Cancelar resposta"><Icon name="x" size={14} /></button>
          </div>
        )}
        {pending.length > 0 && (
          <div className="mb-2 flex flex-wrap gap-2">
            {pending.map((p) => (
              <div key={p.id} className={cx("bd r-sm flex min-w-40 max-w-60 items-center gap-2 bg-surface2 px-2.5 py-1.5 text-xs", p.error && "!border-red-500/60")}>
                <Icon name={p.error ? "ban" : p.att ? "check" : "upload"} size={14} className={p.error ? "text-red-400" : p.att ? "text-emerald-400" : "text-accent"} />
                <div className="min-w-0 flex-1">
                  <div className="truncate">{p.name}</div>
                  {p.error ? <div className="truncate text-red-400">{p.error}</div> : !p.att ? <div className="bg-line mt-1 h-1 overflow-hidden rounded-full"><div className="bg-accent-grad h-full transition-all" style={{ width: `${Math.round(p.progress * 100)}%` }} /></div> : <div className="text-muted">{fmtBytes(p.att.size)}</div>}
                </div>
                <button aria-label="Remover anexo" onClick={() => { p.abort?.(); setPending((x) => x.filter((y) => y.id !== p.id)); }}><Icon name="x" size={13} /></button>
              </div>
            ))}
          </div>
        )}
        {mention && mentionList.length > 0 && (
          <div className="glass r mb-1 overflow-hidden">
            {mentionList.map((u) => (
              <button key={u.id} className="row w-full text-left" onClick={() => chooseMention(u)}>
                <Avatar user={u} size={22} />
                <span className="text-sm">{u.displayName}</span>
                <span className="text-muted text-xs">@{u.handle}</span>
              </button>
            ))}
          </div>
        )}
        <div className="bd r flex items-end gap-1 bg-surface2/60 p-1.5 focus-within:border-accent">
          <label className="btn btn-ghost btn-icon cursor-pointer" title="Anexar arquivo" aria-label="Anexar arquivo">
            <Icon name="clip" size={17} />
            <input type="file" multiple className="hidden" onChange={(e) => { startUpload([...(e.target.files ?? [])]); e.target.value = ""; }} />
          </label>
          <textarea
            ref={ta}
            value={text}
            rows={1}
            maxLength={4000}
            onChange={(e) => onChange(e.target.value)}
            onPaste={(e) => {
              const fs = [...e.clipboardData.files];
              if (fs.length) {
                e.preventDefault();
                startUpload(fs);
              }
            }}
            onKeyDown={(e) => {
              if (mention && mentionList.length && (e.key === "Tab" || e.key === "Enter")) {
                e.preventDefault();
                chooseMention(mentionList[0]);
                return;
              }
              if (e.key === "Escape") {
                setMention(null);
                setReply(null);
              }
              const ctrl = e.ctrlKey || e.metaKey;
              if (e.key === "Enter" && !e.shiftKey && (prefs.enterToSend ? !ctrl : ctrl)) {
                e.preventDefault();
                void send();
              } else if (ctrl && e.key.toLowerCase() === "b") {
                e.preventDefault();
                wrap("**");
              } else if (ctrl && e.key.toLowerCase() === "i") {
                e.preventDefault();
                wrap("*");
              }
            }}
            placeholder={`Mensagem para ${conv.kind === "dm" ? title : conv.kind === "room" ? "a sala" : title}…`}
            className="max-h-40 min-h-9 flex-1 resize-none bg-transparent px-2 py-2 text-sm outline-none"
            aria-label="Escrever mensagem"
            spellCheck
          />
          <div className="hidden items-center sm:flex">
            <button className="btn btn-ghost btn-icon" onClick={() => wrap("**")} title="Negrito (Ctrl+B)" aria-label="Negrito"><b className="text-xs">B</b></button>
            <button className="btn btn-ghost btn-icon" onClick={() => wrap("*")} title="Itálico (Ctrl+I)" aria-label="Itálico"><i className="text-xs">I</i></button>
            <button className="btn btn-ghost btn-icon" onClick={() => wrap("```\n", "\n```")} title="Bloco de código" aria-label="Bloco de código"><span className="font-mono text-[0.7rem]">{"</>"}</span></button>
            <button className="btn btn-ghost btn-icon" onClick={() => wrap("||")} title="Spoiler" aria-label="Spoiler"><Icon name="eye" size={15} /></button>
          </div>
          <button className="btn btn-ghost btn-icon" onClick={() => setPanel("emoji")} title="Emojis" aria-label="Emojis"><Icon name="smile" size={17} /></button>
          <button className="btn btn-ghost btn-icon" onClick={() => setPanel("sticker")} title="Figurinhas" aria-label="Figurinhas"><Icon name="image" size={17} /></button>
          <button className="btn btn-ghost btn-icon text-[0.65rem] font-bold" onClick={() => setPanel("gif")} title="GIFs" aria-label="GIFs">GIF</button>
          <button className="btn btn-primary btn-icon" onClick={send} disabled={sending || (!text.trim() && !pending.some((p) => p.att))} aria-label="Enviar">
            {sending ? <Spinner size={15} /> : <Icon name="send" size={16} />}
          </button>
        </div>
      </div>

      {dragOver && <div className="bg-accent-soft pointer-events-none absolute inset-0 z-30 flex items-center justify-center border-2 border-dashed border-accent text-sm font-semibold">Solte para anexar</div>}

      {panel === "emoji" && (
        <PanelShell title="Emojis" onClose={() => setPanel(null)}>
          <div className="grid grid-cols-8 gap-1 p-3">
            {EMOJIS.map((e) => (
              <button key={e} className="rounded p-1.5 text-xl hover:bg-surface2" onClick={() => { insert(e); setPanel(null); }}>{e}</button>
            ))}
          </div>
        </PanelShell>
      )}
      {panel === "sticker" && (
        <PanelShell title="Figurinhas" onClose={() => setPanel(null)}>
          <div className="grid grid-cols-3 gap-2 p-3">
            {STICKERS.map((s) => (
              <button key={s.id} className="r flex flex-col items-center gap-1 py-3 transition-transform hover:scale-105" style={{ background: `${s.bg}2a`, border: `1px solid ${s.bg}66` }} onClick={() => { setPanel(null); post({ kind: "sticker", content: s.id }).catch(fail); }}>
                <span style={{ fontSize: 38 }}>{s.emoji}</span>
                <span className="text-[0.7rem] font-semibold">{s.label}</span>
              </button>
            ))}
          </div>
        </PanelShell>
      )}
      {panel === "gif" && <GifPicker onClose={() => setPanel(null)} onPick={(url) => { setPanel(null); post({ kind: "gif", content: url }).catch(fail); }} />}
      {panel === "search" && <SearchPanel convId={conversationId} onClose={() => setPanel(null)} {...panelProps} />}
      {panel === "pins" && <LoadedPanel title="Mensagens fixadas" path={`/conversations/${conversationId}/messages?pinned=1&limit=50`} onClose={() => setPanel(null)} empty="Nenhuma mensagem fixada" {...panelProps} />}
      {panel === "favs" && <LoadedPanel title="Mensagens favoritas" path="/favorites" onClose={() => setPanel(null)} empty="Você ainda não favoritou mensagens" {...panelProps} />}
      {panel === "thread" && <LoadedPanel title="Respostas encadeadas" path={`/conversations/${conversationId}/messages?thread=${threadRoot}&limit=100`} onClose={() => setPanel(null)} empty="Sem respostas" pick={(m) => { setReply(m); setPanel(null); ta.current?.focus(); }} {...panelProps} />}

      <ForwardModal m={fwd} onClose={() => setFwd(null)} />
      <ReportModal open={!!report} onClose={() => setReport(null)} target={{ messageId: report?.id, userId: report?.author.id }} />
      <Confirm open={!!del} title="Apagar mensagem" text="Esta ação não pode ser desfeita." danger confirmLabel="Apagar" onClose={() => setDel(null)} onConfirm={() => del && api(`/messages/${del.id}`, { method: "DELETE" }).catch(fail)} />
    </div>
  );
}

function ForwardModal({ m, onClose }: { m: Message | null; onClose: () => void }) {
  const convs = app.use((s) => s.conversations);
  const me = app.use((s) => s.me);
  const list = Object.values(convs).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  return (
    <Modal open={!!m} onClose={onClose} title="Encaminhar para…">
      <div className="max-h-72 space-y-1 overflow-y-auto">
        {list.map((c) => (
          <button key={c.id} className="row w-full text-left" onClick={async () => {
            try {
              await api(`/messages/${m!.id}/forward`, { body: { conversationId: c.id } });
              toast({ kind: "success", title: "Mensagem encaminhada." }, 2000);
              onClose();
            } catch (e) {
              fail(e);
            }
          }}>
            <Icon name={c.kind === "room" ? "rooms" : c.kind === "group" ? "users" : "chat"} className="text-accent" />
            <span className="truncate text-sm">{convTitle(c, me?.id)}</span>
          </button>
        ))}
      </div>
    </Modal>
  );
}

/* ------------------------------ chats app ------------------------------- */

function useWidth() {
  const ref = useRef<HTMLDivElement>(null);
  const [w, setW] = useState(900);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setW(el.clientWidth));
    ro.observe(el);
    setW(el.clientWidth);
    return () => ro.disconnect();
  }, []);
  return [ref, w] as const;
}

function ConvRow({ c, meId, selected, onClick }: { c: Conversation; meId: string; selected: boolean; onClick: () => void }) {
  const other = convOther(c, meId);
  return (
    <button className={cx("row w-full text-left", selected && "sel")} onClick={onClick}>
      {other ? <Avatar user={other} size={38} showPresence /> : <span className="bg-accent-soft text-accent flex h-[38px] w-[38px] shrink-0 items-center justify-center rounded-full"><Icon name={c.kind === "room" ? "rooms" : "users"} size={18} /></span>}
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-1.5">
          <span className={cx("truncate text-sm", c.unread > 0 ? "font-semibold" : "font-medium")}>{convTitle(c, meId)}</span>
          {c.muted && <Icon name="bellOff" size={11} className="text-muted" />}
          <span className="text-muted ml-auto shrink-0 text-[0.65rem]">{c.lastMessage ? relTime(c.lastMessage.at) : ""}</span>
        </div>
        <div className="flex items-center gap-1">
          <span className={cx("truncate text-xs", c.unread > 0 ? "text-fg" : "text-muted")}>{c.lastMessage ? (c.kind !== "dm" ? `${c.lastMessage.authorName.split(" ")[0]}: ` : "") + c.lastMessage.snippet : "Sem mensagens"}</span>
          {c.unread > 0 && !c.muted && <span className="badge ml-auto">{c.unread > 99 ? "99+" : c.unread}</span>}
        </div>
      </div>
    </button>
  );
}

export default function Chats({ params }: AppProps) {
  const me = app.use((s) => s.me)!;
  const convs = app.use((s) => s.conversations);
  const friends = app.use((s) => s.friends.friends);
  const [sel, setSel] = useState<string | null>(params.conversationId ?? null);
  const [q, setQ] = useState("");
  const [tab, setTab] = useState<"all" | "dm" | "group" | "room">("all");
  const [newOpen, setNewOpen] = useState<null | "dm" | "group">(null);
  const [title, setTitle] = useState("");
  const [picked, setPicked] = useState<string[]>([]);
  const [wrapRef, width] = useWidth();
  const narrow = width < 560;

  useEffect(() => {
    if (params.conversationId) setSel(params.conversationId);
  }, [params.conversationId]);

  const list = useMemo(
    () =>
      Object.values(convs)
        .filter((c) => (tab === "all" || c.kind === tab) && (!q || convTitle(c, me.id).toLowerCase().includes(q.toLowerCase())))
        .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)),
    [convs, q, tab, me.id],
  );
  const selected = sel ? convs[sel] : undefined;

  const listPane = (
    <div className={cx("border-line flex min-h-0 flex-col border-r", narrow ? "w-full" : "w-64 shrink-0")}>
      <div className="flex items-center gap-1.5 p-2">
        <input className="input" placeholder="Buscar conversas…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Buscar conversas" />
        <Dropdown
          trigger={<Icon name="plus" size={16} />}
          items={[
            { label: "Nova mensagem", icon: "chat", onClick: () => setNewOpen("dm") },
            { label: "Novo grupo", icon: "users", onClick: () => setNewOpen("group") },
          ]}
        />
      </div>
      <div className="flex gap-1 px-2 pb-2">
        {([["all", "Todas"], ["dm", "Privadas"], ["group", "Grupos"], ["room", "Salas"]] as const).map(([id, l]) => (
          <button key={id} onClick={() => setTab(id)} className={cx("chip", tab === id && "!bg-accent-soft !text-accent !border-transparent")}>{l}</button>
        ))}
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-1.5 pb-2">
        {list.length === 0 && (
          <Empty icon="chat" title={q ? "Nada encontrado" : "Nenhuma conversa"} desc={q ? undefined : "Inicie uma conversa com um amigo ou crie um grupo."}>
            {!q && <button className="btn btn-primary mt-1" onClick={() => setNewOpen("dm")}>Nova mensagem</button>}
          </Empty>
        )}
        {list.map((c) => (
          <ConvRow key={c.id} c={c} meId={me.id} selected={sel === c.id} onClick={() => (c.kind === "room" && c.roomId ? openApp("room", { roomId: c.roomId }) : setSel(c.id))} />
        ))}
      </div>
    </div>
  );

  return (
    <div ref={wrapRef} className="flex h-full min-h-0">
      {(!narrow || !selected) && listPane}
      {(!narrow || selected) && (
        <div className="relative min-w-0 flex-1">
          {narrow && selected && (
            <button className="btn btn-ghost absolute left-1 top-1 z-30 !p-1.5" onClick={() => setSel(null)} aria-label="Voltar à lista"><Icon name="left" size={16} /></button>
          )}
          {selected ? (
            <div className={cx("h-full", narrow && "[&_.font-heading:first-child]:ml-6")}><ChatThread key={selected.id} conversationId={selected.id} /></div>
          ) : (
            <Empty icon="chat" title="Selecione uma conversa" desc="Escolha uma conversa à esquerda ou inicie uma nova." />
          )}
        </div>
      )}
      <Modal open={newOpen === "dm"} onClose={() => setNewOpen(null)} title="Nova mensagem">
        <div className="max-h-72 space-y-1 overflow-y-auto">
          {friends.length === 0 && <div className="text-muted text-sm">Adicione amigos primeiro para conversar com eles.</div>}
          {friends.map((f) => (
            <button key={f.user.id} className="row w-full text-left" onClick={async () => { const id = await openDm(f.user.id); if (id) { setSel(id); setNewOpen(null); } }}>
              <Avatar user={f.user} size={30} showPresence />
              <span className="text-sm">{f.user.displayName}</span>
            </button>
          ))}
        </div>
      </Modal>
      <Modal open={newOpen === "group"} onClose={() => setNewOpen(null)} title="Novo grupo">
        <div className="space-y-3">
          <input className="input" placeholder="Nome do grupo" value={title} onChange={(e) => setTitle(e.target.value)} maxLength={50} />
          <div className="max-h-56 space-y-1 overflow-y-auto">
            {friends.length === 0 && <div className="text-muted text-sm">Você precisa de amigos para criar um grupo.</div>}
            {friends.map((f) => (
              <label key={f.user.id} className="row">
                <input type="checkbox" checked={picked.includes(f.user.id)} onChange={(e) => setPicked((p) => (e.target.checked ? [...p, f.user.id] : p.filter((x) => x !== f.user.id)))} />
                <Avatar user={f.user} size={26} />
                <span className="text-sm">{f.user.displayName}</span>
              </label>
            ))}
          </div>
          <button
            className="btn btn-primary w-full"
            disabled={!title.trim() || !picked.length}
            onClick={async () => {
              try {
                const d = await api("/conversations/group", { body: { title, memberIds: picked } });
                app.set((s) => ({ conversations: { ...s.conversations, [d.conversation.id]: d.conversation } }));
                setSel(d.conversation.id);
                setNewOpen(null);
                setTitle("");
                setPicked([]);
              } catch (e) {
                fail(e);
              }
            }}
          >
            Criar grupo
          </button>
        </div>
      </Modal>
    </div>
  );
}

export function ChatWindow({ params }: AppProps) {
  return <ChatThread key={params.conversationId} conversationId={params.conversationId} />;
}
