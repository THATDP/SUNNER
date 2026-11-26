"use client";
import { Fragment, useEffect, useState, type ReactNode } from "react";
import { api } from "@/lib/api";
import { usePrefs } from "@/lib/prefs";
import type { Attachment } from "@/lib/types";
import { Icon } from "./ui";

export const fmtBytes = (n: number) => (n < 1024 ? `${n} B` : n < 1048576 ? `${(n / 1024).toFixed(1)} KB` : `${(n / 1048576).toFixed(1)} MB`);

export function fmtTime(iso: string, h24 = true) {
  return new Date(iso).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit", hour12: !h24 });
}
export function fmtDay(iso: string) {
  const d = new Date(iso);
  const t = new Date();
  const y = new Date(Date.now() - 86400_000);
  if (d.toDateString() === t.toDateString()) return "Hoje";
  if (d.toDateString() === y.toDateString()) return "Ontem";
  return d.toLocaleDateString("pt-BR", { day: "2-digit", month: "long", year: d.getFullYear() === t.getFullYear() ? undefined : "numeric" });
}
export function relTime(iso: string) {
  const s = (Date.now() - new Date(iso).getTime()) / 1000;
  if (s < 60) return "agora";
  if (s < 3600) return `${Math.floor(s / 60)} min`;
  if (s < 86400) return `${Math.floor(s / 3600)} h`;
  if (s < 604800) return `${Math.floor(s / 86400)} d`;
  return new Date(iso).toLocaleDateString("pt-BR", { day: "2-digit", month: "short" });
}

function Spoiler({ children }: { children: ReactNode }) {
  const [shown, setShown] = useState(false);
  return (
    <span className={`spoiler ${shown ? "shown" : ""}`} onClick={() => setShown((s) => !s)} role="button" tabIndex={0} onKeyDown={(e) => e.key === "Enter" && setShown((s) => !s)} aria-label={shown ? "Spoiler revelado" : "Spoiler oculto, clique para revelar"}>
      {children}
    </span>
  );
}

const INLINE = /(`[^`\n]+`)|(\|\|[\s\S]+?\|\|)|(\*\*[\s\S]+?\*\*)|(__[\s\S]+?__)|(~~[\s\S]+?~~)|(\*[^*\n]+\*)|((?:^|\W)_[^_\n]+_(?=\W|$))|(https?:\/\/[^\s<>"]+)|(@[a-zA-Z0-9_]{3,24})/g;

function inline(text: string, me: string | undefined, depth = 0): ReactNode[] {
  const out: ReactNode[] = [];
  let last = 0;
  let i = 0;
  for (const m of text.matchAll(INLINE)) {
    const idx = m.index ?? 0;
    if (idx > last) out.push(text.slice(last, idx));
    const tok = m[0];
    const key = `${depth}-${i++}`;
    const sub = (s: string) => (depth < 3 ? inline(s, me, depth + 1) : s);
    if (m[1]) out.push(<code key={key} className="msg-code">{tok.slice(1, -1)}</code>);
    else if (m[2]) out.push(<Spoiler key={key}>{sub(tok.slice(2, -2))}</Spoiler>);
    else if (m[3]) out.push(<strong key={key}>{sub(tok.slice(2, -2))}</strong>);
    else if (m[4]) out.push(<u key={key}>{sub(tok.slice(2, -2))}</u>);
    else if (m[5]) out.push(<s key={key}>{sub(tok.slice(2, -2))}</s>);
    else if (m[6]) out.push(<em key={key}>{sub(tok.slice(1, -1))}</em>);
    else if (m[7]) {
      const lead = tok.match(/^\W/)?.[0] ?? "";
      out.push(lead, <em key={key}>{sub(tok.slice(lead.length + 1, -1))}</em>);
    } else if (m[8]) {
      let url = tok;
      let tail = "";
      while (/[.,;:!?)\]]$/.test(url)) {
        tail = url.slice(-1) + tail;
        url = url.slice(0, -1);
      }
      out.push(
        <a key={key} href={url} target="_blank" rel="noopener noreferrer nofollow ugc" className="msg-link">
          {url}
        </a>,
        tail,
      );
    } else if (m[9]) out.push(<span key={key} className={`mention ${me && tok.slice(1).toLowerCase() === me.toLowerCase() ? "me" : ""}`}>{tok}</span>);
    last = idx + tok.length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

/** Renders message markup as React elements (never raw HTML) — XSS-safe by construction. */
export function RichText({ text, me }: { text: string; me?: string }) {
  const parts = text.split(/(```[\s\S]*?```)/g);
  return (
    <>
      {parts.map((p, i) => {
        if (p.startsWith("```") && p.endsWith("```") && p.length >= 6) {
          const body = p.slice(3, -3).replace(/^[\w+-]*\n/, "").replace(/^\n/, "");
          return (
            <pre key={i} className="msg-pre">
              {body}
            </pre>
          );
        }
        return (
          <Fragment key={i}>
            {p.split("\n").map((line, j, arr) => {
              const quote = line.startsWith("> ");
              const content = inline(quote ? line.slice(2) : line, me);
              return (
                <Fragment key={j}>
                  {quote ? <span className="border-accent text-muted my-0.5 block border-l-2 pl-2">{content}</span> : content}
                  {j < arr.length - 1 && !quote && <br />}
                </Fragment>
              );
            })}
          </Fragment>
        );
      })}
    </>
  );
}

export function firstUrl(text: string): string | null {
  const m = text.match(/https?:\/\/[^\s<>"]+/);
  return m ? m[0].replace(/[.,;:!?)\]]+$/, "") : null;
}

const previewCache = new Map<string, Promise<{ title: string; description: string; image: string | null; site: string; url: string } | null>>();

export function LinkPreview({ url }: { url: string }) {
  const prefs = usePrefs();
  const [p, setP] = useState<{ title: string; description: string; image: string | null; site: string; url: string } | null>(null);
  useEffect(() => {
    if (!prefs.linkPreviews) return;
    let alive = true;
    let pr = previewCache.get(url);
    if (!pr) {
      pr = api(`/link-preview?url=${encodeURIComponent(url)}`).then((d) => d.preview).catch(() => null);
      previewCache.set(url, pr);
    }
    pr.then((d) => alive && setP(d));
    return () => {
      alive = false;
    };
  }, [url, prefs.linkPreviews]);
  if (!p) return null;
  return (
    <a href={p.url} target="_blank" rel="noopener noreferrer nofollow ugc" className="bd r-sm mt-1.5 flex max-w-sm gap-3 overflow-hidden bg-surface2 p-2 hover:border-accent">
      {p.image && (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={p.image} alt="" referrerPolicy="no-referrer" loading="lazy" className="r-sm h-16 w-16 shrink-0 object-cover" />
      )}
      <div className="min-w-0">
        <div className="text-accent truncate text-[0.68rem] uppercase tracking-wide">{p.site}</div>
        <div className="line-clamp-2 text-sm font-semibold">{p.title}</div>
        {p.description && <div className="text-muted line-clamp-2 text-xs">{p.description}</div>}
      </div>
    </a>
  );
}

export function AttachmentView({ att }: { att: Attachment }) {
  const prefs = usePrefs();
  if (att.mime.startsWith("image/"))
    return (
      <a href={att.url} target="_blank" rel="noopener noreferrer" className="mt-1.5 block w-fit">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={att.url} alt={att.name} loading="lazy" className="r bd max-h-72 max-w-full object-contain" style={{ maxWidth: 360 }} />
      </a>
    );
  if (att.mime.startsWith("video/")) return <video src={att.url} controls preload="metadata" className="r bd mt-1.5 max-h-72 max-w-full" style={{ maxWidth: 380 }} autoPlay={false} muted={prefs.lowPower} />;
  if (att.mime.startsWith("audio/"))
    return (
      <div className="mt-1.5">
        <div className="text-muted mb-1 text-xs">{att.name}</div>
        <audio src={att.url} controls preload="metadata" className="max-w-full" />
      </div>
    );
  return (
    <a href={att.url} download={att.name} className="bd r mt-1.5 flex w-fit max-w-full items-center gap-3 bg-surface2 px-3 py-2 hover:border-accent">
      <Icon name="clip" className="text-accent" />
      <div className="min-w-0">
        <div className="truncate text-sm font-medium">{att.name}</div>
        <div className="text-muted text-xs">{fmtBytes(att.size)} · baixar</div>
      </div>
      <Icon name="download" size={16} className="text-muted" />
    </a>
  );
}
