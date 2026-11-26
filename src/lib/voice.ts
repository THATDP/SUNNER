import { api, errMsg } from "./api";
import { app, toast } from "./app-state";
import { prefsStore, setPrefs } from "./prefs";
import { playBuiltin } from "./sounds";
import { bus, createStore } from "./store";
import type { VoiceParticipant } from "./types";

export interface VoiceState {
  roomId: string | null;
  status: "idle" | "connecting" | "connected" | "reconnecting" | "error";
  error: string | null;
  muted: boolean;
  deafened: boolean;
  forcedMute: boolean;
  listenOnly: boolean;
  screenSharing: boolean;
  pttActive: boolean;
  speaking: Record<string, boolean>;
  peers: Record<string, string>; // userId -> connection state
  screens: Record<string, MediaStream>;
  turn: boolean;
  localLevel: number;
}

export const voiceStore = createStore<VoiceState>({
  roomId: null,
  status: "idle",
  error: null,
  muted: false,
  deafened: false,
  forcedMute: false,
  listenOnly: false,
  screenSharing: false,
  pttActive: false,
  speaking: {},
  peers: {},
  screens: {},
  turn: false,
  localLevel: 0,
});

interface Peer {
  id: string;
  pc: RTCPeerConnection;
  polite: boolean;
  makingOffer: boolean;
  ignoreOffer: boolean;
  pending: RTCIceCandidateInit[];
  meta: { micStreamId?: string; screenStreamId?: string };
  micSender?: RTCRtpSender;
  screenSenders: RTCRtpSender[];
  audio?: HTMLAudioElement;
  analyser?: AnalyserNode;
  source?: MediaStreamAudioSourceNode;
  hold: number;
  disconnectTimer?: ReturnType<typeof setTimeout>;
}

let iceServers: RTCIceServer[] = [{ urls: ["stun:stun.l.google.com:19302"] }];
const peers = new Map<string, Peer>();
let localStream: MediaStream | null = null;
let screenStream: MediaStream | null = null;
let actx: AudioContext | null = null;
let localAnalyser: AnalyserNode | null = null;
let localSource: MediaStreamAudioSourceNode | null = null;
let loop: ReturnType<typeof setInterval> | undefined;
let sendQueue: Promise<unknown> = Promise.resolve();
let localHold = 0;
let rejoining = false;
const buf = new Uint8Array(1024);

const me = () => app.get().me?.id ?? "";
const roomId = () => voiceStore.get().roomId;

function audioCtx() {
  if (!actx) actx = new AudioContext();
  if (actx.state === "suspended") void actx.resume();
  return actx;
}

function rms(an: AnalyserNode) {
  an.getByteTimeDomainData(buf);
  let sum = 0;
  for (let i = 0; i < an.fftSize && i < buf.length; i++) {
    const v = (buf[i] - 128) / 128;
    sum += v * v;
  }
  return Math.sqrt(sum / Math.min(an.fftSize, buf.length));
}

function signal(to: string, data: unknown) {
  const r = roomId();
  if (!r) return;
  sendQueue = sendQueue.then(() => api("/voice/signal", { body: { roomId: r, to, data } }).catch(() => {}));
}

function meta() {
  return { micStreamId: localStream?.id, screenStreamId: screenStream?.id };
}

function setPeerState(id: string, st: string) {
  voiceStore.set((s) => ({ peers: { ...s.peers, [id]: st } }));
}

function applyVolume(p: Peer) {
  if (!p.audio) return;
  const pr = prefsStore.get();
  const uv = pr.userVolumes[p.id] ?? 100;
  p.audio.volume = Math.min(1, Math.max(0, (uv / 100) * (pr.outputVolume / 100)));
  p.audio.muted = voiceStore.get().deafened;
  const el = p.audio as HTMLAudioElement & { setSinkId?: (id: string) => Promise<void> };
  if (el.setSinkId) el.setSinkId(pr.outputDeviceId === "default" ? "" : pr.outputDeviceId).catch(() => {});
}
export function applyAllVolumes() {
  peers.forEach(applyVolume);
}

function createPeer(id: string): Peer {
  const pc = new RTCPeerConnection({ iceServers });
  const p: Peer = { id, pc, polite: me() > id, makingOffer: false, ignoreOffer: false, pending: [], meta: {}, screenSenders: [], hold: 0 };
  peers.set(id, p);
  setPeerState(id, "connecting");
  if (localStream) for (const t of localStream.getAudioTracks()) p.micSender = pc.addTrack(t, localStream);
  if (screenStream) for (const t of screenStream.getTracks()) p.screenSenders.push(pc.addTrack(t, screenStream));
  pc.onicecandidate = (e) => {
    if (e.candidate) signal(id, { type: "ice", candidate: e.candidate.toJSON() });
  };
  pc.onnegotiationneeded = async () => {
    try {
      p.makingOffer = true;
      await pc.setLocalDescription();
      signal(id, { type: "desc", desc: pc.localDescription, meta: meta() });
    } catch {
    } finally {
      p.makingOffer = false;
    }
  };
  pc.ontrack = (e) => {
    const stream = e.streams[0];
    if (!stream) return;
    const isScreen = (p.meta.screenStreamId && stream.id === p.meta.screenStreamId) || (e.track.kind === "video") || (p.meta.micStreamId && stream.id !== p.meta.micStreamId);
    if (isScreen) {
      voiceStore.set((s) => ({ screens: { ...s.screens, [id]: stream } }));
      stream.onremovetrack = () => {
        if (!stream.getTracks().length) voiceStore.set((s) => {
          const { [id]: _, ...rest } = s.screens;
          void _;
          return { screens: rest };
        });
      };
      return;
    }
    if (!p.audio) {
      const a = new Audio();
      a.autoplay = true;
      a.srcObject = stream;
      p.audio = a;
      applyVolume(p);
      a.play().catch(() => {});
      try {
        const c = audioCtx();
        p.source = c.createMediaStreamSource(stream);
        p.analyser = c.createAnalyser();
        p.analyser.fftSize = 512;
        p.source.connect(p.analyser);
      } catch {}
    }
  };
  pc.oniceconnectionstatechange = () => {
    const st = pc.iceConnectionState;
    setPeerState(id, st);
    clearTimeout(p.disconnectTimer);
    if (st === "failed") pc.restartIce();
    if (st === "disconnected") p.disconnectTimer = setTimeout(() => pc.iceConnectionState !== "connected" && pc.iceConnectionState !== "completed" && pc.restartIce(), 4000);
  };
  return p;
}

function closePeer(id: string) {
  const p = peers.get(id);
  if (!p) return;
  clearTimeout(p.disconnectTimer);
  try {
    p.pc.close();
  } catch {}
  if (p.audio) {
    p.audio.srcObject = null;
    p.audio.remove();
  }
  try {
    p.source?.disconnect();
  } catch {}
  peers.delete(id);
  voiceStore.set((s) => {
    const { [id]: _a, ...peersRest } = s.peers;
    const { [id]: _b, ...screens } = s.screens;
    const { [id]: _c, ...speaking } = s.speaking;
    void _a;
    void _b;
    void _c;
    return { peers: peersRest, screens, speaking };
  });
}

async function onSignal(ev: { roomId: string; from: string; data: unknown }) {
  if (ev.roomId !== roomId()) return;
  const d = ev.data as { type: string; desc?: RTCSessionDescriptionInit; candidate?: RTCIceCandidateInit; meta?: Peer["meta"] };
  if (d.type === "bye") {
    closePeer(ev.from);
    return;
  }
  const p = peers.get(ev.from) ?? createPeer(ev.from);
  const pc = p.pc;
  try {
    if (d.type === "desc" && d.desc) {
      p.meta = d.meta ?? {};
      const collision = d.desc.type === "offer" && (p.makingOffer || pc.signalingState !== "stable");
      p.ignoreOffer = !p.polite && collision;
      if (p.ignoreOffer) return;
      await pc.setRemoteDescription(d.desc);
      for (const c of p.pending.splice(0)) await pc.addIceCandidate(c).catch(() => {});
      if (d.desc.type === "offer") {
        await pc.setLocalDescription();
        signal(ev.from, { type: "desc", desc: pc.localDescription, meta: meta() });
      }
    } else if (d.type === "ice" && d.candidate) {
      if (!pc.remoteDescription) p.pending.push(d.candidate);
      else await pc.addIceCandidate(d.candidate).catch((e) => {
        if (!p.ignoreOffer) throw e;
      });
    }
  } catch {
    /* negotiation errors are recovered by ICE restart / rejoin */
  }
}

function onVoice(ev: { roomId: string; participants: VoiceParticipant[] }) {
  if (ev.roomId !== roomId()) return;
  const ids = new Set(ev.participants.map((x) => x.userId));
  const st = voiceStore.get();
  if (st.status === "connected" && !ids.has(me()) && !rejoining) {
    void rejoin();
    return;
  }
  for (const id of [...peers.keys()]) if (!ids.has(id)) {
    closePeer(id);
    playBuiltin("leave", 0.4);
  }
  for (const part of ev.participants) {
    if (part.userId !== me() && !peers.has(part.userId) && st.status === "connected") playBuiltin("join", 0.4);
    if (!part.screen && st.screens[part.userId] && part.userId !== me()) voiceStore.set((s) => {
      const { [part.userId]: _, ...rest } = s.screens;
      void _;
      return { screens: rest };
    });
  }
  const mine = ev.participants.find((x) => x.userId === me());
  if (mine && mine.muted !== st.muted && st.forcedMute !== false) syncMute();
  const members = app.get().rooms[st.roomId ?? ""];
  void members;
  // apply deafen/mute flags of others: nothing to do locally, UI reads app.voice
}

function startLoop() {
  clearInterval(loop);
  loop = setInterval(() => {
    const pr = prefsStore.get();
    const st = voiceStore.get();
    const speaking: Record<string, boolean> = { ...st.speaking };
    let changed = false;
    // local
    let level = 0;
    if (localAnalyser) level = rms(localAnalyser);
    const thr = 0.005 + (1 - pr.sensitivity / 100) * 0.115;
    const now = Date.now();
    let gate = true;
    if (pr.voiceMode === "vad") {
      if (level > thr) localHold = now + 350;
      gate = now < localHold;
    } else if (pr.voiceMode === "ptt") gate = st.pttActive;
    const open = !st.muted && !st.forcedMute && gate && !!localStream;
    localStream?.getAudioTracks().forEach((t) => {
      if (t.enabled !== open) t.enabled = open;
    });
    const meSpeaking = open && level > Math.min(thr, 0.02);
    if (!!speaking[me()] !== meSpeaking) {
      speaking[me()] = meSpeaking;
      changed = true;
    }
    // remote
    for (const p of peers.values()) {
      if (!p.analyser) continue;
      const l = rms(p.analyser);
      if (l > 0.015) p.hold = now + 250;
      const sp = now < p.hold && !st.deafened;
      if (!!speaking[p.id] !== sp) {
        speaking[p.id] = sp;
        changed = true;
      }
    }
    if (changed || Math.abs(st.localLevel - level) > 0.02) voiceStore.set({ speaking: changed ? speaking : st.speaking, localLevel: level });
  }, 60);
}

async function getMic(): Promise<MediaStream> {
  const pr = prefsStore.get();
  return navigator.mediaDevices.getUserMedia({
    audio: {
      deviceId: pr.inputDeviceId && pr.inputDeviceId !== "default" ? { exact: pr.inputDeviceId } : undefined,
      echoCancellation: pr.echoCancellation,
      noiseSuppression: pr.noiseSuppression,
      autoGainControl: pr.autoGainControl,
    },
    video: false,
  });
}

function attachLocalAnalyser() {
  try {
    localSource?.disconnect();
  } catch {}
  localAnalyser = null;
  if (!localStream) return;
  const c = audioCtx();
  localSource = c.createMediaStreamSource(localStream);
  localAnalyser = c.createAnalyser();
  localAnalyser.fftSize = 512;
  localSource.connect(localAnalyser);
}

async function syncMute() {
  const r = roomId();
  if (!r) return;
  const st = voiceStore.get();
  try {
    const d = await api("/voice/state", { body: { roomId: r, muted: st.muted, deafened: st.deafened, screen: st.screenSharing } });
    voiceStore.set({ forcedMute: !!d.forcedMute });
    if (d.forcedMute && !st.muted) voiceStore.set({ muted: true });
  } catch {}
}

/* ------------------------------ public API ----------------------------- */

export async function joinVoice(room: string) {
  if (roomId() === room && voiceStore.get().status !== "idle") return;
  if (roomId()) await leaveVoice();
  voiceStore.set({ roomId: room, status: "connecting", error: null, speaking: {}, peers: {}, screens: {}, listenOnly: false, muted: prefsStore.get().joinMuted, deafened: false });
  try {
    try {
      const ice = await api("/voice/ice");
      iceServers = ice.iceServers;
      voiceStore.set({ turn: !!ice.turnConfigured });
    } catch {}
    try {
      localStream = await getMic();
      attachLocalAnalyser();
    } catch (e) {
      localStream = null;
      voiceStore.set({ listenOnly: true, muted: true });
      toast({ kind: "error", title: "Microfone indisponível", body: `${errMsg(e)} Você entrou apenas para ouvir.` }, 8000);
    }
    const d = await api("/voice/join", { body: { roomId: room } });
    voiceStore.set({ forcedMute: !!d.forcedMute, muted: voiceStore.get().muted || !!d.forcedMute, status: "connected" });
    for (const part of d.participants as VoiceParticipant[]) if (part.userId !== me()) createPeer(part.userId);
    app.set((s) => ({ voice: { ...s.voice, [room]: d.participants } }));
    startLoop();
    playBuiltin("join", 0.5);
    await syncMute();
  } catch (e) {
    cleanupLocal();
    voiceStore.set({ status: "error", error: errMsg(e), roomId: null });
    toast({ kind: "error", title: "Não foi possível entrar na voz", body: errMsg(e) });
  }
}

function cleanupLocal() {
  clearInterval(loop);
  for (const id of [...peers.keys()]) closePeer(id);
  localStream?.getTracks().forEach((t) => t.stop());
  screenStream?.getTracks().forEach((t) => t.stop());
  localStream = null;
  screenStream = null;
  try {
    localSource?.disconnect();
  } catch {}
  localAnalyser = null;
}

export async function leaveVoice() {
  const r = roomId();
  cleanupLocal();
  voiceStore.set({ roomId: null, status: "idle", error: null, screenSharing: false, speaking: {}, peers: {}, screens: {}, pttActive: false, localLevel: 0, muted: false, deafened: false, forcedMute: false, listenOnly: false });
  if (r) {
    playBuiltin("leave", 0.5);
    await api("/voice/leave", { body: {} }).catch(() => {});
  }
}

async function rejoin() {
  const r = roomId();
  if (!r || rejoining) return;
  rejoining = true;
  voiceStore.set({ status: "reconnecting" });
  try {
    for (const id of [...peers.keys()]) closePeer(id);
    const d = await api("/voice/join", { body: { roomId: r } });
    for (const part of d.participants as VoiceParticipant[]) if (part.userId !== me()) createPeer(part.userId);
    voiceStore.set({ status: "connected" });
    await syncMute();
  } catch (e) {
    voiceStore.set({ status: "error", error: errMsg(e) });
  } finally {
    rejoining = false;
  }
}

export async function toggleMute() {
  const st = voiceStore.get();
  if (!st.roomId) return;
  if (st.forcedMute) {
    toast({ kind: "error", title: "Um moderador silenciou você nesta sala." });
    return;
  }
  if (st.muted && !localStream) {
    try {
      localStream = await getMic();
      attachLocalAnalyser();
      peers.forEach((p) => {
        for (const t of localStream!.getAudioTracks()) p.micSender = p.pc.addTrack(t, localStream!);
      });
      voiceStore.set({ listenOnly: false });
    } catch (e) {
      toast({ kind: "error", title: "Microfone indisponível", body: errMsg(e) });
      return;
    }
  }
  voiceStore.set({ muted: !st.muted });
  await syncMute();
}

export async function toggleDeafen() {
  const st = voiceStore.get();
  if (!st.roomId) return;
  voiceStore.set({ deafened: !st.deafened, muted: !st.deafened ? true : st.muted });
  applyAllVolumes();
  await syncMute();
}

export function setPtt(on: boolean) {
  if (voiceStore.get().pttActive !== on) voiceStore.set({ pttActive: on });
}

export function setUserVolume(userId: string, v: number) {
  setPrefs({ userVolumes: { ...prefsStore.get().userVolumes, [userId]: v } });
  applyAllVolumes();
}

export async function switchInput() {
  if (!localStream) return;
  try {
    const ns = await getMic();
    const track = ns.getAudioTracks()[0];
    for (const p of peers.values()) await p.micSender?.replaceTrack(track);
    localStream.getTracks().forEach((t) => t.stop());
    // keep the same MediaStream id for peers: swap track inside existing stream
    const old = localStream;
    old.getAudioTracks().forEach((t) => old.removeTrack(t));
    old.addTrack(track);
    attachLocalAnalyser();
  } catch (e) {
    toast({ kind: "error", title: "Falha ao trocar o microfone", body: errMsg(e) });
  }
}

export async function startScreen() {
  const st = voiceStore.get();
  if (!st.roomId || screenStream) return;
  if (!navigator.mediaDevices?.getDisplayMedia) {
    toast({ kind: "error", title: "Seu navegador não suporta compartilhamento de tela." });
    return;
  }
  const pr = prefsStore.get();
  const dims = pr.screenResolution === "720" ? { width: { ideal: 1280 }, height: { ideal: 720 } } : pr.screenResolution === "1080" ? { width: { ideal: 1920 }, height: { ideal: 1080 } } : {};
  try {
    screenStream = await navigator.mediaDevices.getDisplayMedia({
      video: { ...dims, frameRate: { ideal: pr.screenFps }, cursor: pr.screenCursor } as unknown as MediaTrackConstraints,
      audio: pr.screenAudio,
    });
  } catch (e) {
    screenStream = null;
    if ((e as DOMException).name !== "NotAllowedError") toast({ kind: "error", title: "Não foi possível iniciar a transmissão", body: errMsg(e) });
    return;
  }
  const v = screenStream.getVideoTracks()[0];
  if (v) {
    v.contentHint = "detail";
    v.onended = () => void stopScreen();
  }
  peers.forEach((p) => {
    for (const t of screenStream!.getTracks()) p.screenSenders.push(p.pc.addTrack(t, screenStream!));
  });
  voiceStore.set((s) => ({ screenSharing: true, screens: { ...s.screens, [me()]: screenStream! } }));
  await syncMute();
}

export async function stopScreen() {
  if (!screenStream) return;
  const s = screenStream;
  screenStream = null;
  peers.forEach((p) => {
    for (const sn of p.screenSenders) {
      try {
        p.pc.removeTrack(sn);
      } catch {}
    }
    p.screenSenders = [];
  });
  s.getTracks().forEach((t) => {
    t.onended = null;
    t.stop();
  });
  voiceStore.set((st) => {
    const { [me()]: _, ...rest } = st.screens;
    void _;
    return { screenSharing: false, screens: rest };
  });
  await syncMute();
}

/* ------------------------- devices & mic test --------------------------- */

export async function listDevices(): Promise<{ inputs: MediaDeviceInfo[]; outputs: MediaDeviceInfo[]; labelsHidden: boolean }> {
  if (!navigator.mediaDevices?.enumerateDevices) return { inputs: [], outputs: [], labelsHidden: false };
  const all = await navigator.mediaDevices.enumerateDevices();
  const inputs = all.filter((d) => d.kind === "audioinput");
  return { inputs, outputs: all.filter((d) => d.kind === "audiooutput"), labelsHidden: inputs.length > 0 && inputs.every((d) => !d.label) };
}

export async function requestMicPermission() {
  const s = await navigator.mediaDevices.getUserMedia({ audio: true });
  s.getTracks().forEach((t) => t.stop());
}

export async function startMicTest(onLevel: (l: number) => void, loopback: boolean) {
  const stream = await getMic();
  const c = new AudioContext();
  const src = c.createMediaStreamSource(stream);
  const an = c.createAnalyser();
  an.fftSize = 512;
  src.connect(an);
  let audio: HTMLAudioElement | null = null;
  if (loopback) {
    audio = new Audio();
    audio.srcObject = stream;
    audio.volume = Math.min(1, prefsStore.get().outputVolume / 100);
    const el = audio as HTMLAudioElement & { setSinkId?: (id: string) => Promise<void> };
    const out = prefsStore.get().outputDeviceId;
    if (el.setSinkId) await el.setSinkId(out === "default" ? "" : out).catch(() => {});
    void audio.play().catch(() => {});
  }
  const t = setInterval(() => onLevel(rms(an)), 60);
  return () => {
    clearInterval(t);
    stream.getTracks().forEach((x) => x.stop());
    if (audio) audio.srcObject = null;
    void c.close();
  };
}

/* ------------------------------ wiring --------------------------------- */

let wired = false;
export function wireVoice() {
  if (wired || typeof window === "undefined") return;
  wired = true;
  bus.on("signal", onSignal as (d: unknown) => void);
  bus.on("voice", onVoice as (d: unknown) => void);
  bus.on("reconnected", () => {
    if (voiceStore.get().roomId) void rejoin();
  });
  prefsStore.subscribe(() => {
    applyAllVolumes();
    const pr = prefsStore.get();
    localStream?.getAudioTracks().forEach((t) => t.applyConstraints({ echoCancellation: pr.echoCancellation, noiseSuppression: pr.noiseSuppression, autoGainControl: pr.autoGainControl }).catch(() => {}));
  });
  window.addEventListener("beforeunload", () => {
    if (voiceStore.get().roomId) navigator.sendBeacon?.("/api/voice/leave", new Blob(["{}"], { type: "application/json" }));
  });
  window.addEventListener("blur", () => setPtt(false));
  navigator.mediaDevices?.addEventListener?.("devicechange", () => {
    if (voiceStore.get().roomId && localStream && localStream.getAudioTracks()[0]?.readyState === "ended") void switchInput();
  });
}
