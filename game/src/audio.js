// Procedural WebAudio sounds for Fog Harbor Lighthouse — no audio files.
// Gentle harbour palette: wooden creaks, a low foghorn on the beam turn,
// glassy shard chimes, beacon bells, waves underneath it all.

let ctx = null;
let master = null;
let muted = false;

function ensure() {
  if (ctx) return true;
  const AC = window.AudioContext || window.webkitAudioContext;
  if (!AC) return false;
  ctx = new AC();
  master = ctx.createGain();
  master.gain.value = muted ? 0 : 0.5;
  master.connect(ctx.destination);
  startWaves();
  return true;
}

export function setMuted(m) {
  muted = m;
  if (master) master.gain.value = m ? 0 : 0.5;
}
export function isMuted() { return muted; }

// Filtered noise swells, like water against the pier piles.
function startWaves() {
  const len = ctx.sampleRate * 3;
  const buffer = ctx.createBuffer(1, len, ctx.sampleRate);
  const data = buffer.getChannelData(0);
  let last = 0;
  for (let i = 0; i < len; i++) {
    const white = Math.random() * 2 - 1;
    last = (last + 0.02 * white) / 1.02; // brown-ish
    data[i] = last * 3.2;
  }
  const src = ctx.createBufferSource();
  src.buffer = buffer;
  src.loop = true;
  const filter = ctx.createBiquadFilter();
  filter.type = 'lowpass';
  filter.frequency.value = 420;
  const gain = ctx.createGain();
  gain.gain.value = 0.10;
  const lfo = ctx.createOscillator();
  lfo.frequency.value = 0.09;
  const lfoGain = ctx.createGain();
  lfoGain.gain.value = 0.05;
  lfo.connect(lfoGain);
  lfoGain.connect(gain.gain);
  src.connect(filter); filter.connect(gain); gain.connect(master);
  src.start(); lfo.start();
}

function tone(freq, dur, { type = 'sine', gain = 0.2, slideTo = null, delay = 0 } = {}) {
  if (!ensure() || muted) return;
  const t0 = ctx.currentTime + delay;
  const osc = ctx.createOscillator();
  const g = ctx.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, t0);
  if (slideTo) osc.frequency.exponentialRampToValueAtTime(slideTo, t0 + dur);
  g.gain.setValueAtTime(0, t0);
  g.gain.linearRampToValueAtTime(gain, t0 + 0.012);
  g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
  osc.connect(g); g.connect(master);
  osc.start(t0); osc.stop(t0 + dur + 0.05);
}

function noiseBurst(dur, { freq = 900, gain = 0.12, q = 1.2, delay = 0 } = {}) {
  if (!ensure() || muted) return;
  const t0 = ctx.currentTime + delay;
  const len = Math.max(1, Math.floor(ctx.sampleRate * dur));
  const buffer = ctx.createBuffer(1, len, ctx.sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < len; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / len);
  const src = ctx.createBufferSource();
  src.buffer = buffer;
  const filter = ctx.createBiquadFilter();
  filter.type = 'bandpass';
  filter.frequency.value = freq;
  filter.Q.value = q;
  const g = ctx.createGain();
  g.gain.value = gain;
  src.connect(filter); filter.connect(g); g.connect(master);
  src.start(t0);
}

export const sfx = {
  unlock() { if (ensure() && ctx.state === 'suspended') ctx.resume(); },
  step(onPlank) {
    if (onPlank) { noiseBurst(0.14, { freq: 320, gain: 0.16, q: 2.5 }); tone(96, 0.12, { type: 'triangle', gain: 0.10 }); }
    else { noiseBurst(0.07, { freq: 1400, gain: 0.05 }); tone(150, 0.06, { type: 'triangle', gain: 0.05 }); }
  },
  wait() { tone(392, 0.16, { type: 'sine', gain: 0.05 }); },
  bump() { tone(110, 0.09, { type: 'square', gain: 0.045, slideTo: 82 }); },
  beamTurn() { tone(73.4, 0.5, { type: 'sine', gain: 0.035 }); tone(110, 0.5, { type: 'sine', gain: 0.02 }); },
  shard() {
    tone(1318.5, 0.35, { gain: 0.16 });
    tone(1975.5, 0.45, { gain: 0.12, delay: 0.07 });
    tone(2637, 0.5, { gain: 0.07, delay: 0.14 });
  },
  beacon() {
    tone(659.3, 0.7, { type: 'triangle', gain: 0.16 });
    tone(1318.5, 0.5, { gain: 0.05 });
  },
  caught() {
    tone(220, 0.5, { type: 'sawtooth', gain: 0.10, slideTo: 73.4 });
    noiseBurst(0.4, { freq: 500, gain: 0.14, q: 0.8 });
  },
  undo() { tone(523.3, 0.14, { gain: 0.07, slideTo: 392 }); },
  click() { tone(880, 0.06, { type: 'triangle', gain: 0.07 }); },
  win() {
    [523.3, 659.3, 784, 1046.5, 1318.5].forEach((f, i) =>
      tone(f, 0.65, { type: 'triangle', gain: 0.15, delay: i * 0.11 }));
    tone(261.6, 1.4, { gain: 0.08, delay: 0.1 });
  },
  unlockDoor() {
    tone(783.99, 0.4, { gain: 0.12 });
    tone(1174.7, 0.55, { gain: 0.10, delay: 0.1 });
  },
};
