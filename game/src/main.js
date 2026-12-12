// Fog Harbor Lighthouse: Tidal Maze — game shell: screens, input, animation,
// HUD, progress. Rules live in logic.js, drawing in render.js, sound in audio.js.
import {
  PARSED_LEVELS, newGame, step, solve, hint, isLit, beastAt, generateEndless,
  starsFor, ACTIONS,
} from './logic.js';
import { createRenderer } from './render.js';
import { sfx, setMuted, isMuted } from './audio.js';

const $ = (id) => document.getElementById(id);
const canvas = $('game');
const renderer = createRenderer(canvas);

// --- Progress (stars per level, settings) -----------------------------------
const SAVE_KEY = 'fogharbor-progress-v1';
let progress = { stars: {}, reduce: false, muted: false };
try {
  const raw = localStorage.getItem(SAVE_KEY);
  if (raw) progress = { ...progress, ...JSON.parse(raw) };
} catch { /* private mode: play without saving */ }
function saveProgress() {
  try { localStorage.setItem(SAVE_KEY, JSON.stringify(progress)); } catch { /* ignore */ }
}
setMuted(!!progress.muted);

// --- Session state ------------------------------------------------------------
let screen = 'menu'; // menu | play | pause | win
let level = PARSED_LEVELS[0];
let levelIndex = 0; // -1 = endless
let endlessSeed = null;
let state = newGame(level);
let optimal = solve(level)?.steps ?? null;
let undoStack = [];
let elapsed = 0, timerRunning = false;
let hintDir = null, hintUntil = 0;
let toastTimer = 0;

// Animation state (visual only; rules already applied to `state`).
const anim = {
  keeperPos: [...level.start], keeperFrom: [...level.start], keeperTo: [...level.start],
  keeperT: 1, keeperDur: 0.24, face: 1,
  beastPos: null, beastFrom: null, beastTo: null, beastT: 1,
  beamFloat: level.beam0, beamFrom: level.beam0, beamTo: level.beam0, beamT: 1,
  raise: new Map(), gateOpen: new Map(),
  particles: [], rings: [], trauma: 0,
};

function resetAnim() {
  anim.keeperPos = [state.x, state.y];
  anim.keeperFrom = [state.x, state.y];
  anim.keeperTo = [state.x, state.y];
  anim.keeperT = 1;
  const beast = beastAt(level, state.steps);
  anim.beastPos = beast ? [...beast] : null;
  anim.beastFrom = anim.beastPos; anim.beastTo = anim.beastPos; anim.beastT = 1;
  anim.beamFloat = state.a; anim.beamFrom = state.a; anim.beamTo = state.a; anim.beamT = 1;
  anim.raise.clear(); anim.gateOpen.clear();
  for (let y = 0; y < level.h; y++) for (let x = 0; x < level.w; x++) {
    const c = level.tiles[y][x];
    if (c === 'p' || c === 'f') anim.raise.set(x + ',' + y, isLit(level, x, y, state.a) ? 1 : 0);
    if (c === 'g' || c === 'G') anim.gateOpen.set(x + ',' + y, (c === 'g') === (state.a % 2 === 0) ? 1 : 0);
  }
  anim.particles = []; anim.rings = []; anim.trauma = 0;
}

function startLevel(idx, seed = null) {
  if (seed !== null) {
    endlessSeed = seed;
    levelIndex = -1;
    level = generateEndless(seed);
    optimal = level.optimal;
  } else {
    endlessSeed = null;
    levelIndex = idx;
    level = PARSED_LEVELS[idx];
    optimal = solve(level)?.steps ?? null;
  }
  state = newGame(level);
  undoStack = [];
  elapsed = 0; timerRunning = false;
  hintDir = null;
  resetAnim();
  screen = 'play';
  $('menuOverlay').classList.add('hidden');
  $('pauseOverlay').classList.add('hidden');
  $('winOverlay').classList.add('hidden');
  $('levelName').textContent = levelIndex >= 0
    ? `${levelIndex + 1}. ${level.name} ${level.cn}`
    : `${level.name} · ${level.cn}`;
  $('tip').innerHTML = `<b>${level.name} ${level.cn}</b> — ${level.tip}`;
  updateHud();
}

function fmtTime(sec) {
  const m = Math.floor(sec / 60), s = Math.floor(sec % 60);
  return `${m}:${String(s).padStart(2, '0')}`;
}

function countBits(n) { let c = 0; while (n) { c += n & 1; n >>= 1; } return c; }

function updateHud() {
  $('steps').textContent = state.steps;
  $('optimal').textContent = optimal ?? '–';
  $('timer').textContent = fmtTime(elapsed);
  $('shards').textContent = `◆ ${countBits(state.shardMask)}/${level.shards.length}`;
  $('beacons').textContent = `✦ ${countBits(state.beaconMask)}/${level.beacons.length}`;
  $('beaconChip').style.display = level.beacons.length ? '' : 'none';
  const names = ['E →', 'SE ↘', 'S ↓', 'SW ↙', 'W ←', 'NW ↖', 'N ↑', 'NE ↗'];
  $('beamLabel').textContent = names[state.a];
  $('btnUndo').disabled = undoStack.length === 0;
}

let toastTimeout = null;
function toast(msg, ms = 2400) {
  const el = $('toast');
  el.textContent = msg;
  el.classList.add('show');
  clearTimeout(toastTimeout);
  toastTimeout = setTimeout(() => el.classList.remove('show'), ms);
}

// --- Particles ----------------------------------------------------------------
function burst(gridX, gridY, z, color, n = 16, speed = 46) {
  const [sx, sy] = renderer.tileScreen(gridX, gridY, z);
  for (let i = 0; i < n; i++) {
    const a = Math.random() * Math.PI * 2;
    const v = speed * (0.35 + Math.random() * 0.85);
    anim.particles.push({
      x: sx, y: sy, vx: Math.cos(a) * v, vy: Math.sin(a) * v * 0.62 - 34,
      r: 2 + Math.random() * 2.6, life: 0.85, maxLife: 0.85, color,
    });
  }
}
function ring(gridX, gridY, z, color) {
  const [sx, sy] = renderer.tileScreen(gridX, gridY, z);
  anim.rings.push({ x: sx, y: sy, life: 0.75, maxLife: 0.75, color });
}

// --- Actions ------------------------------------------------------------------
function doAction(action) {
  if (screen !== 'play' || state.won) return;
  sfx.unlock();
  const prev = state;
  const r = step(state, action);
  if (!r) {
    sfx.bump();
    anim.trauma = Math.min(1, anim.trauma + 0.16);
    const c = level.tiles[prev.y + (ACTIONS[action]?.[1] ?? 0)]?.[prev.x + (ACTIONS[action]?.[0] ?? 0)];
    if (c === 'p' || c === 'f') toast('Sunk in the fog — wait for the beam · 等光来');
    else if (c === 'g' || c === 'G') toast('Tide gate shut — it opens on the other angle · 潮汐门未开');
    return;
  }
  undoStack.push(prev);
  if (undoStack.length > 400) undoStack.shift();
  state = r.state;
  timerRunning = true;
  hintDir = null;
  // Keeper tween from wherever it is rendered now.
  anim.keeperFrom = [...anim.keeperPos];
  anim.keeperTo = [state.x, state.y];
  anim.keeperT = 0;
  anim.keeperDur = r.events.some((e) => e.type === 'caught') ? 0.62 : 0.24;
  const [dx, dy] = ACTIONS[action];
  if (dx - dy !== 0) anim.face = dx - dy > 0 ? 1 : -1;
  // Beam sweeps one index forward, monotonically.
  anim.beamFrom = anim.beamFloat;
  anim.beamTo = Math.floor(anim.beamFloat) + 1;
  if (anim.beamTo - anim.beamFrom < 0.35) anim.beamTo += 0; // keep snappy
  anim.beamT = 0;
  const beast = beastAt(level, state.steps);
  if (beast) {
    anim.beastFrom = anim.beastPos ? [...anim.beastPos] : [...beast];
    anim.beastTo = [...beast];
    anim.beastT = 0;
  }
  const tileHere = level.tiles[state.y][state.x];
  if (action === 'wait') sfx.wait(); else sfx.step(tileHere === 'p' || tileHere === 'f');
  sfx.beamTurn();
  for (const e of r.events) {
    if (e.type === 'shard') {
      sfx.shard();
      burst(e.x, e.y, 30, '#7de8ff', 20, 54);
      ring(e.x, e.y, 12, '#7de8ff');
      const left = level.shards.length - countBits(state.shardMask);
      if (left === 0) { toast('All shards! The lighthouse door is open · 门已开'); sfx.unlockDoor(); }
      else toast(`Lens shard ◆ ${countBits(state.shardMask)}/${level.shards.length}`);
    } else if (e.type === 'beacon') {
      sfx.beacon();
      burst(e.x, e.y, 36, '#ffbe50', 16, 44);
      ring(e.x, e.y, 12, '#ffbe50');
      toast(`Beacon lit ✦ ${countBits(state.beaconMask)}/${level.beacons.length}`);
    } else if (e.type === 'caught') {
      sfx.caught();
      anim.trauma = Math.min(1, anim.trauma + 0.65);
      burst(e.x, e.y, 24, '#ff5d47', 22, 60);
      toast('The fog beast caught you! Back to the start · 被雾兽抓住了');
    } else if (e.type === 'win') {
      onWin();
    }
  }
  updateHud();
}

function doUndo() {
  if (screen !== 'play' || undoStack.length === 0) return;
  state = undoStack.pop();
  sfx.undo();
  hintDir = null;
  anim.keeperFrom = [...anim.keeperPos];
  anim.keeperTo = [state.x, state.y];
  anim.keeperT = 0; anim.keeperDur = 0.2;
  anim.beamFrom = anim.beamFloat;
  // Tween beam back to the restored angle (nearest equivalent).
  let target = state.a;
  while (target > anim.beamFloat + 4) target -= 8;
  while (target < anim.beamFloat - 4) target += 8;
  anim.beamTo = target; anim.beamT = 0;
  const beast = beastAt(level, state.steps);
  if (beast) { anim.beastFrom = anim.beastPos ? [...anim.beastPos] : [...beast]; anim.beastTo = [...beast]; anim.beastT = 0; }
  updateHud();
}

function doHint() {
  if (screen !== 'play' || state.won) return;
  sfx.click();
  const h = hint(state);
  if (!h) { toast('No route from here — undo or restart · 无路可走'); return; }
  hintDir = ACTIONS[h];
  hintUntil = performance.now() + 2600;
  const label = { N: 'Step north ↑', S: 'Step south ↓', E: 'Step east →', W: 'Step west ←', wait: 'Wait — let the beam turn ⏳' }[h];
  toast(`Hint: ${label}`);
}

function onWin() {
  timerRunning = false;
  $('toast').classList.remove('show');
  sfx.win();
  burst(level.exit[0], level.exit[1], 34, '#ffd98a', 42, 80);
  burst(level.exit[0], level.exit[1], 34, '#7de8ff', 26, 62);
  ring(level.exit[0], level.exit[1], 12, '#ffd98a');
  const stars = starsFor(state, optimal);
  if (levelIndex >= 0) {
    const prevBest = progress.stars[levelIndex] || 0;
    if (stars > prevBest) progress.stars[levelIndex] = stars;
    saveProgress();
  }
  setTimeout(() => {
    if (!state.won) return;
    screen = 'win';
    $('winTitle').textContent = levelIndex >= 0
      ? `${level.name} lit! · ${level.cn}点亮`
      : `Endless #${endlessSeed} lit! · 无尽港湾点亮`;
    $('winStars').innerHTML = [1, 2, 3].map((i) =>
      `<span class="${i <= stars ? '' : 'off'}">★</span>`).join('');
    $('winSteps').textContent = state.steps;
    $('winBest').textContent = optimal ?? '–';
    $('winTime').textContent = fmtTime(elapsed);
    $('winBeacons').textContent = `${countBits(state.beaconMask)}/${level.beacons.length}`;
    $('btnNext').textContent = levelIndex === PARSED_LEVELS.length - 1
      ? '⚓ Endless harbour →'
      : levelIndex === -1 ? `Next seed #${endlessSeed + 1} →` : 'Next harbour →';
    $('winOverlay').classList.remove('hidden');
    buildMenu();
  }, 950);
}

// --- Menu ---------------------------------------------------------------------
function buildMenu() {
  const grid = $('levelGrid');
  grid.innerHTML = '';
  let total = 0;
  PARSED_LEVELS.forEach((lv, i) => {
    const st = progress.stars[i] || 0;
    total += st;
    const btn = document.createElement('button');
    btn.className = 'btn levelBtn';
    btn.innerHTML = `<span class="stars">${'★'.repeat(st)}<span class="off">${'★'.repeat(3 - st)}</span></span>
      <span class="num">LEVEL ${i + 1}</span>
      <span class="nm">${lv.name}</span>
      <span class="cn">${lv.cn}</span>`;
    btn.addEventListener('click', () => { sfx.unlock(); sfx.click(); startLevel(i); });
    grid.appendChild(btn);
  });
  $('totalStars').textContent = `· ★ ${total}/${PARSED_LEVELS.length * 3}`;
  const nextIdx = PARSED_LEVELS.findIndex((_, i) => !(progress.stars[i] > 0));
  $('btnContinue').textContent = nextIdx === -1
    ? '▶ Play again — Level 1'
    : `▶ Play — Level ${nextIdx + 1}: ${PARSED_LEVELS[nextIdx].name}`;
  $('btnContinue').onclick = () => { sfx.unlock(); sfx.click(); startLevel(nextIdx === -1 ? 0 : nextIdx); };
}

function showMenu() {
  screen = 'menu';
  buildMenu();
  $('menuOverlay').classList.remove('hidden');
  $('pauseOverlay').classList.add('hidden');
  $('winOverlay').classList.add('hidden');
}

// --- Beam dial (HUD) ----------------------------------------------------------
function drawDial() {
  const c = $('beamDial');
  const g = c.getContext('2d');
  const cx = 40, cy = 40, R = 34;
  g.clearRect(0, 0, 80, 80);
  g.fillStyle = 'rgba(10,34,50,0.9)';
  g.beginPath(); g.arc(cx, cy, R + 4, 0, Math.PI * 2); g.fill();
  g.strokeStyle = 'rgba(150,200,228,0.5)';
  g.lineWidth = 1.5;
  g.beginPath(); g.arc(cx, cy, R + 4, 0, Math.PI * 2); g.stroke();
  // Iso-projected direction for a grid angle.
  const dir = (aFloat) => {
    const t = aFloat * Math.PI / 4;
    let vx = Math.cos(t) - Math.sin(t);
    let vy = (Math.cos(t) + Math.sin(t)) / 2;
    const m = Math.hypot(vx, vy) || 1;
    return [vx / m, vy / m];
  };
  for (let i = 0; i < 8; i++) {
    const [vx, vy] = dir(i);
    g.strokeStyle = i === state.a ? '#ffd98a' : 'rgba(170,205,230,0.55)';
    g.lineWidth = i === state.a ? 3 : 1.6;
    g.beginPath();
    g.moveTo(cx + vx * (R - 6), cy + vy * (R - 6));
    g.lineTo(cx + vx * R, cy + vy * R);
    g.stroke();
  }
  // Beam wedge at the animated angle.
  const [vx, vy] = dir(anim.beamFloat);
  const ang = Math.atan2(vy, vx);
  g.fillStyle = 'rgba(255,217,138,0.35)';
  g.beginPath();
  g.moveTo(cx, cy);
  g.arc(cx, cy, R - 4, ang - 0.42, ang + 0.42);
  g.closePath(); g.fill();
  g.fillStyle = '#ffd98a';
  g.beginPath(); g.arc(cx, cy, 4, 0, Math.PI * 2); g.fill();
  // Gate parity lamps: teal even / amber odd.
  g.fillStyle = state.a % 2 === 0 ? '#2dd4bf' : 'rgba(45,212,191,0.25)';
  g.beginPath(); g.arc(cx - 12, cy + R - 2, 4.4, 0, Math.PI * 2); g.fill();
  g.fillStyle = state.a % 2 === 1 ? '#f5a623' : 'rgba(245,166,35,0.25)';
  g.beginPath(); g.arc(cx + 12, cy + R - 2, 4.4, 0, Math.PI * 2); g.fill();
}

// --- Animation loop -----------------------------------------------------------
const easeOut = (t) => 1 - Math.pow(1 - t, 3);
const easeInOut = (t) => t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
let lastNow = performance.now();
let simTime = 0;

function update(dt) {
  simTime += dt;
  if (screen === 'play' && timerRunning && !state.won) {
    elapsed += dt;
    $('timer').textContent = fmtTime(elapsed);
  }
  const stepTween = (t, dur) => Math.min(1, t + dt / dur);
  anim.keeperT = stepTween(anim.keeperT, anim.keeperDur);
  const ke = easeOut(anim.keeperT);
  anim.keeperPos = [
    anim.keeperFrom[0] + (anim.keeperTo[0] - anim.keeperFrom[0]) * ke,
    anim.keeperFrom[1] + (anim.keeperTo[1] - anim.keeperFrom[1]) * ke,
  ];
  if (anim.beastTo) {
    anim.beastT = stepTween(anim.beastT, 0.3);
    const be = easeInOut(anim.beastT);
    anim.beastPos = [
      anim.beastFrom[0] + (anim.beastTo[0] - anim.beastFrom[0]) * be,
      anim.beastFrom[1] + (anim.beastTo[1] - anim.beastFrom[1]) * be,
    ];
  }
  anim.beamT = stepTween(anim.beamT, 0.5);
  anim.beamFloat = anim.beamFrom + (anim.beamTo - anim.beamFrom) * easeInOut(anim.beamT);
  // Planks rise/sink, gates slide.
  const rate = progress.reduce ? 14 : 3.4;
  for (const [key, v] of anim.raise) {
    const [x, y] = key.split(',').map(Number);
    const target = isLit(level, x, y, state.a) ? 1 : 0;
    anim.raise.set(key, v + Math.sign(target - v) * Math.min(Math.abs(target - v), dt * rate));
  }
  for (const [key, v] of anim.gateOpen) {
    const [x, y] = key.split(',').map(Number);
    const target = (level.tiles[y][x] === 'g') === (state.a % 2 === 0) ? 1 : 0;
    anim.gateOpen.set(key, v + Math.sign(target - v) * Math.min(Math.abs(target - v), dt * rate * 1.4));
  }
  for (const p of anim.particles) {
    p.life -= dt;
    p.x += p.vx * dt; p.y += p.vy * dt;
    p.vy += 130 * dt; p.vx *= (1 - dt * 1.6);
  }
  anim.particles = anim.particles.filter((p) => p.life > 0);
  for (const r of anim.rings) r.life -= dt;
  anim.rings = anim.rings.filter((r) => r.life > 0);
  anim.trauma = Math.max(0, anim.trauma - dt * 2.4);
  if (hintDir && performance.now() > hintUntil) hintDir = null;
}

function draw() {
  const shakeAmp = progress.reduce ? 0 : anim.trauma * anim.trauma * 9;
  const shake = shakeAmp > 0.05
    ? [Math.sin(simTime * 61) * shakeAmp, Math.cos(simTime * 53) * shakeAmp * 0.7]
    : [0, 0];
  renderer.draw({
    level, state, time: simTime,
    beamFloat: anim.beamFloat,
    keeperPos: anim.keeperPos, keeperFace: anim.face,
    moving: anim.keeperT < 1,
    beastPos: anim.beastPos,
    raise: anim.raise, gateOpen: anim.gateOpen,
    particles: anim.particles, rings: anim.rings,
    hintDir, reduce: !!progress.reduce, shake,
  });
  drawDial();
}

function frame(now) {
  const dt = Math.min(0.05, (now - lastNow) / 1000);
  lastNow = now;
  update(dt);
  draw();
  requestAnimationFrame(frame);
}

// --- Input --------------------------------------------------------------------
const KEYMAP = {
  ArrowUp: 'N', KeyW: 'N', ArrowDown: 'S', KeyS: 'S',
  ArrowRight: 'E', KeyD: 'E', ArrowLeft: 'W', KeyA: 'W',
  Space: 'wait',
};
window.addEventListener('keydown', (e) => {
  if (e.target.tagName === 'INPUT') return;
  if (KEYMAP[e.code]) {
    e.preventDefault();
    if (!e.repeat || KEYMAP[e.code] !== 'wait') doAction(KEYMAP[e.code]);
  } else if (e.code === 'KeyZ' || e.code === 'Backspace') { e.preventDefault(); doUndo(); }
  else if (e.code === 'KeyR') { if (screen === 'play') startLevel(levelIndex, endlessSeed); }
  else if (e.code === 'KeyH') doHint();
  else if (e.code === 'KeyP' || e.code === 'Escape') togglePause();
  else if (e.code === 'KeyF') {
    if (document.fullscreenElement) document.exitFullscreen();
    else document.documentElement.requestFullscreen?.();
  }
});

function togglePause() {
  if (screen === 'play') {
    screen = 'pause';
    $('pauseOverlay').classList.remove('hidden');
  } else if (screen === 'pause') {
    screen = 'play';
    $('pauseOverlay').classList.add('hidden');
  }
}

let pointerStart = null;
canvas.addEventListener('pointerdown', (e) => {
  pointerStart = [e.clientX, e.clientY, performance.now()];
});
canvas.addEventListener('pointerup', (e) => {
  if (!pointerStart || screen !== 'play') return;
  const dx = e.clientX - pointerStart[0];
  const dy = e.clientY - pointerStart[1];
  pointerStart = null;
  if (Math.hypot(dx, dy) > 26) {
    // Swipe: pick the grid direction whose iso screen vector matches best.
    const dirs = { E: [1, 0.5], S: [-1, 0.5], W: [-1, -0.5], N: [1, -0.5] };
    let best = null, bestDot = -Infinity;
    for (const [name, [vx, vy]] of Object.entries(dirs)) {
      const dot = (dx * vx + dy * vy) / Math.hypot(vx, vy);
      if (dot > bestDot) { bestDot = dot; best = name; }
    }
    doAction(best);
    return;
  }
  const tile = renderer.tileAt(e.clientX, e.clientY);
  if (!tile) return;
  const [tx, ty] = tile;
  const ddx = tx - state.x, ddy = ty - state.y;
  if (ddx === 0 && ddy === 0) doAction('wait');
  else if (Math.abs(ddx) + Math.abs(ddy) === 1) {
    doAction(ddx === 1 ? 'E' : ddx === -1 ? 'W' : ddy === 1 ? 'S' : 'N');
  } else {
    // Clicking a farther tile: step toward it if that step is legal.
    const horiz = ddx > 0 ? 'E' : 'W';
    const vert = ddy > 0 ? 'S' : 'N';
    const order = Math.abs(ddx) >= Math.abs(ddy) ? [horiz, vert] : [vert, horiz];
    for (const action of order) {
      const [ax, ay] = ACTIONS[action];
      if (step(state, action)) { doAction(action); return; }
      void ax; void ay;
    }
    toast('No footing that way — the beam decides · 光束决定道路');
  }
});

// --- Buttons ------------------------------------------------------------------
$('btnHint').addEventListener('click', doHint);
$('btnUndo').addEventListener('click', doUndo);
$('btnWait').addEventListener('click', () => doAction('wait'));
$('btnRestart').addEventListener('click', () => { sfx.click(); startLevel(levelIndex, endlessSeed); });
$('btnPause').addEventListener('click', togglePause);
$('btnMenu').addEventListener('click', () => { sfx.click(); showMenu(); });
$('btnResume').addEventListener('click', togglePause);
$('btnPauseRestart').addEventListener('click', () => startLevel(levelIndex, endlessSeed));
$('btnPauseMenu').addEventListener('click', showMenu);
$('btnWinMenu').addEventListener('click', showMenu);
$('btnReplay').addEventListener('click', () => startLevel(levelIndex, endlessSeed));
$('btnNext').addEventListener('click', () => {
  sfx.click();
  if (levelIndex === -1) startLevel(-1, endlessSeed + 1);
  else if (levelIndex >= PARSED_LEVELS.length - 1) startLevel(-1, 2026);
  else startLevel(levelIndex + 1);
});
$('btnEndless').addEventListener('click', () => {
  const seed = Math.max(1, Math.floor(Number($('seedInput').value) || 1));
  sfx.unlock(); sfx.click();
  startLevel(-1, seed);
});
$('btnRandomSeed').addEventListener('click', () => {
  const seed = 1 + Math.floor(Math.random() * 999999);
  $('seedInput').value = seed;
  sfx.unlock(); sfx.click();
  startLevel(-1, seed);
});
function syncToggles() {
  $('btnSound').textContent = isMuted() ? '🔇' : '🔊';
  $('btnMotion').textContent = progress.reduce ? '🍃' : '🌊';
  $('btnMotion').title = progress.reduce ? 'Motion reduced — click for full motion' : 'Reduce motion';
}
$('btnSound').addEventListener('click', () => {
  setMuted(!isMuted());
  progress.muted = isMuted();
  saveProgress(); syncToggles();
  if (!isMuted()) { sfx.unlock(); sfx.click(); }
});
$('btnMotion').addEventListener('click', () => {
  progress.reduce = !progress.reduce;
  saveProgress(); syncToggles();
  toast(progress.reduce ? 'Reduced motion on · 减少动效' : 'Full motion on · 完整动效');
});
window.addEventListener('resize', () => renderer.resize());

// --- Screenshot / deep-link modes ---------------------------------------------
// ?shot=cover|levels|dual|endless&seed=N stages a mid-game harbour so the
// entry screenshots are real renders of real play states.
function stageShot(kind, seed) {
  const playPrefix = (fraction) => {
    const sol = solve(level);
    if (!sol) return;
    // Score every mid-route prefix and stage the most readable frame:
    // beam sweeping across the board (E/SE/S from the NW lighthouse),
    // keeper away from the edges, a shard already in hand.
    let sim = newGame(level);
    const states = [sim];
    for (const action of sol.actions) {
      const r = step(sim, action);
      if (!r) break;
      sim = r.state;
      states.push(sim);
    }
    const lo = Math.max(3, Math.floor(sol.steps * (fraction - 0.18)));
    const hi = Math.min(sol.steps - 3, Math.ceil(sol.steps * (fraction + 0.28)));
    let bestN = lo, bestScore = -Infinity;
    for (let n = lo; n <= hi; n++) {
      const s = states[n];
      if (!s || s.won) continue;
      let score = 0;
      if (s.a === 0 || s.a === 1) score += 5; // beam across the planks
      else if (s.a === 2 || s.a === 7) score += 2;
      const edgeDist = Math.min(s.x, s.y, level.w - 1 - s.x, level.h - 1 - s.y);
      score += Math.min(3, edgeDist);
      score += countBits(s.shardMask) * 1.5;
      score -= Math.abs(n - sol.steps * fraction) * 0.12;
      if (score > bestScore) { bestScore = score; bestN = n; }
    }
    for (let i = 0; i < bestN; i++) {
      const r = step(state, sol.actions[i]);
      if (!r) break;
      undoStack.push(state);
      state = r.state;
    }
    elapsed = 47 + bestN * 3;
    timerRunning = true;
    resetAnim();
    // Reveal a generous map for the shot: explored around the route.
    for (let y = 0; y < level.h; y++) for (let x = 0; x < level.w; x++) {
      if (Math.abs(x - state.x) + Math.abs(y - state.y) <= 8) state.explored.add(x + ',' + y);
    }
    updateHud();
  };
  if (kind === 'cover') {
    startLevel(7); // Beast and Bridge: planks, beast, shards, big harbour
    playPrefix(0.42);
  } else if (kind === 'dual') {
    startLevel(8); // Twin Lights
    playPrefix(0.45);
  } else if (kind === 'endless') {
    startLevel(-1, seed || 7);
    playPrefix(0.4);
  } else if (kind === 'levels') {
    startLevel(8);
    playPrefix(0.3);
    // A believable progress board for the menu shot.
    progress.stars = { 0: 3, 1: 3, 2: 2, 3: 3, 4: 2, 5: 3, 6: 2, 7: 1 };
    showMenu();
  }
}

// --- Boot ---------------------------------------------------------------------
renderer.resize();
syncToggles();
const params = new URLSearchParams(location.search);
const shot = params.get('shot');
if (shot) {
  stageShot(shot, Number(params.get('seed')) || null);
} else if (params.get('level')) {
  startLevel(Math.min(PARSED_LEVELS.length - 1, Math.max(0, Number(params.get('level')) - 1)));
} else if (params.get('seed')) {
  startLevel(-1, Number(params.get('seed')));
} else {
  startLevel(0);
  showMenu();
}
requestAnimationFrame(frame);

// Hooks for automated play-testing (develop-web-game skill pattern).
window.render_game_to_text = () => JSON.stringify({
  screen,
  level: level.name, levelIndex, endlessSeed,
  keeper: [state.x, state.y], beam: state.a,
  steps: state.steps, optimal, hits: state.hits,
  shards: [countBits(state.shardMask), level.shards.length],
  beacons: [countBits(state.beaconMask), level.beacons.length],
  beast: beastAt(level, state.steps),
  won: state.won, time: Math.round(elapsed),
  note: 'grid x east, y south; beam index 0=E clockwise, +1 per action',
});
window.advanceTime = (ms) => {
  const steps = Math.max(1, Math.round(ms / (1000 / 60)));
  for (let i = 0; i < steps; i++) update(1 / 60);
  draw();
};
