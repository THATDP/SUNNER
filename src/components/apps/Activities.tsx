"use client";
import { useCallback, useEffect, useState } from "react";
import { api } from "@/lib/api";
import { app, convTitle, fail, toast } from "@/lib/app-state";
import { bus } from "@/lib/store";
import type { Activity, UserLite } from "@/lib/types";
import { Avatar, Empty, Icon, Spinner, Tabs, cx } from "../ui";
import type { AppProps } from "../shared";

export function useActivities(conversationId: string, kind?: string) {
  const [list, setList] = useState<Activity[] | null>(null);
  const load = useCallback(() => {
    api(`/conversations/${conversationId}/activities${kind ? `?kind=${kind}` : ""}`).then((d) => setList(d.activities)).catch(fail);
  }, [conversationId, kind]);
  useEffect(() => {
    setList(null);
    load();
    const off = bus.on<{ conversationId: string }>("activity", (e) => e.conversationId === conversationId && load());
    const off2 = bus.on("reconnected", load);
    return () => {
      off();
      off2();
    };
  }, [conversationId, load]);
  return { list, load };
}

export function ConversationPicker({ value, onChange }: { value: string; onChange: (id: string) => void }) {
  const convs = app.use((s) => s.conversations);
  const me = app.use((s) => s.me);
  const list = Object.values(convs).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  if (!list.length) return <div className="text-muted p-3 text-xs">Você precisa de uma conversa, grupo ou sala para usar atividades. Entre em uma sala ou fale com um amigo.</div>;
  return (
    <div className="border-line flex items-center gap-2 border-b p-2">
      <span className="label shrink-0">Em</span>
      <select className="input" value={value} onChange={(e) => onChange(e.target.value)} aria-label="Conversa">
        {list.map((c) => (
          <option key={c.id} value={c.id}>
            {c.kind === "room" ? "🏠 " : c.kind === "group" ? "👥 " : "💬 "}
            {convTitle(c, me?.id)}
          </option>
        ))}
      </select>
    </div>
  );
}

const post = async (path: string, body: unknown = {}, ok?: string) => {
  try {
    const d = await api(path, { body });
    if (ok) toast({ kind: "success", title: ok }, 2000);
    return d;
  } catch (e) {
    fail(e);
    return null;
  }
};

function Shell({ a, icon, title, children, canClose, extra }: { a: Activity; icon: string; title: string; children: React.ReactNode; canClose?: boolean; extra?: React.ReactNode }) {
  const me = app.use((s) => s.me)!;
  const mine = a.createdBy.id === me.id;
  return (
    <div className={cx("bd r anim-fade mb-2 bg-surface2/50 p-3", a.closed && "opacity-80")}>
      <div className="mb-2 flex items-center gap-2">
        <Icon name={icon} size={15} className="text-accent" />
        <span className="font-heading min-w-0 flex-1 truncate text-sm font-semibold">{title}</span>
        {a.closed && <span className="chip">encerrada</span>}
        {extra}
        {(mine || canClose) && !a.closed && (
          <button className="btn !py-0.5 text-xs" onClick={() => post(`/activities/${a.id}/close`)}>Encerrar</button>
        )}
        {(mine || canClose) && (
          <button className="btn btn-ghost btn-icon !p-1" aria-label="Excluir atividade" onClick={() => void del(a.id)}>
            <Icon name="trash" size={13} />
          </button>
        )}
      </div>
      {children}
      <div className="text-muted mt-2 text-[0.68rem]">por {a.createdBy.displayName}</div>
    </div>
  );
}
// Delete helper: actual DELETE (post helper above is only used for close)
async function del(id: string) {
  try {
    await api(`/activities/${id}`, { method: "DELETE" });
  } catch (e) {
    fail(e);
  }
}

function Names({ users }: { users: (UserLite | undefined)[] }) {
  const u = users.filter(Boolean) as UserLite[];
  if (!u.length) return <span className="text-muted text-xs">ninguém ainda</span>;
  return (
    <div className="flex flex-wrap gap-1">
      {u.map((x) => (
        <span key={x.id} className="chip !text-fg"><Avatar user={x} size={14} /> {x.displayName}</span>
      ))}
    </div>
  );
}

/* --------------------------------- poll --------------------------------- */

function PollForm({ cid, done }: { cid: string; done: () => void }) {
  const [q, setQ] = useState("");
  const [opts, setOpts] = useState(["", ""]);
  const [multiple, setMultiple] = useState(false);
  return (
    <form className="bd r mb-3 space-y-2 bg-surface2/40 p-3" onSubmit={async (e) => { e.preventDefault(); if (await post(`/conversations/${cid}/activities`, { kind: "poll", data: { question: q, options: opts.filter(Boolean), multiple } }, "Enquete criada!")) { setQ(""); setOpts(["", ""]); done(); } }}>
      <input className="input" placeholder="Pergunta da enquete" value={q} onChange={(e) => setQ(e.target.value)} maxLength={200} required />
      {opts.map((o, i) => (
        <input key={i} className="input" placeholder={`Opção ${i + 1}`} value={o} maxLength={80} onChange={(e) => setOpts(opts.map((x, j) => (j === i ? e.target.value : x)))} />
      ))}
      <div className="flex items-center gap-3 text-xs">
        {opts.length < 10 && <button type="button" className="btn" onClick={() => setOpts([...opts, ""])}>+ opção</button>}
        <label className="flex items-center gap-1.5"><input type="checkbox" checked={multiple} onChange={(e) => setMultiple(e.target.checked)} /> Múltipla escolha</label>
        <button className="btn btn-primary ml-auto" disabled={!q.trim() || opts.filter(Boolean).length < 2}>Criar enquete</button>
      </div>
    </form>
  );
}

function PollCard({ a }: { a: Activity }) {
  const opts = a.data.options as string[];
  const tallies = (a.summary.tallies as number[]) ?? [];
  const voters = (a.summary.voters as number) || 0;
  const mine = ((a.mine?.choices as number[]) ?? []);
  const multiple = a.data.multiple === true;
  const vote = (i: number) => {
    if (a.closed) return;
    const choices = multiple ? (mine.includes(i) ? mine.filter((x) => x !== i) : [...mine, i]) : [i];
    if (!choices.length) return;
    void post(`/activities/${a.id}/respond`, { value: { choices } });
  };
  return (
    <Shell a={a} icon="poll" title={a.data.question as string} extra={<span className="chip">{voters} voto(s)</span>}>
      <div className="space-y-1.5">
        {opts.map((o, i) => {
          const pct = voters ? Math.round((tallies[i] / voters) * 100) : 0;
          return (
            <button key={i} disabled={a.closed} onClick={() => vote(i)} className={cx("bd r-sm relative flex w-full items-center overflow-hidden px-3 py-2 text-left text-sm", mine.includes(i) && "!border-accent")}>
              <span className="bg-accent-soft absolute inset-y-0 left-0 transition-all" style={{ width: `${pct}%` }} />
              <span className="relative flex-1">{mine.includes(i) && "✓ "}{o}</span>
              <span className="text-muted relative text-xs tabular-nums">{tallies[i]} · {pct}%</span>
            </button>
          );
        })}
      </div>
      {multiple && !a.closed && <div className="text-muted mt-1 text-[0.68rem]">Você pode escolher várias opções.</div>}
    </Shell>
  );
}

/* --------------------------------- quiz --------------------------------- */

function QuizForm({ cid, done }: { cid: string; done: () => void }) {
  const [title, setTitle] = useState("");
  const [qs, setQs] = useState([{ q: "", options: ["", "", "", ""], correct: 0 }]);
  const upd = (i: number, p: Partial<(typeof qs)[0]>) => setQs(qs.map((x, j) => (j === i ? { ...x, ...p } : x)));
  const valid = qs.every((q) => q.q.trim() && q.options.filter(Boolean).length >= 2 && q.options[q.correct]);
  return (
    <form className="bd r mb-3 space-y-3 bg-surface2/40 p-3" onSubmit={async (e) => {
      e.preventDefault();
      const questions = qs.map((q) => {
        const kept = q.options.map((o, i) => ({ o, i })).filter((x) => x.o.trim());
        return { q: q.q, options: kept.map((x) => x.o), correct: kept.findIndex((x) => x.i === q.correct) };
      });
      if (await post(`/conversations/${cid}/activities`, { kind: "quiz", data: { title, questions } }, "Quiz criado!")) { setTitle(""); setQs([{ q: "", options: ["", "", "", ""], correct: 0 }]); done(); }
    }}>
      <input className="input" placeholder="Título do quiz" value={title} maxLength={80} onChange={(e) => setTitle(e.target.value)} />
      {qs.map((q, i) => (
        <div key={i} className="border-line space-y-1.5 border-l-2 pl-3">
          <input className="input" placeholder={`Pergunta ${i + 1}`} value={q.q} maxLength={200} onChange={(e) => upd(i, { q: e.target.value })} />
          {q.options.map((o, oi) => (
            <label key={oi} className="flex items-center gap-2">
              <input type="radio" name={`c${i}`} checked={q.correct === oi} onChange={() => upd(i, { correct: oi })} aria-label="Resposta correta" />
              <input className="input" placeholder={`Alternativa ${oi + 1}${q.correct === oi ? " (correta)" : ""}`} value={o} maxLength={80} onChange={(e) => upd(i, { options: q.options.map((x, k) => (k === oi ? e.target.value : x)) })} />
            </label>
          ))}
        </div>
      ))}
      <div className="flex gap-2">
        {qs.length < 10 && <button type="button" className="btn" onClick={() => setQs([...qs, { q: "", options: ["", "", "", ""], correct: 0 }])}>+ pergunta</button>}
        <button className="btn btn-primary ml-auto" disabled={!valid}>Criar quiz</button>
      </div>
    </form>
  );
}

function QuizCard({ a }: { a: Activity }) {
  const qs = a.data.questions as { q: string; options: string[]; correct?: number }[];
  const [ans, setAns] = useState<number[]>(qs.map(() => -1));
  const answered = !!a.mine;
  const board = (a.summary.board as { user?: UserLite; score: number }[]) ?? [];
  const myAns = (a.mine?.answers as number[]) ?? [];
  return (
    <Shell a={a} icon="target" title={`Quiz: ${a.data.title}`} extra={<span className="chip">{a.closed ? board.length : (a.summary.answered as number)} resposta(s)</span>}>
      {qs.map((q, i) => (
        <div key={i} className="mb-3">
          <div className="mb-1 text-sm font-medium">{i + 1}. {q.q}</div>
          <div className="grid gap-1">
            {q.options.map((o, oi) => {
              const isCorrect = a.closed && q.correct === oi;
              const picked = answered ? myAns[i] === oi : ans[i] === oi;
              return (
                <button key={oi} disabled={answered || a.closed} onClick={() => setAns(ans.map((x, j) => (j === i ? oi : x)))} className={cx("bd r-sm px-3 py-1.5 text-left text-sm", picked && "!border-accent bg-accent-soft", isCorrect && "!border-emerald-500 !bg-emerald-500/15")}>
                  {o} {isCorrect && "✓"}
                </button>
              );
            })}
          </div>
        </div>
      ))}
      {!answered && !a.closed && (
        <button className="btn btn-primary" disabled={ans.some((x) => x < 0)} onClick={() => post(`/activities/${a.id}/respond`, { value: { answers: ans } }, "Respostas enviadas!")}>Enviar respostas</button>
      )}
      {answered && !a.closed && <div className="text-muted text-xs">Respondido! O resultado aparece quando o criador encerrar o quiz.</div>}
      {a.closed && (
        <div className="mt-2">
          <div className="label mb-1">Placar</div>
          {board.length === 0 && <div className="text-muted text-xs">Ninguém respondeu.</div>}
          {board.map((b, i) => (
            <div key={i} className="flex items-center gap-2 py-0.5 text-sm"><span className="w-5">{i === 0 ? "🏆" : `${i + 1}.`}</span>{b.user && <Avatar user={b.user} size={20} />}<span className="flex-1">{b.user?.displayName}</span><b>{b.score}/{a.summary.total as number}</b></div>
          ))}
        </div>
      )}
    </Shell>
  );
}

/* ------------------------------ q&a, guess, ... ------------------------- */

function QACard({ a }: { a: Activity }) {
  const [t, setT] = useState((a.mine?.text as string) ?? "");
  const answers = (a.summary.answers as { user?: UserLite; text: string }[]) ?? [];
  return (
    <Shell a={a} icon="chat" title={a.data.question as string} extra={<span className="chip">{answers.length}</span>}>
      {!a.closed && (
        <form className="mb-2 flex gap-2" onSubmit={(e) => { e.preventDefault(); if (t.trim()) void post(`/activities/${a.id}/respond`, { value: { text: t } }, a.mine ? "Resposta atualizada." : "Resposta enviada!"); }}>
          <input className="input" value={t} maxLength={500} placeholder="Sua resposta…" onChange={(e) => setT(e.target.value)} />
          <button className="btn btn-primary" disabled={!t.trim()}>{a.mine ? "Atualizar" : "Responder"}</button>
        </form>
      )}
      <div className="space-y-1">
        {answers.map((x, i) => (
          <div key={i} className="bg-surface2 r-sm px-3 py-1.5 text-sm"><b className="text-xs" style={{ color: x.user?.accent }}>{x.user?.displayName}</b><div className="whitespace-pre-wrap break-words">{x.text}</div></div>
        ))}
      </div>
    </Shell>
  );
}

function GuessCard({ a }: { a: Activity }) {
  const [n, setN] = useState("");
  const mine = (a.summary.mine as { n: number; res: string }[]) ?? [];
  const winner = a.summary.winner as UserLite | null;
  const hint = (r: string) => (r === "correct" ? "✅ acertou!" : r === "higher" ? "⬆️ maior" : "⬇️ menor");
  return (
    <Shell a={a} icon="target" title={`${a.data.title} (${a.data.min}–${a.data.max})`} extra={<span className="chip">{a.summary.players as number} jogador(es)</span>}>
      {a.closed ? (
        <div className="text-sm">🎉 {winner ? <b>{winner.displayName}</b> : "Alguém"} acertou! O número era <b>{a.data.secret as number}</b>.</div>
      ) : (
        <form className="flex gap-2" onSubmit={async (e) => {
          e.preventDefault();
          const d = await post(`/activities/${a.id}/respond`, { value: { guess: Number(n) } });
          if (d) setN("");
        }}>
          <input className="input" type="number" value={n} min={a.data.min as number} max={a.data.max as number} placeholder="Seu palpite" onChange={(e) => setN(e.target.value)} />
          <button className="btn btn-primary" disabled={n === ""}>Palpitar</button>
        </form>
      )}
      {mine.length > 0 && <div className="mt-2 flex flex-wrap gap-1">{mine.map((g, i) => <span key={i} className="chip !text-fg">{g.n} {hint(g.res)}</span>)}</div>}
    </Shell>
  );
}

function ChallengeCard({ a }: { a: Activity }) {
  const done = (a.summary.done as UserLite[]) ?? [];
  const mine = a.mine?.done === true;
  return (
    <Shell a={a} icon="zap" title={a.data.title as string} extra={<span className="chip">{done.length} concluíram</span>}>
      {!!a.data.description && <p className="text-muted mb-2 text-sm">{a.data.description as string}</p>}
      {!a.closed && <button className={cx("btn", mine ? "" : "btn-primary")} onClick={() => post(`/activities/${a.id}/respond`, { value: { done: !mine } })}>{mine ? "Desmarcar conclusão" : "✅ Concluí o desafio!"}</button>}
      <div className="mt-2"><Names users={done} /></div>
    </Shell>
  );
}

function GiveawayCard({ a }: { a: Activity }) {
  const me = app.use((s) => s.me)!;
  const entered = a.mine?.entered === true;
  const winner = a.summary.winner as UserLite | null;
  return (
    <Shell a={a} icon="gift" title={`Sorteio: ${a.data.prize}`} extra={<span className="chip">{a.summary.entries as number} participante(s)</span>}>
      {winner ? (
        <div className="text-sm">🎁 Vencedor: <b>{winner.displayName}</b></div>
      ) : (
        <div className="flex gap-2">
          <button className={cx("btn", !entered && "btn-primary")} onClick={() => post(`/activities/${a.id}/respond`, { value: { entered: !entered } })}>{entered ? "Sair do sorteio" : "Participar"}</button>
          {a.createdBy.id === me.id && <button className="btn" onClick={() => post(`/activities/${a.id}/draw`)}><Icon name="dice" size={14} /> Sortear agora</button>}
        </div>
      )}
    </Shell>
  );
}

/* ------------------------------ simple forms ----------------------------- */

function SimpleForm({ cid, kind, fields, button, done }: { cid: string; kind: string; fields: { key: string; label: string; type?: string; max?: number; textarea?: boolean; def?: string }[]; button: string; done: () => void }) {
  const [v, setV] = useState<Record<string, string>>(Object.fromEntries(fields.map((f) => [f.key, f.def ?? ""])));
  return (
    <form className="bd r mb-3 space-y-2 bg-surface2/40 p-3" onSubmit={async (e) => {
      e.preventDefault();
      const data: Record<string, unknown> = {};
      for (const f of fields) data[f.key] = f.type === "number" ? Number(v[f.key]) : v[f.key];
      if (await post(`/conversations/${cid}/activities`, { kind, data }, "Criado!")) { setV(Object.fromEntries(fields.map((f) => [f.key, f.def ?? ""]))); done(); }
    }}>
      {fields.map((f) =>
        f.textarea ? (
          <textarea key={f.key} className="input" rows={2} placeholder={f.label} maxLength={f.max} value={v[f.key]} onChange={(e) => setV({ ...v, [f.key]: e.target.value })} />
        ) : (
          <input key={f.key} className="input" type={f.type ?? "text"} placeholder={f.label} maxLength={f.max} value={v[f.key]} onChange={(e) => setV({ ...v, [f.key]: e.target.value })} required={!(f.key === "description" || (f.key === "title" && kind === "guess"))} />
        ),
      )}
      <button className="btn btn-primary w-full">{button}</button>
    </form>
  );
}

/* --------------------------------- tools -------------------------------- */

function Tools({ cid }: { cid: string }) {
  const [count, setCount] = useState(1);
  const [sides, setSides] = useState(6);
  const [opts, setOpts] = useState("Jogar quiz\nFazer uma enquete\nContar uma piada\nDesafio relâmpago\nOuvir música\nAdivinhação");
  const [names, setNames] = useState("");
  const [teams, setTeams] = useState(2);
  const [out, setOut] = useState<string | null>(null);
  const [spin, setSpin] = useState<string | null>(null);
  const roll = async (body: Record<string, unknown>) => {
    const d = await post(`/conversations/${cid}/roll`, body);
    if (d) setOut(d.message.content);
    return d;
  };
  const spinRoulette = async () => {
    const options = opts.split("\n").map((s) => s.trim()).filter(Boolean);
    if (options.length < 2) return toast({ kind: "error", title: "Informe ao menos 2 opções (uma por linha)." });
    const t = setInterval(() => setSpin(options[Math.floor(Math.random() * options.length)]), 80);
    const d = await roll({ type: "roulette", options });
    setTimeout(() => {
      clearInterval(t);
      setSpin(d ? (d.result.value as string) : null);
    }, 1200);
  };
  return (
    <div className="space-y-4">
      <section className="bd r bg-surface2/40 p-3">
        <div className="mb-2 text-sm font-semibold">🎲 Dados</div>
        <div className="flex flex-wrap items-center gap-2">
          <input type="number" className="input !w-20" min={1} max={20} value={count} onChange={(e) => setCount(Number(e.target.value))} aria-label="Quantidade" />
          <span className="text-sm">d</span>
          <select className="input !w-24" value={sides} onChange={(e) => setSides(Number(e.target.value))} aria-label="Lados">{[4, 6, 8, 10, 12, 20, 100].map((s) => <option key={s} value={s}>{s}</option>)}</select>
          <button className="btn btn-primary" onClick={() => roll({ type: "dice", sides, count })}>Rolar</button>
          <button className="btn" onClick={() => roll({ type: "coin" })}>🪙 Moeda</button>
        </div>
      </section>
      <section className="bd r bg-surface2/40 p-3">
        <div className="mb-2 text-sm font-semibold">🎡 Roleta de atividades</div>
        <textarea className="input" rows={4} value={opts} onChange={(e) => setOpts(e.target.value)} aria-label="Opções da roleta" />
        <div className="mt-2 flex items-center gap-3">
          <button className="btn btn-primary" onClick={spinRoulette}>Girar</button>
          {spin && <span className="font-heading text-lg font-bold text-accent">{spin}</span>}
        </div>
      </section>
      <section className="bd r bg-surface2/40 p-3">
        <div className="mb-2 text-sm font-semibold">👥 Gerador de equipes</div>
        <textarea className="input" rows={3} placeholder="Um nome por linha (ou separados por vírgula)" value={names} onChange={(e) => setNames(e.target.value)} aria-label="Nomes" />
        <div className="mt-2 flex items-center gap-2">
          <label className="text-xs">Times <input type="number" className="input !inline-block !w-20" min={2} max={10} value={teams} onChange={(e) => setTeams(Number(e.target.value))} /></label>
          <button className="btn btn-primary" onClick={() => roll({ type: "teams", teams, names: names.split(/[\n,]/).map((s) => s.trim()).filter(Boolean) })}>Sortear equipes</button>
        </div>
      </section>
      <p className="text-muted text-xs">Os resultados são sorteados no servidor (aleatoriedade criptográfica) e publicados no chat da conversa para todos verem.</p>
      {out && <pre className="bg-accent-soft r whitespace-pre-wrap p-3 text-sm">{out}</pre>}
    </div>
  );
}

/* ---------------------------------- hub --------------------------------- */

const TABS = [
  { id: "poll", label: "Enquetes" },
  { id: "quiz", label: "Quiz" },
  { id: "qa", label: "Perguntas" },
  { id: "guess", label: "Adivinhação" },
  { id: "challenge", label: "Desafios" },
  { id: "giveaway", label: "Sorteios" },
  { id: "tools", label: "Dados & mais" },
];

function KindList({ cid, kind }: { cid: string; kind: string }) {
  const { list, load } = useActivities(cid, kind);
  const [open, setOpen] = useState(false);
  const Form = () => {
    const done = () => {
      setOpen(false);
      load();
    };
    switch (kind) {
      case "poll": return <PollForm cid={cid} done={done} />;
      case "quiz": return <QuizForm cid={cid} done={done} />;
      case "qa": return <SimpleForm cid={cid} kind="qa" fields={[{ key: "question", label: "Qual é a sua pergunta?", max: 300 }]} button="Perguntar" done={done} />;
      case "guess": return <SimpleForm cid={cid} kind="guess" fields={[{ key: "title", label: "Título (opcional)", max: 80 }, { key: "min", label: "Mínimo", type: "number", def: "1" }, { key: "max", label: "Máximo", type: "number", def: "100" }]} button="Iniciar jogo" done={done} />;
      case "challenge": return <SimpleForm cid={cid} kind="challenge" fields={[{ key: "title", label: "Desafio", max: 100 }, { key: "description", label: "Descrição (opcional)", max: 300, textarea: true }]} button="Lançar desafio" done={done} />;
      default: return <SimpleForm cid={cid} kind="giveaway" fields={[{ key: "prize", label: "O que será sorteado?", max: 100 }]} button="Abrir sorteio" done={done} />;
    }
  };
  return (
    <div>
      <button className="btn btn-primary mb-3" onClick={() => setOpen((o) => !o)}>{open ? "Cancelar" : "+ Criar"}</button>
      {open && <Form />}
      {!list && <div className="text-muted flex justify-center p-6"><Spinner /></div>}
      {list?.length === 0 && !open && <Empty icon="game" title="Nada por aqui ainda" desc="Crie a primeira atividade — todos os participantes da conversa verão em tempo real." />}
      {list?.map((a) => {
        switch (a.kind) {
          case "poll": return <PollCard key={a.id} a={a} />;
          case "quiz": return <QuizCard key={a.id} a={a} />;
          case "qa": return <QACard key={a.id} a={a} />;
          case "guess": return <GuessCard key={a.id} a={a} />;
          case "challenge": return <ChallengeCard key={a.id} a={a} />;
          case "giveaway": return <GiveawayCard key={a.id} a={a} />;
          default: return null;
        }
      })}
    </div>
  );
}

export function ActivityHub({ conversationId }: { conversationId: string }) {
  const [tab, setTab] = useState("poll");
  return (
    <div className="flex h-full min-h-0 flex-col">
      <Tabs value={tab} onChange={setTab} tabs={TABS} />
      <div className="min-h-0 flex-1 overflow-y-auto p-3">{tab === "tools" ? <Tools cid={conversationId} /> : <KindList key={`${conversationId}-${tab}`} cid={conversationId} kind={tab} />}</div>
    </div>
  );
}

export default function Activities({ params }: AppProps) {
  const convs = app.use((s) => s.conversations);
  const [cid, setCid] = useState(params.conversationId ?? "");
  useEffect(() => {
    if (params.conversationId) setCid(params.conversationId);
  }, [params.conversationId]);
  useEffect(() => {
    if (!cid || !convs[cid]) {
      const first = Object.values(convs).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))[0];
      if (first) setCid(first.id);
    }
  }, [convs, cid]);
  return (
    <div className="flex h-full flex-col">
      <ConversationPicker value={cid} onChange={setCid} />
      {cid && convs[cid] ? <div className="min-h-0 flex-1"><ActivityHub key={cid} conversationId={cid} /></div> : <Empty icon="game" title="Escolha uma conversa" desc="As atividades acontecem dentro de salas, grupos ou conversas privadas." />}
    </div>
  );
}
void del;
