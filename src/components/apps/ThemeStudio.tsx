"use client";
import { useEffect, useMemo, useState } from "react";
import { app, toast } from "@/lib/app-state";
import { BUILTIN_THEMES, deleteTheme, exportTheme, importTheme, newTheme, previewTheme, resetThemes, sanitizeTheme, saveTheme, setActiveTheme, themeStore, type Theme } from "@/lib/prefs";
import { Confirm, Field, Icon, Segmented, Slider, cx } from "../ui";
import { downloadText } from "../Boot";
import { copyText, pickAndUploadImage } from "../shared";

export default function ThemeStudio() {
  const st = themeStore.use((s) => s);
  const all = useMemo(() => [...BUILTIN_THEMES, ...st.custom], [st.custom]);
  const [selId, setSelId] = useState(st.activeId);
  const sel = all.find((t) => t.id === selId) ?? all[0];
  const builtin = sel.id.startsWith("builtin:");
  const [draft, setDraft] = useState<Theme>(sel);
  const [dirty, setDirty] = useState(false);
  const [importText, setImportText] = useState("");
  const [showImport, setShowImport] = useState(false);
  const [confirm, setConfirm] = useState<null | "reset" | "delete">(null);

  useEffect(() => {
    setDraft(sel);
    setDirty(false);
    previewTheme(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selId, st.custom.length]);
  useEffect(() => () => previewTheme(null), []);

  const edit = (p: Partial<Theme>) => {
    const next = { ...draft, ...p };
    setDraft(next);
    setDirty(true);
    previewTheme(sanitizeTheme(next, draft.id));
  };
  const save = () => {
    const t = saveTheme(draft);
    setDirty(false);
    toast({ kind: "success", title: `Tema “${t.name}” salvo.` }, 2000);
  };
  const dup = () => {
    const t = newTheme(draft, `${draft.name} (cópia)`);
    setSelId(t.id);
    toast({ kind: "success", title: "Tema duplicado — agora você pode editá-lo." }, 2500);
  };
  const doImport = () => {
    try {
      const t = importTheme(importText);
      setSelId(t.id);
      setShowImport(false);
      setImportText("");
      toast({ kind: "success", title: `Tema “${t.name}” importado.` });
    } catch (e) {
      toast({ kind: "error", title: e instanceof Error ? e.message : "Falha ao importar." });
    }
  };
  void app;

  const ColorRow = ({ label, k, optional }: { label: string; k: "accent" | "accent2" | "surfaceColor" | "textColor" | "bgColor" | "bgColor2"; optional?: boolean }) => (
    <Field label={label}>
      <div className="flex items-center gap-2">
        <input type="color" value={draft[k] || "#888888"} onChange={(e) => edit({ [k]: e.target.value } as Partial<Theme>)} aria-label={label} />
        <span className="text-muted w-16 text-xs">{draft[k] || "padrão"}</span>
        {optional && draft[k] && <button className="btn btn-ghost !p-1 text-xs" onClick={() => edit({ [k]: "" } as Partial<Theme>)}>limpar</button>}
      </div>
    </Field>
  );

  return (
    <div className="flex h-full min-h-0 flex-col md:flex-row">
      <aside className="border-line flex max-h-44 shrink-0 flex-col border-b md:max-h-none md:w-56 md:border-b-0 md:border-r">
        <div className="min-h-0 flex-1 space-y-0.5 overflow-y-auto p-2">
          {all.map((t) => (
            <button key={t.id} onClick={() => setSelId(t.id)} className={cx("row w-full text-left", t.id === selId && "sel")}>
              <span className="h-6 w-6 shrink-0 rounded-full border border-white/20" style={{ background: `linear-gradient(135deg, ${t.accent}, ${t.accent2})` }} />
              <span className="min-w-0 flex-1 truncate text-sm">{t.name}</span>
              {t.id === st.activeId && <Icon name="check" size={14} className="text-accent" />}
            </button>
          ))}
        </div>
        <div className="border-line grid grid-cols-2 gap-1.5 border-t p-2">
          <button className="btn" onClick={() => { const t = newTheme(undefined, "Meu tema"); setSelId(t.id); }}><Icon name="plus" size={14} /> Novo</button>
          <button className="btn" onClick={() => setShowImport((s) => !s)}><Icon name="upload" size={14} /> Importar</button>
        </div>
      </aside>
      <div className="min-h-0 flex-1 overflow-y-auto">
        {showImport && (
          <div className="bd r m-3 space-y-2 bg-surface2/50 p-3">
            <div className="text-sm font-medium">Importar tema</div>
            <textarea className="input font-mono text-xs" rows={5} placeholder='Cole o JSON do tema ({"sunnerTheme":1,…})' value={importText} onChange={(e) => setImportText(e.target.value)} />
            <div className="flex gap-2">
              <label className="btn cursor-pointer">Escolher arquivo<input type="file" accept=".json,application/json" className="hidden" onChange={async (e) => { const f = e.target.files?.[0]; if (f && f.size < 100_000) setImportText(await f.text()); e.target.value = ""; }} /></label>
              <button className="btn btn-primary" disabled={!importText.trim()} onClick={doImport}>Importar</button>
            </div>
            <p className="text-muted text-xs">Temas são apenas dados (cores, números, opções) validados antes de aplicar — nenhum CSS arbitrário é executado.</p>
          </div>
        )}
        <div className="flex flex-wrap items-center gap-2 p-3">
          {builtin ? <div className="font-heading flex-1 text-sm font-semibold">{sel.name} <span className="chip ml-1">padrão</span></div> : <input className="input min-w-40 flex-1" value={draft.name} maxLength={40} onChange={(e) => edit({ name: e.target.value })} aria-label="Nome do tema" />}
          <button className="btn" onClick={dup}><Icon name="copy" size={14} /> Duplicar</button>
          <button className="btn" onClick={() => { downloadText(`sunner-tema-${draft.name.replace(/\W+/g, "-").toLowerCase()}.json`, exportTheme(draft)); }}><Icon name="download" size={14} /> Exportar</button>
          <button className="btn" onClick={() => copyText(exportTheme(draft), "JSON do tema copiado!")}><Icon name="copy" size={14} /> Copiar JSON</button>
          {!builtin && <button className="btn btn-danger" onClick={() => setConfirm("delete")}><Icon name="trash" size={14} /></button>}
          <button className={cx("btn", st.activeId === sel.id ? "" : "btn-primary")} disabled={st.activeId === sel.id && !dirty} onClick={() => { if (!builtin && dirty) save(); setActiveTheme(sel.id); toast({ kind: "success", title: `Tema “${sel.name}” ativado.` }, 1800); }}>
            {st.activeId === sel.id ? "Ativo" : "Usar este tema"}
          </button>
        </div>
        {builtin && <p className="bg-accent-soft text-accent-soft mx-3 mb-2 rounded-lg px-3 py-2 text-xs">Temas padrão não podem ser editados. Clique em <b>Duplicar</b> para criar uma versão sua e personalizar.</p>}
        <fieldset disabled={builtin} className="px-3 pb-24 disabled:opacity-60">
          <div className="label pt-2">Base e cores</div>
          <Field label="Base"><Segmented value={draft.base} onChange={(v) => edit({ base: v })} options={[{ value: "dark", label: "Escuro" }, { value: "light", label: "Claro" }, { value: "amoled", label: "AMOLED" }]} /></Field>
          <ColorRow label="Cor de destaque" k="accent" />
          <ColorRow label="Segunda cor (gradiente)" k="accent2" />
          <Field label="Gradiente nos botões" desc="Usa as duas cores de destaque."><Segmented value={draft.gradient ? "on" : "off"} onChange={(v) => edit({ gradient: v === "on" })} options={[{ value: "off", label: "Sólido" }, { value: "on", label: "Gradiente" }]} /></Field>
          <ColorRow label="Cor das superfícies" k="surfaceColor" optional />
          <ColorRow label="Cor do texto" k="textColor" optional />
          <div className="label pt-4">Formas e profundidade</div>
          <Field label="Arredondamento"><Slider value={draft.radius} min={0} max={28} onChange={(v) => edit({ radius: v })} suffix="px" /></Field>
          <Field label="Espessura das bordas"><Slider value={draft.border} min={0} max={3} step={0.5} onChange={(v) => edit({ border: v })} suffix="px" /></Field>
          <Field label="Transparência das janelas" desc="Menor valor = mais transparente (com desfoque ativo)."><Slider value={Math.round(draft.opacity * 100)} min={55} max={100} onChange={(v) => edit({ opacity: v / 100 })} suffix="%" /></Field>
          <Field label="Intensidade das sombras"><Slider value={draft.shadow} onChange={(v) => edit({ shadow: v })} /></Field>
          <div className="label pt-4">Tipografia e ícones</div>
          <Field label="Fonte">
            <select className="input" value={draft.font} onChange={(e) => edit({ font: e.target.value as Theme["font"] })}>
              <option value="inter">Inter + Sora (padrão)</option><option value="sora">Sora</option><option value="system">Sistema</option><option value="serif">Serifada</option><option value="mono">Monoespaçada</option>
            </select>
          </Field>
          <Field label="Tamanho do texto"><Slider value={draft.fontScale} min={0.85} max={1.35} step={0.05} onChange={(v) => edit({ fontScale: v })} suffix="×" /></Field>
          <Field label="Espessura dos ícones"><Slider value={draft.iconStroke} min={1} max={3} step={0.1} onChange={(v) => edit({ iconStroke: v })} /></Field>
          <div className="label pt-4">Espaçamento e movimento</div>
          <Field label="Densidade"><Segmented value={draft.density} onChange={(v) => edit({ density: v })} options={[{ value: "compact", label: "Compacta" }, { value: "comfortable", label: "Confortável" }, { value: "spacious", label: "Espaçosa" }]} /></Field>
          <Field label="Espaçamento extra"><Slider value={draft.spacing} min={0.8} max={1.4} step={0.05} onChange={(v) => edit({ spacing: v })} suffix="×" /></Field>
          <Field label="Animações"><Segmented value={draft.animations} onChange={(v) => edit({ animations: v })} options={[{ value: "full", label: "Completas" }, { value: "reduced", label: "Reduzidas" }, { value: "off", label: "Nenhuma" }]} /></Field>
          <div className="label pt-4">Plano de fundo</div>
          <Field label="Tipo"><Segmented value={draft.bgType} onChange={(v) => edit({ bgType: v })} options={[{ value: "solid", label: "Sólido" }, { value: "gradient", label: "Gradiente" }, { value: "aurora", label: "Aurora" }, { value: "image", label: "Imagem" }]} /></Field>
          <ColorRow label="Cor do fundo" k="bgColor" />
          {(draft.bgType === "gradient") && <ColorRow label="Segunda cor do fundo" k="bgColor2" />}
          {draft.bgType === "image" && (
            <>
              <Field label="Imagem" desc="Envie uma imagem (até 5 MB) ou cole uma URL https.">
                <label className="btn cursor-pointer"><Icon name="image" size={14} /> Enviar<input type="file" accept="image/*" className="hidden" onChange={async (e) => { const f = e.target.files?.[0]; if (f) { const u = await pickAndUploadImage(f); if (u) edit({ bgImage: u }); } }} /></label>
              </Field>
              <input className="input mb-2" placeholder="https://…/fundo.jpg" value={draft.bgImage} onChange={(e) => edit({ bgImage: e.target.value })} aria-label="URL da imagem" />
              <Field label="Desfoque"><Slider value={draft.bgBlur} min={0} max={24} onChange={(v) => edit({ bgBlur: v })} suffix="px" /></Field>
              <Field label="Escurecer"><Slider value={Math.round(draft.bgDim * 100)} min={0} max={90} onChange={(v) => edit({ bgDim: v / 100 })} suffix="%" /></Field>
            </>
          )}
        </fieldset>
        <div className="glass sticky bottom-0 flex flex-wrap items-center gap-2 border-x-0 border-b-0 p-3">
          <span className="text-muted flex-1 text-xs">{dirty ? "Alterações em pré-visualização ao vivo (ainda não salvas)." : "Sem alterações pendentes."}</span>
          <button className="btn" onClick={() => setConfirm("reset")}>Restaurar padrões</button>
          <button className="btn" disabled={!dirty} onClick={() => { setDraft(sel); setDirty(false); previewTheme(null); }}>Descartar</button>
          <button className="btn btn-primary" disabled={!dirty || builtin} onClick={save}>Salvar tema</button>
        </div>
      </div>
      <Confirm open={confirm === "reset"} title="Restaurar padrões" text="Todos os temas personalizados serão removidos e o tema SUNNER Escuro voltará a ser o ativo." danger confirmLabel="Restaurar" onClose={() => setConfirm(null)} onConfirm={() => { resetThemes(); setSelId("builtin:dark"); }} />
      <Confirm open={confirm === "delete"} title="Excluir tema" text={`Excluir “${sel.name}”?`} danger confirmLabel="Excluir" onClose={() => setConfirm(null)} onConfirm={() => { deleteTheme(sel.id); setSelId("builtin:dark"); }} />
    </div>
  );
}
