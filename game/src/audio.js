// Procedural WebAudio for Fog Harbor Lighthouse — no audio files, no samples.
// Music: a slow harbour-night loop generated live — warm pad chords
// (Am7–Fmaj7–Cmaj7–G6), a soft bass root, sparse pentatonic plucks through a
// feedback delay, waves underneath, and an occasional distant lighthouse bell.
// Urgent mode (final 10% of the tide clock) quickens the loop and adds a
// ticking / heartbeat layer. SFX are short synthesized cues on their own bus
// so they never drown the music. Music and SFX mute independently.

// --- Pure state (unit-testable in Node; no window access at module scope) ---
export function createAudioState() {
  return { started: false, musicOn: true, sfxOn: true, urgent: false, bar: 0 };
}
const audioState = (state) =>
  state && typeof state === 'object' ? state : createAudioState();
export function toggleMusic(state) {
  const s = audioState(state);
  return { ...s, musicOn: !s.musicOn };
}
export function toggleSfx(state) {
  const s = audioState(state);
  return { ...s, sfxOn: !s.sfxOn };
}
export function setUrgentState(state, urgent) {
  return { ...audioState(state), urgent: !!urgent };
}
// Bar length in seconds: calm ~72bpm, urgent ~100bpm.
export function barSeconds(urgent) {
  return urgent ? 2.4 : 3.33;
}
// A backgrounded tab throttles setInterval to ~1/min while the audio
// clock keeps running. Without this, returning to the tab would try to
// schedule every missed bar at once (a burst of stale notes / a hang).
// Skip whole missed bars instead: music resumes on the next bar, in time.
export function skipMissedBars(nextBarAt, now, urgent) {
  const bar = barSeconds(urgent);
  if (!Number.isFinite(nextBarAt) || !Number.isFinite(now) || nextBarAt >= now - bar)
    return { nextBarAt, skipped: 0 };
  const skipped = Math.floor((now - nextBarAt) / bar);
  return { nextBarAt: now + 0.08, skipped };
}
// Chord progression: [bassRoot, padNotes...] in Hz.
export const PROGRESSION = [
  [55.0, 110.0, 130.81, 164.81, 196.0],   // Am7
  [43.65, 87.31, 110.0, 130.81, 164.81],  // Fmaj7
  [65.41, 130.81, 164.81, 196.0, 246.94], // Cmaj7
  [49.0, 98.0, 123.47, 146.83, 196.0],    // G6
];
export const MELODY = [440, 523.25, 587.33, 659.25, 783.99, 880];
// Layered harbour soundscape: pad + bass + plucks + bell + waves + rain
// patter + distant gulls, each on its own gain so nothing masks the SFX.
export const AUDIO_LAYERS = ['pad', 'bass', 'plucks', 'bell', 'waves', 'rain', 'gulls', 'urgent-tick'];

let state = createAudioState();
let ctx = null;
let master = null, musicBus = null, sfxBus = null, delaySend = null;
let schedTimer = null, nextBarAt = 0;

function ensure() {
  if (ctx) return true;
  if (typeof window === 'undefined') return false;
  const AC = window.AudioContext || window.webkitAudioContext;
  if (!AC) return false;
  ctx = new AC();
  master = ctx.createGain();
  master.gain.value = 0.9;
  // Gentle limiter-ish safety so stacked cues never clip harshly.
  const comp = ctx.createDynamicsCompressor();
  comp.threshold.value = -18; comp.ratio.value = 6;
  master.connect(comp); comp.connect(ctx.destination);
  musicBus = ctx.createGain(); musicBus.gain.value = state.musicOn ? 0.5 : 0;
  musicBus.connect(master);
  sfxBus = ctx.createGain(); sfxBus.gain.value = state.sfxOn ? 0.55 : 0;
  sfxBus.connect(master);
  // Feedback delay as a cheap harbour echo for plucks and bells.
  const delay = ctx.createDelay(1.5);
  delay.delayTime.value = 0.42;
  const fb = ctx.createGain(); fb.gain.value = 0.34;
  const wet = ctx.createGain(); wet.gain.value = 0.35;
  const damp = ctx.createBiquadFilter(); damp.type = 'lowpass'; damp.frequency.value = 1800;
  delay.connect(damp); damp.connect(fb); fb.connect(delay);
  delay.connect(wet); wet.connect(musicBus);
  delaySend = ctx.createGain(); delaySend.gain.value = 1;
  delaySend.connect(delay);
  startWaves();
  startRain();
  return true;
}

export function getAudioState() { return { ...state }; }
export function isMusicOn() { return state.musicOn; }
export function isSfxOn() { return state.sfxOn; }
export function isMuted() { return !state.sfxOn; }

export function setMusicOn(on) {
  state = { ...state, musicOn: !!on };
  if (musicBus) musicBus.gain.linearRampToValueAtTime(on ? 0.5 : 0, ctx.currentTime + 0.3);
  // Do not create an AudioContext at boot (autoplay warnings, suspended
  // scheduler): sfx.unlock() starts music on the first user gesture.
  if (on && ctx) startMusic();
}
export function setSfxOn(on) {
  state = { ...state, sfxOn: !!on };
  if (sfxBus) sfxBus.gain.value = on ? 0.55 : 0;
}
// Back-compat: the old single mute now drives the SFX bus.
export function setMuted(m) { setSfxOn(!m); }

export function setUrgent(urgent) {
  const was = state.urgent;
  state = setUrgentState(state, urgent);
  if (urgent && !was && ctx && state.sfxOn) sfx.urgentSting();
}

// Filtered noise swells, like water against the pier piles (music bus).
function startWaves() {
  const len = ctx.sampleRate * 3;
  const buffer = ctx.createBuffer(1, len, ctx.sampleRate);
  const data = buffer.getChannelData(0);
  let last = 0;
  for (let i = 0; i < len; i++) {
    const white = Math.random() * 2 - 1;
    last = (last + 0.02 * white) / 1.02;
    data[i] = last * 3.2;
  }
  const src = ctx.createBufferSource();
  src.buffer = buffer; src.loop = true;
  const filter = ctx.createBiquadFilter();
  filter.type = 'lowpass'; filter.frequency.value = 420;
  const gain = ctx.createGain(); gain.gain.value = 0.07;
  const lfo = ctx.createOscillator(); lfo.frequency.value = 0.09;
  const lfoGain = ctx.createGain(); lfoGain.gain.value = 0.035;
  lfo.connect(lfoGain); lfoGain.connect(gain.gain);
  src.connect(filter); filter.connect(gain); gain.connect(musicBus);
  src.start(); lfo.start();
}

// Soft rain patter: highpassed noise, barely-there, swelling slowly.
function startRain() {
  const len = ctx.sampleRate * 2;
  const buffer = ctx.createBuffer(1, len, ctx.sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < len; i++) data[i] = (Math.random() * 2 - 1) * 0.5;
  const src = ctx.createBufferSource(); src.buffer = buffer; src.loop = true;
  const filter = ctx.createBiquadFilter(); filter.type = 'highpass'; filter.frequency.value = 3800;
  const gain = ctx.createGain(); gain.gain.value = 0.012;
  const lfo = ctx.createOscillator(); lfo.frequency.value = 0.05;
  const lfoGain = ctx.createGain(); lfoGain.gain.value = 0.006;
  lfo.connect(lfoGain); lfoGain.connect(gain.gain);
  src.connect(filter); filter.connect(gain); gain.connect(musicBus);
  src.start(); lfo.start();
}
// One distant gull cry: two falling chirps through the harbour echo.
function gullCry(at) {
  for (const off of [0, 0.28]) {
    const osc = ctx.createOscillator(); osc.type = 'sine';
    osc.frequency.setValueAtTime(1480, at + off);
    osc.frequency.exponentialRampToValueAtTime(980, at + off + 0.22);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, at + off);
    g.gain.linearRampToValueAtTime(0.016, at + off + 0.04);
    g.gain.exponentialRampToValueAtTime(0.0001, at + off + 0.26);
    osc.connect(g); g.connect(musicBus);
    const send = ctx.createGain(); send.gain.value = 0.9;
    g.connect(send); send.connect(delaySend);
    osc.start(at + off); osc.stop(at + off + 0.3);
  }
}
function tone(freq, dur, { type = 'sine', gain = 0.2, slideTo = null, delay = 0, bus = null, echo = 0 } = {}) {
  if (!ensure()) return;
  const t0 = ctx.currentTime + delay;
  const osc = ctx.createOscillator();
  const g = ctx.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, t0);
  if (slideTo) osc.frequency.exponentialRampToValueAtTime(slideTo, t0 + dur);
  g.gain.setValueAtTime(0, t0);
  g.gain.linearRampToValueAtTime(gain, t0 + 0.012);
  g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
  osc.connect(g); g.connect(bus || sfxBus);
  if (echo > 0) { const send = ctx.createGain(); send.gain.value = echo; g.connect(send); send.connect(delaySend); }
  osc.start(t0); osc.stop(t0 + dur + 0.05);
}

function noiseBurst(dur, { freq = 900, gain = 0.12, q = 1.2, delay = 0, type = 'bandpass' } = {}) {
  if (!ensure()) return;
  const t0 = ctx.currentTime + delay;
  const len = Math.max(1, Math.floor(ctx.sampleRate * dur));
  const buffer = ctx.createBuffer(1, len, ctx.sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < len; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / len);
  const src = ctx.createBufferSource(); src.buffer = buffer;
  const filter = ctx.createBiquadFilter();
  filter.type = type; filter.frequency.value = freq; filter.Q.value = q;
  const g = ctx.createGain(); g.gain.value = gain;
  src.connect(filter); filter.connect(g); g.connect(sfxBus);
  src.start(t0);
}

// --- Music scheduler ---------------------------------------------------------
function padNote(freq, t0, dur) {
  for (const detune of [-4, 4]) {
    const osc = ctx.createOscillator();
    osc.type = 'triangle';
    osc.frequency.value = freq;
    osc.detune.value = detune;
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass'; filter.frequency.value = 900;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, t0);
    g.gain.linearRampToValueAtTime(0.045, t0 + dur * 0.35);
    g.gain.setValueAtTime(0.045, t0 + dur * 0.7);
    g.gain.linearRampToValueAtTime(0, t0 + dur);
    osc.connect(filter); filter.connect(g); g.connect(musicBus);
    osc.start(t0); osc.stop(t0 + dur + 0.1);
  }
}

function scheduleBar(barIndex, t0) {
  const bar = barSeconds(state.urgent);
  const [root, ...pad] = PROGRESSION[barIndex % PROGRESSION.length];
  for (const f of pad) padNote(f, t0, bar * 1.05);
  // Bass root, soft and round, with a fifth late in the bar.
  const bass = (freq, at, dur, gain) => {
    const osc = ctx.createOscillator(); osc.type = 'sine'; osc.frequency.value = freq;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, at);
    g.gain.linearRampToValueAtTime(gain, at + 0.05);
    g.gain.exponentialRampToValueAtTime(0.0001, at + dur);
    osc.connect(g); g.connect(musicBus);
    osc.start(at); osc.stop(at + dur + 0.05);
  };
  bass(root, t0, bar * 0.9, 0.16);
  bass(root * 1.5, t0 + bar * 0.55, bar * 0.4, 0.07);
  // Sparse pentatonic plucks — deterministic pattern per bar, lots of air.
  const pattern = [0, -1, 2, -1, 4, 3, -1, 1];
  pattern.forEach((deg, i) => {
    if (deg < 0) return;
    if ((barIndex + i) % 3 === 2) return; // leave gaps so it breathes
    const at = t0 + (i / pattern.length) * bar;
    const osc = ctx.createOscillator(); osc.type = 'sine';
    osc.frequency.value = MELODY[(deg + barIndex) % MELODY.length];
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, at);
    g.gain.linearRampToValueAtTime(0.055, at + 0.01);
    g.gain.exponentialRampToValueAtTime(0.0001, at + 0.9);
    osc.connect(g); g.connect(musicBus);
    const send = ctx.createGain(); send.gain.value = 0.7;
    g.connect(send); send.connect(delaySend);
    osc.start(at); osc.stop(at + 1);
  });
  // Distant lighthouse bell every four bars.
  if (barIndex % 4 === 3) {
    const at = t0 + bar * 0.5;
    for (const [f, g0] of [[392, 0.05], [587.33, 0.025], [784, 0.014]]) {
      const osc = ctx.createOscillator(); osc.type = 'sine'; osc.frequency.value = f;
      const g = ctx.createGain();
      g.gain.setValueAtTime(0, at);
      g.gain.linearRampToValueAtTime(g0, at + 0.015);
      g.gain.exponentialRampToValueAtTime(0.0001, at + 2.6);
      osc.connect(g); g.connect(musicBus);
      const send = ctx.createGain(); send.gain.value = 0.8;
      g.connect(send); send.connect(delaySend);
      osc.start(at); osc.stop(at + 2.8);
    }
  }
  if (barIndex % 8 === 5 && !state.urgent) gullCry(t0 + bar * 0.72); // gulls keep their distance
  // Urgent layer: ticking clock + heartbeat under the same chords.
  if (state.urgent) {
    for (let beat = 0; beat < 4; beat++) {
      const at = t0 + (beat / 4) * bar;
      const osc = ctx.createOscillator(); osc.type = 'square'; osc.frequency.value = 1560;
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.028, at);
      g.gain.exponentialRampToValueAtTime(0.0001, at + 0.045);
      osc.connect(g); g.connect(musicBus);
      osc.start(at); osc.stop(at + 0.06);
      // lub-dub heartbeat on beats 1 and 3
      if (beat % 2 === 0) {
        for (const off of [0, 0.16]) {
          const h = ctx.createOscillator(); h.type = 'sine';
          h.frequency.setValueAtTime(72, at + off);
          h.frequency.exponentialRampToValueAtTime(48, at + off + 0.14);
          const hg = ctx.createGain();
          hg.gain.setValueAtTime(0, at + off);
          hg.gain.linearRampToValueAtTime(off === 0 ? 0.20 : 0.13, at + off + 0.02);
          hg.gain.exponentialRampToValueAtTime(0.0001, at + off + 0.18);
          h.connect(hg); hg.connect(musicBus);
          h.start(at + off); h.stop(at + off + 0.22);
        }
      }
    }
  }
}

function startMusic() {
  if (!ensure()) return;
  if (schedTimer) return;
  state = { ...state, started: true };
  nextBarAt = ctx.currentTime + 0.08;
  const tick = () => {
    const skip = skipMissedBars(nextBarAt, ctx.currentTime, state.urgent);
    if (skip.skipped) { nextBarAt = skip.nextBarAt; state = { ...state, bar: state.bar + skip.skipped }; }
    while (nextBarAt < ctx.currentTime + 0.9) {
      scheduleBar(state.bar, nextBarAt);
      nextBarAt += barSeconds(state.urgent);
      state = { ...state, bar: state.bar + 1 };
    }
  };
  tick();
  schedTimer = setInterval(tick, 240);
}

// --- SFX ----------------------------------------------------------------------
export const sfx = {
  unlock() {
    if (!ensure()) return;
    if (ctx.state === 'suspended') ctx.resume();
    if (state.musicOn) startMusic();
  },
  // One footfall, fired by the gait when a boot actually plants. Left and
  // right boots differ a touch in pitch; intensity follows walk speed.
  step(onPlank, intensity = 1, side = 1) {
    if (!state.sfxOn) return;
    const k = Math.max(0.25, Math.min(1, intensity));
    const pitch = side > 0 ? 1 : 0.92;
    if (onPlank) {
      noiseBurst(0.13, { freq: 320 * pitch, gain: 0.13 * k, q: 2.5 });
      tone(96 * pitch, 0.13, { type: 'triangle', gain: 0.085 * k, slideTo: 82 * pitch });
      tone(210 * pitch, 0.07, { type: 'triangle', gain: 0.03 * k });
    } else {
      noiseBurst(0.07, { freq: 1400 * pitch, gain: 0.042 * k });
      tone(150 * pitch, 0.06, { type: 'triangle', gain: 0.042 * k, slideTo: 124 * pitch });
    }
  },
  wait() { if (state.sfxOn) tone(392, 0.16, { gain: 0.045, echo: 0.4 }); },
  bump() { if (state.sfxOn) tone(110, 0.09, { type: 'square', gain: 0.04, slideTo: 82 }); },
  locked() {
    if (!state.sfxOn) return;
    tone(196, 0.14, { type: 'square', gain: 0.05 });
    tone(147, 0.22, { type: 'square', gain: 0.05, delay: 0.13 });
    noiseBurst(0.08, { freq: 2400, gain: 0.05, q: 3 });
  },
  beamTurn() {
    if (!state.sfxOn) return;
    tone(73.4, 0.5, { gain: 0.03 });
    tone(110, 0.5, { gain: 0.018 });
    noiseBurst(0.35, { freq: 600, gain: 0.02, q: 0.7 });
  },
  plankRise() {
    if (!state.sfxOn) return;
    noiseBurst(0.22, { freq: 480, gain: 0.07, q: 1.4 });
    tone(174, 0.2, { type: 'triangle', gain: 0.05, slideTo: 233 });
  },
  plankSink() {
    if (!state.sfxOn) return;
    noiseBurst(0.26, { freq: 380, gain: 0.06, q: 1.1 });
    tone(220, 0.24, { type: 'triangle', gain: 0.04, slideTo: 146 });
  },
  gate() {
    if (!state.sfxOn) return;
    tone(98, 0.3, { type: 'sawtooth', gain: 0.028, slideTo: 130 });
    noiseBurst(0.18, { freq: 900, gain: 0.035, q: 2 });
  },
  shard() {
    if (!state.sfxOn) return;
    tone(1318.5, 0.35, { gain: 0.14, echo: 0.5 });
    tone(1975.5, 0.45, { gain: 0.10, delay: 0.07, echo: 0.5 });
    tone(2637, 0.5, { gain: 0.06, delay: 0.14 });
  },
  beacon() {
    if (!state.sfxOn) return;
    tone(659.3, 0.7, { type: 'triangle', gain: 0.14, echo: 0.6 });
    tone(1318.5, 0.5, { gain: 0.045 });
  },
  beastMove() {
    if (!state.sfxOn) return;
    tone(65, 0.32, { type: 'sawtooth', gain: 0.022, slideTo: 54 });
    noiseBurst(0.3, { freq: 300, gain: 0.025, q: 0.8 });
  },
  danger() {
    if (!state.sfxOn) return;
    tone(466.16, 0.16, { type: 'triangle', gain: 0.07 });
    tone(440, 0.22, { type: 'triangle', gain: 0.07, delay: 0.14 });
  },
  caught() {
    if (!state.sfxOn) return;
    tone(220, 0.5, { type: 'sawtooth', gain: 0.09, slideTo: 73.4 });
    noiseBurst(0.4, { freq: 500, gain: 0.12, q: 0.8 });
  },
  undo() { if (state.sfxOn) tone(523.3, 0.14, { gain: 0.06, slideTo: 392 }); },
  click() { if (state.sfxOn) tone(880, 0.06, { type: 'triangle', gain: 0.06 }); },
  urgentSting() {
    tone(587.33, 0.3, { type: 'triangle', gain: 0.09, echo: 0.5 });
    tone(466.16, 0.42, { type: 'triangle', gain: 0.09, delay: 0.16, echo: 0.5 });
  },
  win() {
    if (!state.sfxOn) return;
    if (musicBus && ctx) { // duck the pad so the fanfare owns the moment
      musicBus.gain.cancelScheduledValues(ctx.currentTime);
      musicBus.gain.setValueAtTime(musicBus.gain.value, ctx.currentTime);
      musicBus.gain.linearRampToValueAtTime(0.22, ctx.currentTime + 0.12);
      musicBus.gain.linearRampToValueAtTime(state.musicOn ? 0.5 : 0, ctx.currentTime + 2.2);
    }
    [523.3, 659.3, 784, 1046.5, 1318.5, 1568].forEach((f, i) =>
      tone(f, 0.7, { type: 'triangle', gain: 0.13, delay: i * 0.11, echo: 0.55 }));
    tone(261.6, 1.6, { gain: 0.07, delay: 0.1 });
    tone(392, 1.6, { gain: 0.05, delay: 0.1 });
    // Harbour bell + soft wave swell under the fanfare.
    tone(392, 2.2, { gain: 0.06, delay: 0.55, echo: 0.8 });
    noiseBurst(0.9, { freq: 500, gain: 0.05, q: 0.6, delay: 0.2 });
  },
  timeout() {
    if (!state.sfxOn) return;
    // Foghorn sinking into the fog: two low blasts, falling away.
    tone(98, 0.9, { type: 'sawtooth', gain: 0.07, slideTo: 87.3 });
    tone(73.4, 1.5, { type: 'sawtooth', gain: 0.08, delay: 0.55, slideTo: 55 });
    tone(110, 1.5, { gain: 0.05, delay: 0.55, slideTo: 82.4 });
    noiseBurst(1.2, { freq: 350, gain: 0.06, q: 0.6, delay: 0.3 });
  },
  anchor() {
    if (!state.sfxOn) return;
    noiseBurst(0.18, { freq: 240, gain: 0.12, q: 1.2 });
    tone(82.4, 0.42, { type: 'triangle', gain: 0.11, slideTo: 61.7 });
    tone(164.8, 0.3, { type: 'triangle', gain: 0.05, delay: 0.08 });
  },
  lantern() {
    if (!state.sfxOn) return;
    noiseBurst(0.3, { freq: 900, gain: 0.05, q: 0.9 });
    tone(880, 0.35, { type: 'triangle', gain: 0.07, slideTo: 1174.7, echo: 0.45 });
    tone(1760, 0.4, { gain: 0.035, delay: 0.12, echo: 0.5 });
  },
  whistle() {
    if (!state.sfxOn) return;
    tone(1568, 0.34, { type: 'triangle', gain: 0.09, slideTo: 2093, echo: 0.7 });
    tone(2349, 0.42, { gain: 0.045, delay: 0.16, echo: 0.8 });
  },
  relic() {
    if (!state.sfxOn) return;
    [784, 987.8, 1174.7, 1568].forEach((f, i) =>
      tone(f, 0.55, { type: 'triangle', gain: 0.1, delay: i * 0.09, echo: 0.6 }));
  },
  prism() { // glassy reverse sweep: the beam visibly turns back
    if (!state.sfxOn) return;
    tone(1568, 0.4, { type: 'triangle', gain: 0.08, slideTo: 784, echo: 0.6 });
    tone(2349, 0.35, { gain: 0.04, delay: 0.07, slideTo: 1174.7, echo: 0.6 });
    noiseBurst(0.22, { freq: 3200, gain: 0.03, q: 2.5 });
  },
  bell() { // deep stillwater toll + frozen shimmer
    if (!state.sfxOn) return;
    tone(196, 1.4, { type: 'triangle', gain: 0.11, echo: 0.8 });
    tone(392, 1.1, { gain: 0.05, delay: 0.05, echo: 0.8 });
    tone(1568, 0.7, { gain: 0.03, delay: 0.12, echo: 0.7 });
  },
  hook() { // rope whoosh up, metal catch on the beacon
    if (!state.sfxOn) return;
    noiseBurst(0.35, { freq: 1400, gain: 0.07, q: 1.4 });
    tone(659.3, 0.3, { type: 'triangle', gain: 0.08, delay: 0.18, slideTo: 1318.5, echo: 0.5 });
    tone(2093, 0.4, { gain: 0.045, delay: 0.34, echo: 0.65 });
  },
  unlockDoor() {
    if (!state.sfxOn) return;
    tone(783.99, 0.4, { gain: 0.11, echo: 0.5 });
    tone(1174.7, 0.55, { gain: 0.09, delay: 0.1, echo: 0.5 });
  },
};
