import { prefsStore } from "./prefs";

export interface SoundDef {
  id: string;
  label: string;
  emoji: string;
  category: string;
}

export const SOUNDS: SoundDef[] = [
  { id: "airhorn", label: "Buzina", emoji: "📯", category: "Efeitos" },
  { id: "laser", label: "Laser", emoji: "🔫", category: "Efeitos" },
  { id: "pop", label: "Pop", emoji: "🫧", category: "Efeitos" },
  { id: "boing", label: "Boing", emoji: "🪀", category: "Efeitos" },
  { id: "whoosh", label: "Whoosh", emoji: "💨", category: "Efeitos" },
  { id: "applause", label: "Aplausos", emoji: "👏", category: "Reações" },
  { id: "drumroll", label: "Rufar", emoji: "🥁", category: "Reações" },
  { id: "rimshot", label: "Rimshot", emoji: "🎭", category: "Reações" },
  { id: "alert", label: "Alerta", emoji: "🚨", category: "Reações" },
  { id: "win", label: "Vitória", emoji: "🏆", category: "Jogo" },
  { id: "fail", label: "Derrota", emoji: "💀", category: "Jogo" },
  { id: "coin", label: "Moeda", emoji: "🪙", category: "Jogo" },
  { id: "trombone", label: "Trombone triste", emoji: "🎺", category: "Jogo" },
  { id: "bell", label: "Sino", emoji: "🔔", category: "Musical" },
  { id: "sparkle", label: "Brilho", emoji: "✨", category: "Musical" },
  { id: "chord", label: "Acorde", emoji: "🎹", category: "Musical" },
];

let ctx: AudioContext | null = null;
let sinkApplied = "";
function ac(): AudioContext | null {
  if (typeof window === "undefined") return null;
  if (!ctx) {
    const C = window.AudioContext ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!C) return null;
    ctx = new C();
  }
  if (ctx.state === "suspended") void ctx.resume();
  const out = prefsStore.get().outputDeviceId;
  const anyCtx = ctx as AudioContext & { setSinkId?: (id: string) => Promise<void> };
  if (out && out !== sinkApplied && anyCtx.setSinkId) {
    sinkApplied = out;
    anyCtx.setSinkId(out === "default" ? "" : out).catch(() => {});
  }
  return ctx;
}

function tone(c: AudioContext, dest: AudioNode, f: number, t: number, d: number, type: OscillatorType = "sine", v = 0.5, f2?: number) {
  const o = c.createOscillator();
  const g = c.createGain();
  o.type = type;
  o.frequency.setValueAtTime(f, t);
  if (f2) o.frequency.exponentialRampToValueAtTime(f2, t + d);
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(v, t + 0.01);
  g.gain.exponentialRampToValueAtTime(0.0001, t + d);
  o.connect(g).connect(dest);
  o.start(t);
  o.stop(t + d + 0.05);
}
function noise(c: AudioContext, dest: AudioNode, t: number, d: number, freq: number, v = 0.4, q = 1) {
  const buf = c.createBuffer(1, Math.max(1, Math.floor(c.sampleRate * d)), c.sampleRate);
  const data = buf.getChannelData(0);
  for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
  const s = c.createBufferSource();
  s.buffer = buf;
  const f = c.createBiquadFilter();
  f.type = "bandpass";
  f.frequency.value = freq;
  f.Q.value = q;
  const g = c.createGain();
  g.gain.setValueAtTime(v, t);
  g.gain.exponentialRampToValueAtTime(0.0001, t + d);
  s.connect(f).connect(g).connect(dest);
  s.start(t);
}

export function playBuiltin(id: string, volume = 0.8) {
  const c = ac();
  if (!c) return;
  const master = c.createGain();
  master.gain.value = Math.min(1, Math.max(0, volume));
  master.connect(c.destination);
  const t = c.currentTime + 0.01;
  switch (id) {
    case "airhorn": [0, 0.02, 0.04].forEach((o) => tone(c, master, 466 + o * 400, t, 0.9, "sawtooth", 0.25)); break;
    case "laser": tone(c, master, 1600, t, 0.35, "sawtooth", 0.3, 120); break;
    case "pop": tone(c, master, 700, t, 0.12, "sine", 0.7, 180); break;
    case "boing": tone(c, master, 180, t, 0.6, "sine", 0.7, 700); tone(c, master, 700, t + 0.3, 0.4, "sine", 0.5, 260); break;
    case "whoosh": noise(c, master, t, 0.7, 900, 0.7, 0.6); break;
    case "applause": for (let i = 0; i < 40; i++) noise(c, master, t + Math.random() * 1.6, 0.05 + Math.random() * 0.05, 1800 + Math.random() * 2500, 0.35, 0.8); break;
    case "drumroll": for (let i = 0; i < 28; i++) noise(c, master, t + i * 0.055, 0.06, 220, 0.4 + i * 0.01, 0.9); tone(c, master, 90, t + 1.55, 0.4, "sine", 0.9, 40); break;
    case "rimshot": tone(c, master, 120, t, 0.12, "sine", 0.8, 60); noise(c, master, t + 0.2, 0.08, 3000, 0.6); noise(c, master, t + 0.4, 0.2, 2500, 0.7); break;
    case "alert": [0, 0.3, 0.6].forEach((o) => { tone(c, master, 880, t + o, 0.12, "square", 0.2); tone(c, master, 660, t + o + 0.14, 0.12, "square", 0.2); }); break;
    case "win": [523, 659, 784, 1047].forEach((f, i) => tone(c, master, f, t + i * 0.12, 0.35, "triangle", 0.5)); tone(c, master, 1047, t + 0.5, 0.7, "triangle", 0.5); break;
    case "fail": [392, 349, 311, 262].forEach((f, i) => tone(c, master, f, t + i * 0.18, 0.3, "sawtooth", 0.25)); break;
    case "coin": tone(c, master, 988, t, 0.08, "square", 0.25); tone(c, master, 1319, t + 0.08, 0.4, "square", 0.25); break;
    case "trombone": tone(c, master, 233, t, 0.45, "sawtooth", 0.3, 220); tone(c, master, 220, t + 0.45, 0.45, "sawtooth", 0.3, 208); tone(c, master, 208, t + 0.9, 0.9, "sawtooth", 0.3, 120); break;
    case "bell": tone(c, master, 880, t, 1.4, "sine", 0.5); tone(c, master, 1320, t, 1.0, "sine", 0.25); tone(c, master, 2200, t, 0.6, "sine", 0.12); break;
    case "sparkle": for (let i = 0; i < 9; i++) tone(c, master, 1500 + Math.random() * 2500, t + i * 0.06, 0.25, "sine", 0.25); break;
    case "chord": [262, 330, 392, 523].forEach((f) => tone(c, master, f, t, 1.4, "triangle", 0.3)); break;
    case "notif-soft": tone(c, master, 740, t, 0.18, "sine", 0.5); tone(c, master, 988, t + 0.12, 0.25, "sine", 0.5); break;
    case "notif-chime": tone(c, master, 1047, t, 0.5, "sine", 0.4); tone(c, master, 1568, t + 0.1, 0.6, "sine", 0.3); break;
    case "notif-pop": tone(c, master, 520, t, 0.1, "sine", 0.6, 900); break;
    case "join": tone(c, master, 440, t, 0.1, "sine", 0.4); tone(c, master, 660, t + 0.1, 0.16, "sine", 0.4); break;
    case "leave": tone(c, master, 660, t, 0.1, "sine", 0.4); tone(c, master, 440, t + 0.1, 0.16, "sine", 0.4); break;
    default: tone(c, master, 600, t, 0.2);
  }
}

export function playUrl(url: string, volume = 0.8) {
  const a = new Audio(url);
  a.volume = Math.min(1, Math.max(0, volume));
  const out = prefsStore.get().outputDeviceId;
  const el = a as HTMLAudioElement & { setSinkId?: (id: string) => Promise<void> };
  if (out && el.setSinkId) el.setSinkId(out === "default" ? "" : out).catch(() => {});
  a.play().catch(() => {});
  return a;
}

export const NOTIF_SOUNDS = [
  { id: "notif-soft", label: "Suave" },
  { id: "notif-chime", label: "Sino" },
  { id: "notif-pop", label: "Pop" },
];
