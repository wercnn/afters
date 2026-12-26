"use client";
// The app's one place for sound (docs/design.md, "Sound and motion"). Generated with Web Audio, no files.
// Only call it from a tap handler: the AudioContext is created on first use, which browsers allow after a gesture.
// Every failure is swallowed, so a browser without audio is simply silent.

export type Cue = "copy";

let ctx: AudioContext | undefined;
let bus: GainNode | undefined;

function context() {
  const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctor) throw new Error("no audio");
  ctx ??= new Ctor();
  if (ctx.state === "suspended") void ctx.resume().catch(() => {});
  return ctx;
}

// One bus: the dry sound plus a faint, very short room echo, so the click sounds like it happened in a room.
function out(c: AudioContext) {
  if (bus) return bus;
  bus = c.createGain();
  const dry = c.createGain();
  dry.gain.value = 0.9;
  const len = Math.floor(c.sampleRate * 0.18);
  const ir = c.createBuffer(2, len, c.sampleRate);
  for (let ch = 0; ch < 2; ch++) {
    const d = ir.getChannelData(ch);
    for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 4);
  }
  const verb = c.createConvolver();
  verb.buffer = ir;
  const wet = c.createGain();
  wet.gain.value = 0.22;
  const tone = c.createBiquadFilter();
  tone.type = "lowpass";
  tone.frequency.value = 7000;
  bus.connect(tone);
  tone.connect(dry).connect(c.destination);
  tone.connect(verb).connect(wet).connect(c.destination);
  return bus;
}

// A burst of filtered noise: the body of a mechanical click.
function noise(c: AudioContext, at: number, len: number,
  { freq = 2000, q = 1, gain = 0.3, type = "bandpass", curve = 3 }: { freq?: number; q?: number; gain?: number; type?: BiquadFilterType; curve?: number } = {}) {
  const n = Math.max(1, Math.floor(c.sampleRate * len));
  const buf = c.createBuffer(1, n, c.sampleRate);
  const d = buf.getChannelData(0);
  for (let i = 0; i < n; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / n, curve);
  const s = c.createBufferSource();
  s.buffer = buf;
  const f = c.createBiquadFilter();
  f.type = type;
  f.frequency.value = freq;
  f.Q.value = q;
  const g = c.createGain();
  g.gain.value = gain;
  s.connect(f).connect(g).connect(out(c));
  s.start(c.currentTime + at);
}

// A compact digital camera: a tiny focus tick, a light shutter click and the faint crackle of the flash. Under 0.2 s.
function digicam(c: AudioContext) {
  noise(c, 0, 0.006, { freq: 6000, q: 3, gain: 0.08 });
  noise(c, 0.09, 0.01, { freq: 4500, q: 1.2, gain: 0.32 });
  noise(c, 0.09, 0.016, { freq: 2200, q: 1, gain: 0.18 });
  noise(c, 0.092, 0.05, { freq: 8000, type: "highpass", q: 0.5, gain: 0.05, curve: 2 });
  noise(c, 0.13, 0.008, { freq: 3800, q: 1.5, gain: 0.2 });
}

/** Call synchronously at the start of the tap: creates and resumes the context inside the gesture (iOS Safari needs that). */
export function unlockAudio() {
  try {
    context();
  } catch {
    // No audio: stay silent.
  }
}

export function playCue(cue: Cue) {
  try {
    const c = context();
    if (cue === "copy") digicam(c);
  } catch {
    // No audio, or the browser refused: stay silent.
  }
}
