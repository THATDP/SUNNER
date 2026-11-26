"use client";
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { DECORATIONS } from "@/lib/constants";
import { usePresence } from "@/lib/app-state";
import type { Presence, UserLite } from "@/lib/types";

export const cx = (...a: (string | false | null | undefined)[]) => a.filter(Boolean).join(" ");

const P: Record<string, string> = {
  home: "M3 11l9-8 9 8M5 10v10h14V10",
  chat: "M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z",
  users: "M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM23 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75",
  rooms: "M3 3h7v7H3zM14 3h7v7h-7zM14 14h7v7h-7zM3 14h7v7H3z",
  game: "M6 12h4M8 10v4M15 13h.01M18 11h.01M17.3 5H6.7a4 4 0 0 0-3.9 3.2L1.4 15a3 3 0 0 0 5.2 2.5L8 16h8l1.4 1.5A3 3 0 0 0 22.6 15l-1.4-6.8A4 4 0 0 0 17.3 5z",
  speaker: "M11 5L6 9H2v6h4l5 4zM15.5 8.5a5 5 0 0 1 0 7M19 5a10 10 0 0 1 0 14",
  calendar: "M3 4h18v18H3zM16 2v4M8 2v4M3 10h18",
  music: "M9 18V5l12-2v13M9 18a3 3 0 1 1-6 0 3 3 0 0 1 6 0zM21 16a3 3 0 1 1-6 0 3 3 0 0 1 6 0z",
  palette: "M12 22a10 10 0 1 1 10-10c0 3-2 4-4 4h-2a2 2 0 0 0-1 3.7c.5.8 0 2.3-3 2.3zM7.5 11h.01M12 7h.01M16.5 10h.01",
  settings: "M4 21v-7M4 10V3M12 21v-9M12 8V3M20 21v-5M20 12V3M1 14h6M9 8h6M17 16h6",
  bell: "M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9M13.7 21a2 2 0 0 1-3.4 0",
  bellOff: "M13.7 21a2 2 0 0 1-3.4 0M18.6 13A17 17 0 0 1 18 8a6 6 0 0 0-9.3-5M6.3 6.3A6 6 0 0 0 6 8c0 7-3 9-3 9h14M1 1l22 22",
  search: "M11 19a8 8 0 1 0 0-16 8 8 0 0 0 0 16zM21 21l-4.3-4.3",
  x: "M18 6L6 18M6 6l12 12",
  minus: "M5 12h14",
  max: "M5 5h14v14H5z",
  restore: "M8 8V4h12v12h-4M4 8h12v12H4z",
  plus: "M12 5v14M5 12h14",
  mic: "M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3zM19 10v2a7 7 0 0 1-14 0v-2M12 19v3",
  micOff: "M1 1l22 22M9 9v3a3 3 0 0 0 5.1 2.1M15 9.3V5a3 3 0 0 0-5.9-.6M17 16.9A7 7 0 0 1 5 12v-2M12 19v3",
  headphones: "M3 18v-6a9 9 0 0 1 18 0v6M21 19a2 2 0 0 1-2 2h-1a2 2 0 0 1-2-2v-3a2 2 0 0 1 2-2h3zM3 19a2 2 0 0 0 2 2h1a2 2 0 0 0 2-2v-3a2 2 0 0 0-2-2H3z",
  phone: "M22 16.9v3a2 2 0 0 1-2.2 2 19.8 19.8 0 0 1-8.6-3.1 19.5 19.5 0 0 1-6-6A19.8 19.8 0 0 1 2.1 4.2 2 2 0 0 1 4.1 2h3a2 2 0 0 1 2 1.7c.1 1 .4 1.9.7 2.8a2 2 0 0 1-.5 2.1L8.1 9.9a16 16 0 0 0 6 6l1.3-1.3a2 2 0 0 1 2.1-.4c.9.3 1.8.6 2.8.7a2 2 0 0 1 1.7 2z",
  logout: "M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4M16 17l5-5-5-5M21 12H9",
  screen: "M2 3h20v14H2zM8 21h8M12 17v4",
  send: "M22 2L11 13M22 2l-7 20-4-9-9-4z",
  clip: "M21.4 11.1l-9.2 9.2a6 6 0 0 1-8.5-8.5l9.2-9.2a4 4 0 0 1 5.7 5.7l-9.2 9.2a2 2 0 0 1-2.8-2.8l8.5-8.5",
  smile: "M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20zM8 14s1.5 2 4 2 4-2 4-2M9 9h.01M15 9h.01",
  image: "M3 3h18v18H3zM8.5 10a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3zM21 15l-5-5L5 21",
  reply: "M9 17l-5-5 5-5M4 12h11a5 5 0 0 1 5 5v2",
  edit: "M12 20h9M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z",
  trash: "M3 6h18M8 6V4h8v2M19 6l-1 14H6L5 6M10 11v6M14 11v6",
  pin: "M12 17v5M9 3h6l-1 7 3 3v2H7v-2l3-3z",
  star: "M12 2l3.1 6.3 6.9 1-5 4.9 1.2 6.8L12 17.8 5.8 21l1.2-6.8-5-4.9 6.9-1z",
  copy: "M9 9h11v11H9zM5 15H4V4h11v1",
  forward: "M15 17l5-5-5-5M20 12H9a5 5 0 0 0-5 5v2",
  more: "M12 12h.01M5 12h.01M19 12h.01",
  down: "M6 9l6 6 6-6",
  right: "M9 6l6 6-6 6",
  left: "M15 6l-6 6 6 6",
  check: "M20 6L9 17l-5-5",
  link: "M10 13a5 5 0 0 0 7.5.5l3-3a5 5 0 0 0-7-7l-1.7 1.7M14 11a5 5 0 0 0-7.5-.5l-3 3a5 5 0 0 0 7 7l1.7-1.7",
  lock: "M5 11h14v10H5zM8 11V7a4 4 0 0 1 8 0v4",
  globe: "M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20zM2 12h20M12 2a15 15 0 0 1 0 20 15 15 0 0 1 0-20",
  shield: "M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z",
  flag: "M4 22V4M4 4h13l-2 4 2 4H4",
  crown: "M2 18h20l-2-10-5 5-3-8-3 8-5-5z",
  play: "M6 4l14 8-14 8z",
  skip: "M5 4l10 8-10 8zM19 4v16",
  dice: "M3 3h18v18H3zM8 8h.01M16 8h.01M8 16h.01M16 16h.01M12 12h.01",
  download: "M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M7 10l5 5 5-5M12 15V3",
  upload: "M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M17 8l-5-5-5 5M12 3v12",
  userPlus: "M16 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2M8.5 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM20 8v6M23 11h-6",
  ban: "M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20zM4.9 4.9l14.2 14.2",
  sun: "M12 17a5 5 0 1 0 0-10 5 5 0 0 0 0 10zM12 1v2M12 21v2M4.2 4.2l1.4 1.4M18.4 18.4l1.4 1.4M1 12h2M21 12h2M4.2 19.8l1.4-1.4M18.4 5.6l1.4-1.4",
  moon: "M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z",
  keyboard: "M2 6h20v12H2zM6 10h.01M10 10h.01M14 10h.01M18 10h.01M7 14h10",
  menu: "M3 6h18M3 12h18M3 18h18",
  refresh: "M23 4v6h-6M1 20v-6h6M3.5 9a9 9 0 0 1 14.9-3.4L23 10M1 14l4.6 4.4A9 9 0 0 0 20.5 15",
  thread: "M4 4v7a4 4 0 0 0 4 4h12M16 11l4 4-4 4",
  poll: "M18 20V10M12 20V4M6 20v-6",
  gift: "M20 12v10H4V12M2 7h20v5H2zM12 22V7M12 7H7.5a2.5 2.5 0 0 1 0-5C11 2 12 7 12 7zM12 7h4.5a2.5 2.5 0 0 0 0-5C13 2 12 7 12 7z",
  target: "M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20zM12 18a6 6 0 1 0 0-12 6 6 0 0 0 0 12zM12 14a2 2 0 1 0 0-4 2 2 0 0 0 0 4z",
  info: "M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20zM12 16v-4M12 8h.01",
  fullscreen: "M8 3H5a2 2 0 0 0-2 2v3M21 8V5a2 2 0 0 0-2-2h-3M3 16v3a2 2 0 0 0 2 2h3M16 21h3a2 2 0 0 0 2-2v-3",
  zap: "M13 2L3 14h9l-1 8 10-12h-9z",
  layout: "M3 3h18v18H3zM3 9h18M9 21V9",
  eye: "M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8zM12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z",
  user: "M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2M12 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8z",
};

export function Icon({ name, size = 18, className }: { name: string; size?: number; className?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="var(--icon-stroke)" strokeLinecap="round" strokeLinejoin="round" className={cx("shrink-0", className)} aria-hidden>
      <path d={P[name] ?? P.info} />
    </svg>
  );
}

export const PRESENCE_COLOR: Record<Presence, string> = { online: "#35d07f", idle: "#f0a020", dnd: "#ef4444", offline: "#6b7280", invisible: "#6b7280" };

export function PresenceDot({ presence, size = 10, className }: { presence: Presence; size?: number; className?: string }) {
  return (
    <span
      className={cx("inline-block rounded-full", className)}
      style={{ width: size, height: size, background: PRESENCE_COLOR[presence], boxShadow: "0 0 0 2px var(--surface)" }}
      title={presence}
      aria-label={presence}
    />
  );
}

type AvatarUser = Pick<UserLite, "id" | "displayName" | "avatarUrl" | "accent" | "presence"> & { decorations?: string[] };

export function Avatar({ user, size = 36, showPresence = false, speaking = false, className }: { user: AvatarUser; size?: number; showPresence?: boolean; speaking?: boolean; className?: string }) {
  const presence = usePresence(user);
  const deco = user.decorations?.[0];
  const initial = (user.displayName || "?").trim().charAt(0).toUpperCase();
  return (
    <span className={cx("relative inline-flex shrink-0", className)} style={{ width: size, height: size }}>
      <span
        className={cx("flex h-full w-full items-center justify-center overflow-hidden rounded-full font-heading font-semibold", speaking && "speaking")}
        style={{
          background: user.avatarUrl ? "var(--surface2)" : `linear-gradient(135deg, ${user.accent}, color-mix(in srgb, ${user.accent} 55%, #000))`,
          color: "#111",
          fontSize: size * 0.42,
          outline: deco === "sun-ring" ? "2px solid var(--accent)" : deco === "halo" ? "2px dashed #ffe08a" : undefined,
          outlineOffset: 2,
        }}
      >
        {user.avatarUrl ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={user.avatarUrl} alt="" className="h-full w-full object-cover" loading="lazy" draggable={false} />
        ) : (
          initial
        )}
      </span>
      {deco && deco !== "sun-ring" && deco !== "halo" && (
        <span className="absolute -right-1 -top-1" style={{ fontSize: size * 0.38 }}>
          {DECORATIONS[deco]?.icon}
        </span>
      )}
      {showPresence && <PresenceDot presence={presence} size={Math.max(8, size * 0.28)} className="absolute -bottom-0.5 -right-0.5" />}
    </span>
  );
}

export function Spinner({ size = 16 }: { size?: number }) {
  return <span className="inline-block animate-spin rounded-full border-2 border-current border-t-transparent opacity-70" style={{ width: size, height: size }} />;
}

export function Empty({ icon, title, desc, children }: { icon: string; title: string; desc?: string; children?: ReactNode }) {
  return (
    <div className="anim-fade flex h-full min-h-40 flex-col items-center justify-center gap-2 p-6 text-center">
      <div className="bg-accent-soft text-accent flex h-12 w-12 items-center justify-center rounded-full">
        <Icon name={icon} size={22} />
      </div>
      <div className="font-heading text-sm font-semibold">{title}</div>
      {desc && <div className="text-muted max-w-xs text-xs leading-relaxed">{desc}</div>}
      {children}
    </div>
  );
}

export function Toggle({ checked, onChange, disabled, label }: { checked: boolean; onChange: (v: boolean) => void; disabled?: boolean; label?: string }) {
  return (
    <button
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={cx("relative h-6 w-11 shrink-0 rounded-full border transition-colors disabled:opacity-50", checked ? "border-transparent bg-accent-grad" : "border-line bg-surface2")}
    >
      <span className={cx("absolute top-0.5 h-4.5 w-4.5 rounded-full transition-all", checked ? "left-5.5 bg-accentfg" : "left-0.5 bg-muted")} style={{ width: 18, height: 18, left: checked ? 22 : 2 }} />
    </button>
  );
}

export function Slider({ value, min = 0, max = 100, step = 1, onChange, suffix = "" }: { value: number; min?: number; max?: number; step?: number; onChange: (v: number) => void; suffix?: string }) {
  return (
    <div className="flex w-full items-center gap-3">
      <input type="range" value={value} min={min} max={max} step={step} onChange={(e) => onChange(Number(e.target.value))} />
      <span className="text-muted w-12 shrink-0 text-right text-xs tabular-nums">
        {Number.isInteger(step) ? Math.round(value) : value.toFixed(2)}
        {suffix}
      </span>
    </div>
  );
}

export function Segmented<T extends string | number>({ value, options, onChange }: { value: T; options: { value: T; label: string }[]; onChange: (v: T) => void }) {
  return (
    <div className="bd r-sm inline-flex overflow-hidden bg-surface2 p-0.5">
      {options.map((o) => (
        <button key={String(o.value)} onClick={() => onChange(o.value)} className={cx("r-sm px-3 py-1 text-xs font-medium transition-colors", o.value === value ? "bg-accent-grad text-accentfg" : "text-muted hover:text-fg")}>
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function Tabs({ tabs, value, onChange }: { tabs: { id: string; label: string; badge?: number }[]; value: string; onChange: (id: string) => void }) {
  return (
    <div className="border-line flex shrink-0 gap-1 overflow-x-auto border-b px-2 pt-1">
      {tabs.map((t) => (
        <button key={t.id} onClick={() => onChange(t.id)} className={cx("relative flex items-center gap-1.5 whitespace-nowrap px-3 py-2 text-xs font-medium transition-colors", t.id === value ? "text-accent" : "text-muted hover:text-fg")}>
          {t.label}
          {!!t.badge && <span className="badge">{t.badge}</span>}
          {t.id === value && <span className="bg-accent-grad absolute inset-x-2 -bottom-px h-0.5 rounded-full" />}
        </button>
      ))}
    </div>
  );
}

export function Modal({ open, onClose, title, children, width = 440 }: { open: boolean; onClose: () => void; title: string; children: ReactNode; width?: number }) {
  useEffect(() => {
    if (!open) return;
    const h = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", h);
    return () => window.removeEventListener("keydown", h);
  }, [open, onClose]);
  if (!open || typeof document === "undefined") return null;
  return createPortal(
    <div className="anim-fade fixed inset-0 z-[9000] flex items-center justify-center bg-black/60 p-3 backdrop-blur-[2px]" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div role="dialog" aria-modal aria-label={title} className="anim-pop glass r-lg shadow-theme flex max-h-[90vh] w-full flex-col overflow-hidden" style={{ maxWidth: width, background: "var(--surface)" }}>
        <div className="border-line flex items-center justify-between border-b px-4 py-3">
          <h2 className="font-heading text-sm font-semibold">{title}</h2>
          <button className="btn btn-ghost btn-icon" onClick={onClose} aria-label="Fechar">
            <Icon name="x" size={16} />
          </button>
        </div>
        <div className="overflow-y-auto p-4">{children}</div>
      </div>
    </div>,
    document.body,
  );
}

export interface MenuItem {
  label: string;
  icon?: string;
  onClick: () => void;
  danger?: boolean;
  hidden?: boolean;
}

export function Dropdown({ trigger, items, align = "right", title }: { trigger: ReactNode; items: MenuItem[]; align?: "left" | "right"; title?: string }) {
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState({ top: 0, left: 0 });
  const btn = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (!open || !btn.current) return;
    const r = btn.current.getBoundingClientRect();
    const mw = 210;
    const mh = menu.current?.offsetHeight ?? 200;
    let left = align === "right" ? r.right - mw : r.left;
    left = Math.max(8, Math.min(left, window.innerWidth - mw - 8));
    let top = r.bottom + 4;
    if (top + mh > window.innerHeight - 8) top = Math.max(8, r.top - mh - 4);
    setPos({ top, left });
  }, [open, align]);
  useEffect(() => {
    if (!open) return;
    const close = (e: Event) => {
      if (menu.current?.contains(e.target as Node) || btn.current?.contains(e.target as Node)) return;
      setOpen(false);
    };
    const esc = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    window.addEventListener("pointerdown", close);
    window.addEventListener("keydown", esc);
    return () => {
      window.removeEventListener("pointerdown", close);
      window.removeEventListener("keydown", esc);
    };
  }, [open]);
  const visible = items.filter((i) => !i.hidden);
  return (
    <>
      <button ref={btn} className="btn btn-ghost btn-icon" onClick={() => setOpen((o) => !o)} aria-haspopup="menu" aria-expanded={open} title={title}>
        {trigger}
      </button>
      {open &&
        createPortal(
          <div ref={menu} role="menu" className="anim-pop glass shadow-theme r fixed z-[9500] w-[210px] p-1" style={{ top: pos.top, left: pos.left, background: "var(--surface)" }}>
            {visible.map((i) => (
              <button
                key={i.label}
                role="menuitem"
                className={cx("row w-full text-left text-sm", i.danger && "text-red-400")}
                onClick={() => {
                  setOpen(false);
                  i.onClick();
                }}
              >
                {i.icon && <Icon name={i.icon} size={15} />}
                {i.label}
              </button>
            ))}
          </div>,
          document.body,
        )}
    </>
  );
}

export function Field({ label, desc, children, stack }: { label: string; desc?: string; children: ReactNode; stack?: boolean }) {
  return (
    <div className={cx("border-line flex gap-3 border-b py-3 last:border-0", stack ? "flex-col" : "items-center justify-between")}>
      <div className="min-w-0 flex-1">
        <div className="text-sm font-medium">{label}</div>
        {desc && <div className="text-muted mt-0.5 text-xs leading-relaxed">{desc}</div>}
      </div>
      <div className={cx(stack ? "w-full" : "shrink-0", !stack && "max-w-[55%]")}>{children}</div>
    </div>
  );
}

export function Logo({ size = 32 }: { size?: number }) {
  // eslint-disable-next-line @next/next/no-img-element
  return <img src="/logo.png" alt="SUNNER" width={size} height={size} className="shrink-0 rounded-[22%]" draggable={false} />;
}

export function Confirm({ open, title, text, confirmLabel = "Confirmar", danger, onConfirm, onClose }: { open: boolean; title: string; text: string; confirmLabel?: string; danger?: boolean; onConfirm: () => void; onClose: () => void }) {
  return (
    <Modal open={open} onClose={onClose} title={title} width={380}>
      <p className="text-muted mb-4 text-sm leading-relaxed">{text}</p>
      <div className="flex justify-end gap-2">
        <button className="btn" onClick={onClose}>
          Cancelar
        </button>
        <button
          className={cx("btn", danger ? "btn-danger" : "btn-primary")}
          onClick={() => {
            onClose();
            onConfirm();
          }}
        >
          {confirmLabel}
        </button>
      </div>
    </Modal>
  );
}
