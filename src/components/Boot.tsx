"use client";
import { useEffect, useState } from "react";
import { api, errMsg } from "@/lib/api";
import { app, ensureIdentity, startRealtime } from "@/lib/app-state";
import { initAppearance } from "@/lib/prefs";
import { startReminders } from "@/lib/reminders";
import { Logo, Modal, Spinner } from "./ui";
import Desktop from "./shell/Desktop";

export function downloadText(name: string, text: string, type = "application/json") {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([text], { type }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}

function Onboarding() {
  const created = app.use((s) => s.created);
  const me = app.use((s) => s.me);
  const [open, setOpen] = useState(true);
  if (!created || !me) return null;
  return (
    <Modal open={open} onClose={() => setOpen(false)} title="Bem-vindo ao SUNNER ☀️" width={520}>
      <div className="space-y-3 text-sm leading-relaxed">
        <p>
          Você entrou sem cadastro. Criamos uma <b>identidade anônima</b> para você: <span className="text-accent">@{me.handle}</span>. Você pode mudar nome, foto e tudo mais no perfil.
        </p>
        <ul className="text-muted list-disc space-y-1.5 pl-5 text-[0.82rem]">
          <li>Sua identidade fica ligada a este navegador por um cookie seguro (HttpOnly) e uma cópia local opcional.</li>
          <li>
            <b className="text-fg">Se você limpar os dados do site ou trocar de aparelho, perde o acesso</b> — a menos que guarde sua <b className="text-fg">chave de recuperação</b>.
          </li>
          <li>Não há sincronização automática entre dispositivos. Para usar em outro aparelho, importe a chave nele.</li>
          <li>Temas e layouts ficam apenas neste navegador; o arquivo de backup também leva isso com você.</li>
        </ul>
        <div className="flex flex-wrap justify-end gap-2 pt-2">
          <button
            className="btn"
            onClick={async () => {
              const d = await api("/identity/reveal", { body: {} });
              downloadText(`sunner-chave-${me.handle}.json`, JSON.stringify({ sunnerIdentity: 1, handle: me.handle, key: d.key }, null, 2));
            }}
          >
            Baixar chave de recuperação
          </button>
          <button className="btn btn-primary" onClick={() => setOpen(false)}>
            Entendi, vamos lá
          </button>
        </div>
      </div>
    </Modal>
  );
}

export default function Boot() {
  const phase = app.use((s) => s.phase);
  const error = app.use((s) => s.error);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    initAppearance();
    let cancelled = false;
    app.set({ phase: "loading", error: null });
    ensureIdentity()
      .then(() => {
        if (cancelled) return;
        startRealtime();
        startReminders();
      })
      .catch((e) => !cancelled && app.set({ phase: "error", error: errMsg(e) }));
    return () => {
      cancelled = true;
    };
  }, [attempt]);

  if (phase !== "ready")
    return (
      <div className="flex h-dvh flex-col items-center justify-center gap-5" style={{ background: "var(--workspace-bg)" }}>
        <Logo size={88} />
        <div className="font-heading text-xl font-bold tracking-[0.3em] text-accent">SUNNER</div>
        {phase === "error" ? (
          <div className="flex max-w-sm flex-col items-center gap-3 text-center">
            <p className="text-sm text-red-400">{error}</p>
            <button className="btn btn-primary" onClick={() => setAttempt((a) => a + 1)}>
              Tentar novamente
            </button>
          </div>
        ) : (
          <div className="text-muted flex items-center gap-2 text-sm">
            <Spinner /> Preparando seu espaço…
          </div>
        )}
      </div>
    );
  return (
    <>
      <Desktop />
      <Onboarding />
    </>
  );
}
