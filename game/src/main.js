// Fog Harbor Lighthouse: Tidal Maze — game shell: screens, input, animation,
// HUD, progress. Rules live in logic.js, drawing in render.js, sound in audio.js.
import {
  PARSED_LEVELS, newGame, step, solve, hint, isLit, beastAt, generateEndless,
  starsFor, starBreakdown, ACTIONS, parTimeFor, timeState, shardsDone, planRoute, chalkRoute, decisionStats,
  ACTS, FLOORS, TOOLS, RELICS, unlockedRelics, relicMods, scoreFor, beastAtState,
  moverCells, keysHeld, motesDone,
} from './logic.js';
import { createRenderer } from './render.js';
import { sfx, setMusicOn, setSfxOn, isMusicOn, isSfxOn, setUrgent } from './audio.js';
import {
  createMotion, retargetMotion, snapMotion, advanceMotion, motionSpeed,
  createSpring, impulseSpring, advanceSpring, clamp,
} from './anim.js';

const $ = (id) => document.getElementById(id);
const canvas = $('game');
const renderer = createRenderer(canvas);

// --- Progress (stars per level, settings) -----------------------------------
const SAVE_KEY = 'fogharbor-progress-v1';
let progress = { stars: {}, reduce: false, muted: false, musicMuted: false };
try {
  const raw = localStorage.getItem(SAVE_KEY);
  if (raw) progress = { ...progress, ...JSON.parse(raw) };
} catch { /* private mode: play without saving */ }
function saveProgress() {
  try { localStorage.setItem(SAVE_KEY, JSON.stringify(progress)); } catch { /* ignore */ }
}
setSfxOn(!progress.muted);
setMusicOn(!progress.musicMuted);

// --- Session state ------------------------------------------------------------
let screen = 'menu'; // menu | play | pause | win | timeout
let level = PARSED_LEVELS[0];
let levelIndex = 0; // -1 = endless
let endlessSeed = null;
let state = newGame(level);
let optimal = solve(level)?.steps ?? null;
let undoStack = [];
let elapsed = 0, timerRunning = false;
let parTime = parTimeFor(optimal);
let urgent = false, dangerCooldownUntil = 0;
let hintDir = null, hintUntil = 0;
let chalkCharges = 3, chalkMax = 3, chalkPoints = null, chalkUntil = 0;
let previewOn = true, intentOn = true;
let shotMode = false, splitView = null; // screenshot staging: board + Route Math only
let statsCache = { key: '', stats: null };
let selectedFloor = 0;
let toastTimer = 0;

// Animation state (visual only; rules already applied to `state`). The
// keeper and beast move on velocity-preserving springs (anim.js), so
// chained steps flow into one continuous walk instead of restarting a
// tween per tile.
const anim = {
  keeperPos: [...level.start],
  keeperMotion: createMotion(level.start[0], level.start[1]),
  gaitAmp: 0, lastFootfallAt: -1,
  beastPos: null,
  beastMotion: null,
  beamFloat: level.beam0, beamFrom: level.beam0, beamTo: level.beam0, beamT: 1,
  raise: new Map(), gateOpen: new Map(), plankDip: new Map(),
  particles: [], rings: [], trauma: 0, frozen: false, focus: null,
  moverMotions: [], moverPos: [],
};

function resetAnim() {
  snapMotion(anim.keeperMotion, state.x, state.y, { face: 1 });
  anim.keeperPos = [state.x, state.y];
  anim.gaitAmp = 0;
  const beast = beastAtState(state);
  anim.beastMotion = beast
    ? createMotion(beast[0], beast[1], { omega: 9.5, zeta: 1.05 })
    : null;
  anim.beastPos = beast ? [...beast] : null;
  anim.plankDip.clear();
  anim.beamFloat = state.a; anim.beamFrom = state.a; anim.beamTo = state.a; anim.beamT = 1;
  anim.raise.clear(); anim.gateOpen.clear();
  for (let y = 0; y < level.h; y++) for (let x = 0; x < level.w; x++) {
    const c = level.tiles[y][x];
    if (c === 'p' || c === 'f') anim.raise.set(x + ',' + y, isLit(level, x, y, state.a) ? 1 : 0);
    if (c === 'g' || c === 'G') anim.gateOpen.set(x + ',' + y, (c === 'g') === (state.a % 2 === 0) ? 1 : 0);
  }
  anim.particles = []; anim.rings = []; anim.trauma = 0; anim.focus = null;
  anim.moverPos = moverCells(level, state.moverPhase || 0).map((c) => [...c]);
  anim.moverMotions = anim.moverPos.map(([mx, my]) =>
    createMotion(mx, my, { omega: 8.5, zeta: 1.12 }));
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
  const mods = relicMods(progress);
  state = newGame(level, mods);
  undoStack = [];
  elapsed = 0; timerRunning = false;
  parTime = Math.round(parTimeFor(optimal, level) * mods.parMult);
  urgent = false; setUrgent(false);
  document.body.classList.remove('urgent', 'urgent-reduce');
  $('timerChip').classList.remove('urgent');
  hintDir = null; chalkMax = 3 + mods.chalk; chalkCharges = chalkMax; chalkPoints = null; statsCache.key = ''; splitView = null;
  resetAnim();
  anim.frozen = false;
  screen = 'play';
  document.body.classList.remove('settled');
  $('menuOverlay').classList.add('hidden');
  $('pauseOverlay').classList.add('hidden');
  $('winOverlay').classList.add('hidden');
  $('timeoutOverlay').classList.add('hidden');
  if (levelIndex >= 0) selectedFloor = level.floor;
  $('levelName').textContent = levelIndex >= 0
    ? `Floor ${level.floor + 1}/31 · Chamber ${level.chamber}/4 · Level ${levelIndex + 1} ${level.name}`
    : level.name;
  $('tip').innerHTML = `<b>${levelIndex >= 0
    ? `Floor ${level.floor + 1} ${level.floorName} · ${level.actName} · `
    : ''}${level.name}${level.trial ? ' · TIDE TRIAL' : ''}</b> — ${level.tip}`;
  renderRelicPanel();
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
  $('timer').textContent = fmtTime(Math.ceil(timeState(elapsed, parTime).remaining));
  $('shards').textContent = `◆ ${countBits(state.shardMask)}/${level.shards.length}`
    + (level.keys?.length ? ` · ⚿ ${keysHeld(state)}` : '')
    + (level.motes?.length ? ` · ✧ ${countBits(state.moteMask)}/${level.motes.length}` : '');
  $('beacons').textContent = `✦ ${countBits(state.beaconMask)}/${level.beacons.length}`;
  $('beaconChip').style.display = level.beacons.length ? '' : 'none';
  const names = ['E →', 'SE ↘', 'S ↓', 'SW ↙', 'W ←', 'NW ↖', 'N ↑', 'NE ↗'];
  $('beamLabel').textContent = names[state.a];
  $('btnUndo').disabled = undoStack.length === 0;
  const sKey = [state.x, state.y, state.a, state.steps, state.shardMask, state.keyMask, state.openedMask, state.moteMask, state.crackedMask, state.moverPhase, state.freezeTurns].join('|');
  if (statsCache.key !== sKey) statsCache = { key: sKey, stats: decisionStats(state, optimal) };
  const ds = statsCache.stats;
  $('dRemaining').innerHTML = ds.remaining === null ? '—' : `${ds.remaining}<small> steps</small>`;
  $('dWait').innerHTML = ds.waitCost === null ? '—' : `+${Math.max(0, ds.waitCost)}<small> steps</small>`;
  $('dWait').className = 'v'; // FREE prints white: EXIT green is the only saturated focal
  $('dBeast').textContent = ds.beastDist === null ? 'NONE HERE'
    : ds.beastMovesHere ? 'HERE NEXT!' : `${ds.beastDist} tiles`;
  $('dBeast').className = 'v danger' + (ds.beastDist === null ? ' none' : '');
  const gateWord = ds.gatesPresent
    ? `NEXT STEP: ${ds.gatesNext.toUpperCase()} GATE OPENS`
    : `NEXT STEP: BEAM TURNS ${names[ds.beamNext].split(' ')[0]}`;
  const mechWord = ds.doorsTotal && ds.doorsOpen < ds.doorsTotal
    ? (ds.keysHeld > 0 ? 'KEY READY · DOOR AHEAD' : 'FIND THE BRASS KEY')
    : ds.motesTotal && ds.motes < ds.motesTotal ? `MOTES ${ds.motes}/${ds.motesTotal} · COLLECTOR BONUS`
    : ds.trial ? 'TIDE TRIAL · CLOCK IS TIGHT' : null;
  const beastWord = mechWord && ds.beastAfterWaitDist === null ? mechWord
    : ds.beastAfterWaitDist === null ? 'NO BEAST HERE'
    : ds.beastMovesHere ? 'WAIT = CAUGHT'
    : `IF YOU WAIT: BEAST ${ds.beastAfterWaitDist} TILES AWAY`;
  // Two big lines only — the forecast is a decision, not a footnote.
  $('dForecast').innerHTML = `<div>${gateWord}</div><div class="fc2">${beastWord}</div>`;
  $('dScore').textContent = scoreFor(state, optimal, elapsed).toLocaleString('en-US');
  $('dDead').textContent = `${ds.deadEnd.pct}%`;
  $('dDead').title = `Wrong turn costs up to +${ds.deadEnd.wrongCost} steps`;
  $('chalkCharges').textContent = '●'.repeat(chalkCharges) + '○'.repeat(Math.max(0, chalkMax - chalkCharges));
  for (const [id, key] of [['anchorCharges','anchor'],['lanternCharges','lantern'],['whistleCharges','whistle'],
    ['prismCharges','prism'],['bellCharges','bell'],['hookCharges','hook']]) {
    const n = state.charges?.[key] ?? 0;
    $(id).textContent = '●'.repeat(n) + '○'.repeat(Math.max(0, 2 - n));
  }
  $('toolAnchor').disabled = !(state.charges?.anchor > 0);
  $('toolLantern').disabled = !(state.charges?.lantern > 0);
  $('toolWhistle').disabled = !(state.charges?.whistle > 0);
  $('toolPrism').disabled = !(state.charges?.prism > 0);
  $('toolBell').disabled = !(state.charges?.bell > 0);
  $('toolHook').disabled = !(state.charges?.hook > 0);
  $('toolAnchor').classList.toggle('on', !!state.anchored);
  $('toolLantern').classList.toggle('on', state.lanternTurns > 0);
  $('toolBell').classList.toggle('on', state.freezeTurns > 0);
  $('toolChalk').disabled = chalkCharges <= 0;
  $('toolChalk').classList.toggle('on', !!chalkPoints);
  $('toolPreview').classList.toggle('on', previewOn);
  $('toolIntent').classList.toggle('on', intentOn);
  updateCoach();
}

// First-level coach strip: the whole goal in three pills, highlighted as
// the keeper learns each beat. Gone once the first harbour is understood.
function updateCoach() {
  const coach = $('coach');
  const show = screen === 'play' && levelIndex === 0 && state.steps < 14 && !state.won;
  coach.classList.toggle('hidden', !show);
  if (!show) return;
  const moved = state.steps > 0;
  const done = shardsDone(state);
  $('coach1').className = moved ? 'done' : 'on';
  $('coach2').className = !moved ? '' : done ? 'done' : 'on';
  $('coach3').className = done ? 'on' : '';
  $('coach3').textContent = done
    ? '③ Door open — reach the EXIT!'
    : '③ Collect ◆ shards, reach the EXIT';
}

let toastTimeout = null;
function toast(msg, ms = 2400) {
  const el = $('toast');
  el.textContent = msg;
  el.classList.add('show');
  clearTimeout(toastTimeout);
  toastTimeout = setTimeout(() => el.classList.remove('show'), ms);
}

let bannerTimeout = null;
function banner(big, small = '', ms = 2600) {
  if (shotMode) return; // screenshots carry no banner, ever
  const el = $('banner');
  el.innerHTML = `${small ? `<small>${small}</small>` : ''}${big}`;
  el.classList.add('show');
  clearTimeout(bannerTimeout);
  bannerTimeout = setTimeout(() => el.classList.remove('show'), ms);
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

// A boot plants: sound, a puff of harbour dust (or spray off a plank),
// and the plank itself dips and springs back under the weight.
function footfall(event, { quiet = false } = {}) {
  const tx = Math.round(event.x), ty = Math.round(event.y);
  const tile = level.tiles[ty]?.[tx];
  const onPlank = tile === 'p' || tile === 'f';
  const now = performance.now() / 1000;
  if (!quiet || now - anim.lastFootfallAt > 0.1) {
    sfx.step(onPlank, event.intensity ?? 0.7, event.side ?? 1);
    anim.lastFootfallAt = now;
  }
  if (progress.reduce) return;
  if (onPlank) {
    const key = tx + ',' + ty;
    if (!anim.plankDip.has(key)) anim.plankDip.set(key, createSpring(0));
    impulseSpring(anim.plankDip.get(key), 2.6 * (event.intensity ?? 0.7));
    burst(event.x, event.y, 8, 'rgba(190,225,245,0.85)', 5, 26);
  } else {
    burst(event.x, event.y, 10, 'rgba(205,215,220,0.55)', 4, 18);
  }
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
    const tx = prev.x + (ACTIONS[action]?.[0] ?? 0);
    const ty = prev.y + (ACTIONS[action]?.[1] ?? 0);
    const c = level.tiles[ty]?.[tx];
    if (tx === level.exit[0] && ty === level.exit[1] && !shardsDone(prev)) {
      sfx.locked();
      toast('Locked — collect every lens shard first');
    } else if (c === 'p' || c === 'f') toast('Sunk in the fog — wait for the beam');
    else if (c === 'g' || c === 'G') { sfx.gate(); toast('Tide gate shut — it opens on the other angle'); }
    return;
  }
  undoStack.push(prev);
  if (undoStack.length > 400) undoStack.shift();
  state = r.state;
  timerRunning = true;
  hintDir = null; chalkPoints = null;
  // Retarget the walk spring from wherever the keeper is rendered now;
  // velocity carries over, so chained steps never stall or jerk. Being
  // caught sends him hurrying home on a softer spring.
  const caught = r.events.some((e) => e.type === 'caught');
  const portal = r.events.find((e) => e.type === 'portal');
  const [dx, dy] = ACTIONS[action];
  if (portal && !caught) {
    // Moon gate: vanish here, arrive there — no walk across the harbour.
    burst(portal.from[0], portal.from[1], 26, '#cdd9f0', 22, 52);
    ring(portal.from[0], portal.from[1], 14, '#cdd9f0');
    snapMotion(anim.keeperMotion, state.x, state.y, { face: dx - dy !== 0 ? dx - dy : 1 });
    burst(state.x, state.y, 26, '#cdd9f0', 22, 52);
    ring(state.x, state.y, 14, '#cdd9f0');
  } else {
    retargetMotion(anim.keeperMotion, state.x, state.y, {
      face: dx - dy !== 0 ? dx - dy : null,
      omega: caught ? 7.5 : 14,
    });
  }
  // Drift stones grind along their tracks on heavy springs.
  moverCells(level, state.moverPhase || 0).forEach(([mx, my], i) => {
    if (anim.moverMotions[i]) retargetMotion(anim.moverMotions[i], mx, my);
  });
  // Beam sweeps one index forward (Prism sweeps it back).
  anim.beamFrom = anim.beamFloat;
  anim.beamTo = state.a === prev.a ? anim.beamFloat
    : action === 'prism' ? Math.ceil(anim.beamFloat) - 1
    : Math.floor(anim.beamFloat) + 1;
  anim.beamT = 0;
  const beast = beastAtState(state);
  if (beast) {
    if (!anim.beastMotion) anim.beastMotion = createMotion(beast[0], beast[1], { omega: 9.5, zeta: 1.05 });
    retargetMotion(anim.beastMotion, beast[0], beast[1]);
  }
  // Footstep sounds come from the gait itself when a boot plants
  // (see footfall), not from the key press.
  if (action === 'wait') sfx.wait();
  sfx.beamTurn();
  // Planks rising/sinking and gates flipping as the beam sweeps.
  let rose = 0, sank = 0, gatesFlipped = 0;
  for (let y = 0; y < level.h; y++) for (let x = 0; x < level.w; x++) {
    const c = level.tiles[y][x];
    if (c === 'p' || c === 'f') {
      const was = isLit(level, x, y, prev.a), now = isLit(level, x, y, state.a);
      if (!was && now) { rose++; if (rose <= 6 && !progress.reduce) burst(x, y, 4, 'rgba(170,225,250,0.8)', 5, 30); }
      else if (was && !now) { sank++; if (sank <= 6 && !progress.reduce) burst(x, y, 2, 'rgba(140,190,220,0.55)', 4, 22); }
    } else if (c === 'g' || c === 'G') gatesFlipped++;
  }
  if (rose > 0) sfx.plankRise();
  if (sank > 0) sfx.plankSink();
  if (gatesFlipped > 0) sfx.gate();
  // Beast on the move; danger sting when it closes in.
  const beastNow = beastAtState(state);
  if (beastNow) {
    sfx.beastMove();
    const dist = Math.abs(beastNow[0] - state.x) + Math.abs(beastNow[1] - state.y);
    if (dist <= 2 && performance.now() > dangerCooldownUntil) {
      sfx.danger();
      dangerCooldownUntil = performance.now() + 2600;
    }
  }
  for (const e of r.events) {
    if (e.type === 'shard') {
      sfx.shard();
      burst(e.x, e.y, 30, '#7de8ff', 20, 54);
      ring(e.x, e.y, 12, '#7de8ff');
      const left = level.shards.length - countBits(state.shardMask);
      if (left === 0) { banner('EXIT — OPEN', '◆ ALL SHARDS ◆'); toast('All shards! The lighthouse door is open'); sfx.unlockDoor(); }
      else toast(`Lens shard ◆ ${countBits(state.shardMask)}/${level.shards.length}`);
    } else if (e.type === 'beacon') {
      sfx.beacon();
      burst(e.x, e.y, 36, '#ffbe50', 16, 44);
      ring(e.x, e.y, 12, '#ffbe50');
      banner(`BEACON LIT ✦ ${countBits(state.beaconMask)}/${level.beacons.length}`, 'THIRD STAR IN REACH', 1800); toast(`Beacon lit ✦ ${countBits(state.beaconMask)}/${level.beacons.length}`);
    } else if (e.type === 'caught') {
      sfx.caught();
      anim.trauma = Math.min(1, anim.trauma + 0.65);
      burst(e.x, e.y, 24, '#ff5d47', 22, 60);
      toast('The fog beast caught you! Back to the start');
    } else if (e.type === 'anchor') {
      sfx.anchor(); banner('TIDE ANCHOR SET', 'BEAM HOLDS FOR YOUR NEXT MOVE', 1600);
      toast('⚓ Anchor set — next move will not turn the beam');
    } else if (e.type === 'lantern') {
      sfx.lantern(); burst(state.x, state.y, 30, '#ffbe50', 26, 58); ring(state.x, state.y, 10, '#ffbe50');
      banner('FOG LANTERN LIT', 'NEARBY PLANKS STAY UP · 4 TURNS', 1600);
    } else if (e.type === 'whistle') {
      sfx.whistle(); banner('ECHO WHISTLE', 'THE BEAST MISSES ITS STEP', 1600);
      toast('🔔 Whistle — the beast holds still this turn');
    } else if (e.type === 'key') {
      sfx.shard(); burst(e.x, e.y, 26, '#c9a45c', 18, 48); ring(e.x, e.y, 12, '#c9a45c');
      banner('BRASS KEY ⚿', 'LOCKED DOORS WILL OPEN', 1600); toast('Brass key collected ⚿');
    } else if (e.type === 'door') {
      sfx.unlockDoor(); burst(e.x, e.y, 30, '#c9a45c', 24, 56); ring(e.x, e.y, 14, '#c9a45c');
      banner('DOOR OPEN', 'THE KEY TURNS · THE WAY IS CLEAR', 1600);
    } else if (e.type === 'portal') {
      sfx.beacon(); toast('Moon gate ☾ — across the harbour');
    } else if (e.type === 'current') {
      sfx.plankRise(); burst(e.to[0], e.to[1], 12, 'rgba(170,225,250,0.85)', 10, 36);
      toast('The current carries you one extra tile');
    } else if (e.type === 'cracked') {
      sfx.plankSink(); anim.trauma = Math.min(1, anim.trauma + 0.22);
      burst(e.x, e.y, 8, 'rgba(190,225,245,0.8)', 16, 42);
      toast('The cracked pier falls behind you');
    } else if (e.type === 'mote') {
      sfx.shard(); burst(e.x, e.y, 28, '#ffe9b0', 12, 42);
      toast(motesDone(state) ? 'All motes ✧ — collector bonus!' : `Light mote ✧ ${countBits(state.moteMask)}/${level.motes.length}`);
    } else if (e.type === 'prism') {
      sfx.beamTurn(); banner('PRISM LENS', 'THE BEAM TURNS BACK 45 DEGREES', 1500);
    } else if (e.type === 'bell') {
      sfx.whistle(); ring(state.x, state.y, 16, '#cdd9f0');
      banner('STILLWATER BELL', 'BEAST AND DRIFT STONES FREEZE · 3 TURNS', 1600);
    } else if (e.type === 'hook') {
      sfx.beacon(); burst(state.x, state.y, 30, '#cdd9f0', 20, 52); ring(state.x, state.y, 14, '#cdd9f0');
      banner('MOON HOOK', 'GRAPPLED TO THE BEACON', 1500);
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
  const backDx = state.x - anim.keeperMotion.x;
  const backDy = state.y - anim.keeperMotion.y;
  retargetMotion(anim.keeperMotion, state.x, state.y, {
    face: Math.abs(backDx - backDy) > 0.05 ? backDx - backDy : null,
    omega: 15,
  });
  anim.beamFrom = anim.beamFloat;
  // Tween beam back to the restored angle (nearest equivalent).
  let target = state.a;
  while (target > anim.beamFloat + 4) target -= 8;
  while (target < anim.beamFloat - 4) target += 8;
  anim.beamTo = target; anim.beamT = 0;
  const beast = beastAtState(state);
  if (beast) {
    if (!anim.beastMotion) anim.beastMotion = createMotion(beast[0], beast[1], { omega: 9.5, zeta: 1.05 });
    retargetMotion(anim.beastMotion, beast[0], beast[1]);
  }
  moverCells(level, state.moverPhase || 0).forEach(([mx, my], i) => {
    if (anim.moverMotions[i]) retargetMotion(anim.moverMotions[i], mx, my);
  });
  updateHud();
}

function doHint() {
  if (screen !== 'play' || state.won) return;
  sfx.click();
  const h = hint(state);
  if (!h) { toast('No route from here — undo or restart'); return; }
  hintDir = ACTIONS[h];
  hintUntil = performance.now() + 2600;
  const label = { N: 'Step north ↑', S: 'Step south ↓', E: 'Step east →', W: 'Step west ←', wait: 'Wait — let the beam turn ⏳' }[h];
  toast(`Hint: ${label}`);
}

function doChalk() {
  if (screen !== 'play' || state.won) return;
  if (chalkCharges <= 0) { toast('No chalk left this harbour'); return; }
  const route = chalkRoute(state, 8);
  if (!route) { toast('No route from here — undo or restart'); return; }
  chalkCharges--;
  chalkPoints = route.points;
  chalkUntil = performance.now() + 9000;
  sfx.shard();
  banner(`CHALK ROUTE · ${route.total} TO DOOR`, 'GOLD LINE = NEXT 8 OPTIMAL STEPS', 2000);
  updateHud();
}
function togglePreview() { previewOn = !previewOn; sfx.click(); toast(`Beam Preview ${previewOn ? 'on — ghost beam = next angle' : 'off'}`); updateHud(); }
function toggleIntent() { intentOn = !intentOn; sfx.click(); toast(`Beast Intent ${intentOn ? 'on — red arrow = next tile' : 'off'}`); updateHud(); }

function unlockLine() {
  if (levelIndex === PARSED_LEVELS.length - 1)
    return 'UNLOCKED: ENDLESS HARBOUR — ANY SEED YOU TYPE';
  if (levelIndex >= 0) return `NEXT: ${PARSED_LEVELS[levelIndex + 1].name.toUpperCase()} — NEW HARBOUR AHEAD`;
  return `NEXT SEED #${endlessSeed + 1} — SAME FOG RULES, NEW MAZE`;
}

function endlessPreview() {
  // Real generated endless harbour (seed 2026) rendered as an isometric
  // scene: raised wall blocks, plank bridges, lighthouse with beam wedge
  // and the green exit pillar — a place, not a pixel grid.
  const lv = generateEndless(2026);
  const tw = 28.5, th = 14.25, ox = 178, oy = 54;
  const iso = (x, y, z = 0) => [ox + (x - y) * tw / 2, oy + (x + y) * th / 2 - z];
  const pts = (arr) => arr.map(([a, b]) => `${a.toFixed(1)},${b.toFixed(1)}`).join(' ');
  const diamond = (x, y, z, fill) => {
    const [cx, cy] = iso(x, y, z);
    return `<polygon points="${pts([[cx, cy - th / 2], [cx + tw / 2, cy], [cx, cy + th / 2], [cx - tw / 2, cy]])}" fill="${fill}"/>`;
  };
  const block = (x, y, z, depth, top, left, right) => {
    const [cx, cy] = iso(x, y, z), hw = tw / 2, hh = th / 2;
    return `<polygon points="${pts([[cx - hw, cy], [cx, cy + hh], [cx, cy + hh + depth], [cx - hw, cy + depth]])}" fill="${left}"/>`
      + `<polygon points="${pts([[cx + hw, cy], [cx, cy + hh], [cx, cy + hh + depth], [cx + hw, cy + depth]])}" fill="${right}"/>`
      + diamond(x, y, z, top);
  };
  let body = `<rect width="356" height="196" fill="#0a2436"/>`;
  // Beam wedge from the lighthouse lamp, under the tiles it lights.
  const [lx, ly] = iso(lv.light[0], lv.light[1], 44);
  const ang = 1 * Math.PI / 4;
  const wedge = [[lx, ly]];
  for (const da of [-0.42, 0, 0.42]) {
    const gx = lv.light[0] + Math.cos(ang + da) * lv.range * 0.55;
    const gy = lv.light[1] + Math.sin(ang + da) * lv.range * 0.55;
    wedge.push(iso(gx, gy, 4));
  }
  body += `<polygon points="${pts(wedge)}" fill="rgba(255,217,138,0.28)"/>`;
  const order = [];
  for (let y = 0; y < lv.h; y++) for (let x = 0; x < lv.w; x++) order.push([x + y, x, y]);
  order.sort((a, b) => a[0] - b[0]);
  for (const [, x, y] of order) {
    const c = lv.tiles[y][x];
    if (c === '~') continue;
    if (c === '#') body += block(x, y, 13, 15, '#4a6a80', '#22384a', '#2e4a5e');
    else if (c === 'p' || c === 'f') body += block(x, y, 4, 5, '#a97c4c', '#5d4630', '#6e5439');
    else if (c === 'g') body += block(x, y, 3, 8, '#3f7d72', '#274a44', '#315e56');
    else if (c === 'G') body += block(x, y, 3, 8, '#a8895a', '#5e4c30', '#75603c');
    else body += block(x, y, 5, 9, (x + y) % 2 ? '#c9b489' : '#b3a58d', '#3c4a52', '#4c5c64');
  }
  // Exit pillar + door.
  const [ex, ey] = iso(lv.exit[0], lv.exit[1], 5);
  body += `<rect x="${ex - 5}" y="${ey - 46}" width="10" height="46" fill="rgba(61,255,176,0.35)"/>`
    + `<rect x="${ex - 4}" y="${ey - 14}" width="8" height="14" rx="4" fill="#3dffb0"/>`;
  // Lighthouse: striped tower + lamp glow.
  body += `<polygon points="${pts([[lx - 7, ly + 40], [lx + 7, ly + 40], [lx + 4.5, ly + 6], [lx - 4.5, ly + 6]])}" fill="#e8e2d4"/>`
    + `<polygon points="${pts([[lx - 6.2, ly + 30], [lx + 6.2, ly + 30], [lx + 5.6, ly + 20], [lx - 5.6, ly + 20]])}" fill="#c64b3a"/>`
    + `<circle cx="${lx}" cy="${ly}" r="13" fill="rgba(255,217,138,0.35)"/>`
    + `<circle cx="${lx}" cy="${ly}" r="4.5" fill="#ffd98a"/>`;
  return `<svg viewBox="0 0 356 196" preserveAspectRatio="xMidYMid meet" aria-hidden="true">${body}</svg><div class="cap">ENDLESS HARBOUR \u00b7 SEED 2026 \u00b7 BFS-VERIFIED</div>`;
}
function winTitleFor() {
  const lit = countBits(state.beaconMask), total = level.beacons.length;
  const base = levelIndex >= 0 ? level.name : `Endless #${endlessSeed}`;
  // "lit" is earned only when every beacon burns; otherwise say escaped.
  return total && lit === total ? `${base} lit!` : `${base} \u2014 escaped`;
}
function onWin() {
  timerRunning = false;
  urgent = false; setUrgent(false);
  document.body.classList.remove('urgent', 'urgent-reduce');
  $('timerChip').classList.remove('urgent');
  $('toast').classList.remove('show');
  sfx.win();
  banner(countBits(state.beaconMask) === level.beacons.length && level.beacons.length ? 'HARBOUR LIT!' : 'DOOR OPEN \u2014 ESCAPED', '★ ★ ★', 3000);
  burst(level.exit[0], level.exit[1], 34, '#ffd98a', 42, 80);
  burst(level.exit[0], level.exit[1], 34, '#7de8ff', 26, 62);
  ring(level.exit[0], level.exit[1], 12, '#ffd98a');
  const stars = starsFor(state, optimal);
  if (levelIndex >= 0) {
    const before = new Set(unlockedRelics(progress).map((r) => r.id));
    const prevBest = progress.stars[levelIndex] || 0;
    if (stars > prevBest) progress.stars[levelIndex] = stars;
    saveProgress();
    const fresh = unlockedRelics(progress).filter((r) => !before.has(r.id));
    if (fresh.length) setTimeout(() => { sfx.relic(); toast(`Relic earned: ${fresh.map((r) => r.icon + ' ' + r.name).join(' · ')}`, 4200); }, 1400);
  }
  setTimeout(() => {
    if (!state.won) return;
    screen = 'win';
    $('winTitle').textContent = winTitleFor();
    $('winStars').innerHTML = [1, 2, 3].map((i) =>
      `<span class="${i <= stars ? '' : 'off'}">★</span>`).join('');
    setWinWhy();
    $('winUnlock').textContent = unlockLine();
    $('winPreview').innerHTML = endlessPreview();
    $('winSteps').textContent = state.steps;
    $('winBest').textContent = optimal ?? '–';
    $('winTime').textContent = fmtTime(elapsed);
    $('winBeacons').textContent = `${countBits(state.beaconMask)}/${level.beacons.length}`;
    $('winMotes').textContent = level.motes?.length ? `${countBits(state.moteMask)}/${level.motes.length}` : '—';
    $('winScore').textContent = scoreFor(state, optimal, elapsed).toLocaleString('en-US');
    $('btnNext').textContent = levelIndex === PARSED_LEVELS.length - 1
      ? '⚓ Endless harbour →'
      : levelIndex === -1 ? `Next seed #${endlessSeed + 1} →` : 'Next harbour →';
    document.body.classList.add('settled');
    $('winOverlay').classList.remove('hidden');
    buildMenu();
  }, 950);
}

function setWinWhy() {
  const icons = ['✓', '✦', '✧', '★'];
  $('winWhy').innerHTML = starBreakdown(state, optimal).label
    .split(' · ').map((part, i) => `<span>${icons[Math.min(i, 3)]} ${part}</span>`).join('');
}

function onTimeout() {
  if (screen !== 'play' || state.won) return;
  screen = 'timeout';
  timerRunning = false;
  urgent = false; setUrgent(false);
  document.body.classList.remove('urgent', 'urgent-reduce');
  $('timerChip').classList.remove('urgent');
  $('timer').textContent = '0:00';
  sfx.timeout();
  anim.trauma = Math.min(1, anim.trauma + 0.4);
  $('timeoutOverlay').classList.remove('hidden');
}

function renderRelicPanel() {
  const earned = unlockedRelics(progress);
  const latest = earned[earned.length - 1];
  $('relicPanel').innerHTML = latest
    ? `<span class="relicBig" aria-hidden="true">${latest.icon}</span><span class="relicText">`
      + `<span style="color:var(--gold);letter-spacing:.12em;font-size:11px;">★ RELIC EARNED · ${earned.length}/${RELICS.length} EQUIPPED</span><br>`
      + `<b>${latest.name}</b> — ${latest.effect}`
      + `<div style="color:var(--dim);font-size:11.5px;">9 keeper tools ride along: anchor · lantern · whistle · prism · bell · hook</div></span>`
    : 'Clear harbours to earn relics';
}

// --- Menu / atlas -------------------------------------------------------------
function buildMenu() {
  const grid = $('levelGrid');
  grid.innerHTML = '';
  let total = 0;
  const nextIdx = PARSED_LEVELS.findIndex((_, i) => !(progress.stars[i] > 0));
  PARSED_LEVELS.forEach((_, i) => { total += progress.stars[i] || 0; });
  if (selectedFloor < 0 || selectedFloor >= FLOORS.length)
    selectedFloor = nextIdx === -1 ? FLOORS.length - 1 : PARSED_LEVELS[nextIdx].floor;
  // Atlas ticks: every one of the 124 harbours, grouped by floor.
  $('atlasTicks').innerHTML = PARSED_LEVELS.map((lv, i) => {
    const cls = [progress.stars[i] > 0 ? 'done' : '', i === nextIdx ? 'current' : '',
      lv.chamber === 1 && i > 0 ? 'floorStart' : ''].join(' ');
    return `<i class="${cls}" title="Floor ${lv.floor + 1} · Level ${i + 1} ${lv.name}"></i>`;
  }).join('');
  // Floor tabs: all 31 floors, each with its four harbours.
  $('floorTabs').innerHTML = '';
  FLOORS.forEach((floor) => {
    const btn = document.createElement('button');
    const cleared = PARSED_LEVELS.slice(floor.range[0], floor.range[1])
      .filter((_, j) => progress.stars[floor.range[0] + j] > 0).length;
    btn.className = 'floorTab' + (floor.floor === selectedFloor ? ' on' : cleared === 4 ? ' done' : '');
    btn.textContent = `F${floor.floor + 1}`;
    btn.title = `Floor ${floor.floor + 1} ${floor.name} · Levels ${floor.range[0] + 1}-${floor.range[1]} · ${cleared}/4 cleared`;
    btn.setAttribute('aria-label', btn.title);
    btn.addEventListener('click', () => { sfx.unlock(); sfx.click(); selectedFloor = floor.floor; buildMenu(); });
    $('floorTabs').appendChild(btn);
  });
  const floor = FLOORS[selectedFloor];
  $('floorTitle').textContent =
    `Floor ${floor.floor + 1}/31 · ${floor.name} · ${floor.actName} · Levels ${floor.range[0] + 1}-${floor.range[1]} · ${floor.focus}`;
  // Selected floor: four large harbour cards with real map thumbnails.
  for (let i = floor.range[0]; i < floor.range[1]; i++) {
    const lv = PARSED_LEVELS[i];
    const st = progress.stars[i] || 0;
    const btn = document.createElement('button');
    btn.className = 'btn levelBtn' + (i === nextIdx ? ' current' : i > nextIdx && nextIdx !== -1 ? ' future' : '');
    // Wall colour follows the harbour family, so thumbs prove variety.
    const wall = lv.light2 ? '#2a7d8c' : lv.beast ? '#7a6d7e'
      : /Fog|Channel/.test(lv.name) ? '#4a7a5c' : '#386886';
    const cell = { '#': wall, '.': '#c9b489', p: '#8a6844', f: '#6d7f8c',
      g: '#2dd4bf', G: '#f5a623', '~': '#123a52', L: '#ffd98a', l: '#9fd8ce',
      k: '#c9a45c', D: '#6b5b48', o: '#cdd9f0', O: '#cdd9f0', x: '#8a7a66',
      '>': '#7fb6d9', '<': '#7fb6d9', '^': '#7fb6d9', v: '#7fb6d9' };
    const rects = lv.tiles.map((row, y) => row.map((c, x) =>
      `<rect x="${x * 3}" y="${y * 3}" width="2.6" height="2.6" fill="${cell[c] || '#33566e'}"/>`).join('')).join('');
    const exitDot = `<rect x="${lv.exit[0] * 3}" y="${lv.exit[1] * 3}" width="2.6" height="2.6" fill="#3dffb0"/>`;
    const flat = lv.tiles.flat().join('');
    const mech = [lv.keys.length ? '⚿ key door' : '', lv.portals.length ? '☾ moon gate' : '',
      lv.movers.length ? '▦ drift stone' : '', lv.motes.length ? `✧ ${lv.motes.length} motes` : '',
      lv.trial ? '⌛ tide trial' : '', lv.light2 ? '✦✦ twin' : '', lv.beast ? '♞ beast' : '',
      /[><^v]/.test(flat) ? '≋ current' : '', flat.includes('x') ? '✕ cracked' : '',
      /[gG]/.test(flat) ? '⇄ gates' : '', flat.includes('f') ? '◌ fog' : ''].filter(Boolean).slice(0, 2).join(' · ');
    btn.innerHTML = `<span class="stars">${'★'.repeat(st)}<span class="off">${'★'.repeat(3 - st)}</span></span>
      <svg class="thumb" preserveAspectRatio="xMidYMid slice" viewBox="0 0 ${lv.w * 3} ${lv.h * 3}" aria-hidden="true">${rects}${exitDot}</svg>
      <span class="num">FLOOR ${lv.floor + 1} · CHAMBER ${lv.chamber}/4 · LEVEL ${i + 1}</span>
      <span class="nm">${lv.name}</span>
      <span class="mech">${mech}</span>`;
    btn.addEventListener('click', () => { sfx.unlock(); sfx.click(); startLevel(i); });
    grid.appendChild(btn);
  }
  $('totalStars').textContent = `· ★ ${total}/${PARSED_LEVELS.length * 3}`;
  $('toolRow').innerHTML = TOOLS.map((t) =>
    `<span>${t.name} <kbd>${t.key}</kbd> <small>— ${t.blurb}</small></span>`).join('');
  const earnedIds = new Set(unlockedRelics(progress).map((r) => r.id));
  $('relicCount').textContent = earnedIds.size;
  const earnedList = RELICS.filter((r) => earnedIds.has(r.id));
  const latest = earnedList[earnedList.length - 1];
  const nextLocked = RELICS.find((r) => !earnedIds.has(r.id));
  const needOf = (r) => r.need.stars ? `★ ${r.need.stars}` : `clear ${r.need.cleared} harbours`;
  $('relicGrid').innerHTML = RELICS.map((r) => {
    const got = earnedIds.has(r.id);
    return `<div class="relic${got ? '' : ' locked'}" title="${r.name} — ${got ? r.effect : 'Locked · ' + needOf(r)}">${r.icon}${got ? `<small>${r.name}</small>` : ''}</div>`;
  }).join('')
    + `<div class="relicDetail">${latest ? `★ Latest: ${latest.icon} ${latest.name} — ${latest.effect}` : 'No relics yet — clear harbours to earn them'}`
    + (nextLocked ? ` <span>· Next: ${nextLocked.icon} ${nextLocked.name} (${needOf(nextLocked)})</span>` : '')
    + `</div>`;
  $('btnContinue').textContent = nextIdx === -1
    ? '▶ Play again — Floor 1 · Level 1'
    : `▶ Play — Floor ${PARSED_LEVELS[nextIdx].floor + 1} · Level ${nextIdx + 1}: ${PARSED_LEVELS[nextIdx].name}`;
  $('btnContinue').onclick = () => { sfx.unlock(); sfx.click(); startLevel(nextIdx === -1 ? 0 : nextIdx); };
}

function showMenu() {
  screen = 'menu';
  buildMenu();
  $('menuOverlay').classList.remove('hidden');
  $('pauseOverlay').classList.add('hidden');
  $('winOverlay').classList.add('hidden');
  $('timeoutOverlay').classList.add('hidden');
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
const easeInOut = (t) => t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
let lastNow = performance.now();
let simTime = 0;

function update(dt) {
  if (anim.frozen) return; // screenshot staging holds a chosen pose
  simTime += dt;
  if (screen === 'play' && timerRunning && !state.won) {
    elapsed += dt;
    const ts = timeState(elapsed, parTime);
    $('timer').textContent = fmtTime(Math.ceil(ts.remaining));
    if (ts.urgent && !urgent) {
      urgent = true;
      setUrgent(true);
      document.body.classList.add('urgent');
      document.body.classList.toggle('urgent-reduce', !!progress.reduce);
      $('timerChip').classList.add('urgent');
      toast('The fog is closing in — hurry, keeper!');
    }
    if (ts.expired) onTimeout();
  }
  // Keeper walk spring + gait amplitude that swells as he gets going and
  // settles as he stops, so the first and last steps blend into idle.
  const keeperEvents = advanceMotion(anim.keeperMotion, dt, { reduce: !!progress.reduce });
  anim.keeperPos = [anim.keeperMotion.x, anim.keeperMotion.y];
  const speed = motionSpeed(anim.keeperMotion);
  const ampTarget = clamp(speed / 3.4, 0, 1);
  const ampRate = ampTarget > anim.gaitAmp ? 7.5 : 4.6;
  anim.gaitAmp += (ampTarget - anim.gaitAmp) * Math.min(1, dt * ampRate);
  if (screen === 'play') {
    for (const e of keeperEvents) {
      if (e.type === 'footfall') footfall(e);
      else if (e.type === 'landed') footfall(e, { quiet: true });
    }
  }
  if (anim.beastMotion) {
    advanceMotion(anim.beastMotion, dt, { reduce: !!progress.reduce });
    anim.beastPos = [anim.beastMotion.x, anim.beastMotion.y];
  }
  anim.moverMotions.forEach((motion, i) => {
    advanceMotion(motion, dt, { reduce: !!progress.reduce });
    anim.moverPos[i] = [motion.x, motion.y];
  });
  for (const [key, spring] of anim.plankDip) {
    advanceSpring(spring, dt);
    if (spring.value === 0 && spring.vel === 0) anim.plankDip.delete(key);
  }
  anim.beamT = Math.min(1, anim.beamT + dt / 0.5);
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
  if (chalkPoints && performance.now() > chalkUntil && !anim.frozen) { chalkPoints = null; updateHud(); }
}

function draw() {
  const shakeAmp = progress.reduce ? 0 : anim.trauma * anim.trauma * 9;
  const shake = shakeAmp > 0.05
    ? [Math.sin(simTime * 61) * shakeAmp, Math.cos(simTime * 53) * shakeAmp * 0.7]
    : [0, 0];
  renderer.draw({
    level, state, time: simTime,
    beamFloat: anim.beamFloat,
    keeperPos: anim.keeperPos,
    keeperMotion: anim.keeperMotion, gaitAmp: anim.gaitAmp,
    beastPos: anim.beastPos, beastMotion: anim.beastMotion, moverPos: anim.moverPos,
    raise: anim.raise, gateOpen: anim.gateOpen, plankDip: anim.plankDip,
    particles: anim.particles, rings: anim.rings,
    hintDir, reduce: !!progress.reduce, shake, urgent,
    chalkPoints, previewOn, intentOn, focus: anim.focus,
    beastNext: statsCache.stats ? statsCache.stats.beastNext : null,
    shot: shotMode, split: splitView, decision: statsCache.stats,
    noExitLabel: shotMode && screen === 'menu',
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
  else if (e.code === 'KeyC') doChalk();
  else if (e.code === 'KeyB') togglePreview();
  else if (e.code === 'KeyV') toggleIntent();
  else if (e.code === 'KeyT') doAction('anchor');
  else if (e.code === 'KeyF') doAction('lantern');
  else if (e.code === 'KeyE') doAction('whistle');
  else if (e.code === 'KeyQ') doAction('prism');
  else if (e.code === 'KeyG') doAction('bell');
  else if (e.code === 'KeyJ') doAction('hook');
  else if (e.code === 'KeyP' || e.code === 'Escape') togglePause();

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
    toast('No footing that way — the beam decides');
  }
});

// --- Buttons ------------------------------------------------------------------
$('btnHint').addEventListener('click', doHint);
$('toolChalk').addEventListener('click', doChalk);
$('toolPreview').addEventListener('click', togglePreview);
$('toolIntent').addEventListener('click', toggleIntent);
$('toolAnchor').addEventListener('click', () => doAction('anchor'));
$('toolLantern').addEventListener('click', () => doAction('lantern'));
$('toolWhistle').addEventListener('click', () => doAction('whistle'));
$('toolPrism').addEventListener('click', () => doAction('prism'));
$('toolBell').addEventListener('click', () => doAction('bell'));
$('toolHook').addEventListener('click', () => doAction('hook'));
$('btnUndo').addEventListener('click', doUndo);
$('btnWait').addEventListener('click', () => doAction('wait'));
$('btnRestart').addEventListener('click', () => { sfx.click(); startLevel(levelIndex, endlessSeed); });
$('btnPause').addEventListener('click', togglePause);
$('btnMenu').addEventListener('click', () => { sfx.click(); showMenu(); });
$('btnResume').addEventListener('click', togglePause);
$('btnPauseRestart').addEventListener('click', () => startLevel(levelIndex, endlessSeed));
$('btnPauseMenu').addEventListener('click', showMenu);
$('btnWinMenu').addEventListener('click', showMenu);
$('btnRetry').addEventListener('click', () => { sfx.click(); startLevel(levelIndex, endlessSeed); });
$('btnTimeoutMenu').addEventListener('click', showMenu);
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
  $('btnMusic').textContent = isMusicOn() ? '🎵' : '🔇';
  $('btnMusic').title = isMusicOn() ? 'Music on — click to mute music' : 'Music off — click to play music';
  $('btnSound').textContent = isSfxOn() ? '🔊' : '🔇';
  $('btnSound').title = isSfxOn() ? 'Sound effects on — click to mute' : 'Sound effects off — click to unmute';
  $('btnMotion').textContent = progress.reduce ? '🍃' : '🌊';
  $('btnMotion').title = progress.reduce ? 'Motion reduced — click for full motion' : 'Reduce motion';
}
$('btnMusic').addEventListener('click', () => {
  setMusicOn(!isMusicOn());
  progress.musicMuted = !isMusicOn();
  saveProgress(); syncToggles();
  if (isMusicOn()) sfx.unlock();
});
$('btnSound').addEventListener('click', () => {
  setSfxOn(!isSfxOn());
  progress.muted = !isSfxOn();
  saveProgress(); syncToggles();
  if (isSfxOn()) { sfx.unlock(); sfx.click(); }
});
$('btnMotion').addEventListener('click', () => {
  progress.reduce = !progress.reduce;
  saveProgress(); syncToggles();
  toast(progress.reduce ? 'Reduced motion on' : 'Full motion on');
  document.body.classList.toggle('urgent-reduce', urgent && !!progress.reduce);
});
window.addEventListener('resize', () => renderer.resize());
window.addEventListener('pointerdown', () => sfx.unlock(), { once: true });
window.addEventListener('keydown', () => sfx.unlock(), { once: true });

// --- Screenshot / deep-link modes ---------------------------------------------
// ?shot=cover|crossed|endless|urgent|levels&seed=N stages a mid-game harbour so the
// entry screenshots are real renders of real play states.
function stageShot(kind, seed) {
  shotMode = true;
  document.body.classList.add('shot', 'shot-' + kind);
  document.body.classList.toggle('shot-cover', kind === 'cover');
  // Replay a real planned route (logic.planRoute): every shard in hand,
  // beacons lit, door unlocked and glowing, minimap filled by the walk
  // itself. Screenshots show the harbour mid-triumph, not locked doors.
  const playRoute = (minBeacons = 1, limit = Infinity) => {
    const route = planRoute(level, { minBeacons });
    if (!route) return null;
    for (const action of route.slice(0, limit)) {
      const r = step(state, action);
      if (!r) break;
      undoStack.push(state);
      state = r.state;
    }
    elapsed = Math.min(parTime * 0.55, 24 + Math.min(route.length, limit) * 1.6);
    timerRunning = true;
    resetAnim();
    updateHud();
    // Next legal step toward the door, for the mid-stride freeze.
    return hint(state);
  };
  // Take one more real step and freeze mid-stride: legs split, lantern
  // swinging, body risen between footfalls.
  const stageWalk = (nextAction) => {
    if (!nextAction || nextAction === 'wait' || step(state, nextAction)?.state.won) {
      anim.frozen = true; return; // never stage the win overlay
    }
    doAction(nextAction);
    anim.gaitAmp = 0.95;
    for (let i = 0; i < 8; i++) update(1 / 60);
    anim.frozen = true;
  };
  const stageCampaignProgress = (cleared = 72) => {
    progress.stars = Object.fromEntries(
      PARSED_LEVELS.map((_, i) => [i, i < cleared ? 2 + (i % 2) : 0]));
  };
  if (kind === 'cover') {
    startLevel(18); // Sunken Market: keeper, beast and open EXIT separated
    playRoute(1);
    stageWalk(hint(state));
    doChalk(); // no banner: EXIT pillar + Route Math carry the frame
    chalkUntil = performance.now() + 60000;
    // Compress the night sky: board, keeper and door own the frame.
    previewOn = false; updateHud(); // no SINKS labels competing with EXIT
    anim.focus = { x: 10, y: 5.2, zoom: 0.88, fx: 0.44, fy: 0.57 };
  } else if (kind === 'map') {
    stageCampaignProgress(72); // same save as reward: Floor 19, 16/24 relics
    startLevel(72);
    showMenu();
    anim.frozen = true;
  } else if (kind === 'reward') {
    stageCampaignProgress(72); // same save as the map shot: 16/24 relics
    startLevel(112); // Fogbound Steps: key, moon gate, drift stone, motes, beast
    // Stop near the door: next turn a plank rises, nine sink and the
    // amber gate opens — all three flips in one frame.
    playRoute(1, 54); // keeper/beast/key door/motes share one readable frame
    renderRelicPanel();
    anim.gaitAmp = 0.8; // mid-stride pose, keeper whole in both halves
    previewOn = false; updateHud();
    // True before/after split: left half is this exact board now, right
    // half is the same board one step later (beam +45 degrees, planks sink,
    // gates swap). Same keeper, same camera — only time moves.
    const mapsFor = (a) => {
      const raise = new Map(), gateOpen = new Map();
      for (let y = 0; y < level.h; y++) for (let x = 0; x < level.w; x++) {
        const c = level.tiles[y][x];
        if (c === 'p' || c === 'f') raise.set(x + ',' + y, isLit(level, x, y, a) ? 1 : 0);
        if (c === 'g' || c === 'G') gateOpen.set(x + ',' + y, (c === 'g') === (a % 2 === 0) ? 1 : 0);
      }
      return { raise, gateOpen };
    };
    const nextA = (state.a + 1) % 8;
    splitView = { nextA, ...mapsFor(nextA) };
    anim.focus = { x: 13, y: 8, zoom: 0.77 }; // close-up: keeper, beast, key door, exit whole
    anim.frozen = true;
  } else if (kind === 'settle') {
    progress.stars = Object.fromEntries(PARSED_LEVELS.map((_, i) => [i, i < 123 ? 3 : 0]));
    startLevel(123); // Floor 31 finale solved: settlement unlocks endless
    const sol = solve(level);
    for (const action of sol.actions) { const r = step(state, action); if (!r) break; state = r.state; }
    elapsed = 96; timerRunning = false;
    resetAnim(); updateHud();
    onWin();
    // Show the settlement card immediately for the still frame.
    setTimeout(() => {}, 0);
    screen = 'win';
    const stars = starsFor(state, optimal);
    $('winTitle').textContent = winTitleFor();
    $('winStars').innerHTML = [1, 2, 3].map((i) => `<span class="${i <= stars ? '' : 'off'}">★</span>`).join('');
    setWinWhy();
    $('winUnlock').textContent = unlockLine();
    $('winPreview').innerHTML = endlessPreview();
    $('winSteps').textContent = state.steps;
    $('winBest').textContent = optimal ?? '–';
    $('winTime').textContent = fmtTime(elapsed);
    $('winBeacons').textContent = `${countBits(state.beaconMask)}/${level.beacons.length}`;
    $('winMotes').textContent = level.motes?.length ? `${countBits(state.moteMask)}/${level.motes.length}` : '—';
    $('winScore').textContent = scoreFor(state, optimal, elapsed).toLocaleString('en-US');
    document.body.classList.add('settled');
    $('winOverlay').classList.remove('hidden');
    anim.focus = { x: level.exit[0] - 5, y: level.exit[1] + 1, zoom: 1.0, fx: 0.70, fy: 0.56 }; // keeper + EXIT right
    anim.frozen = true;
  } else if (kind === 'crossed') {
    startLevel(9); // Crossed Beams: twin beams + tide gates + fog planks
    stageWalk(playRoute(1));
  } else if (kind === 'endless') {
    startLevel(-1, seed || 7); // seeded rock-maze harbour
    stageWalk(playRoute(1));
  } else if (kind === 'urgent') {
    startLevel(11); // Keeper's Night, door open, final 10% of the tide clock
    playRoute(1);
    elapsed = parTime * 0.94;
    urgent = true;
    document.body.classList.add('urgent');
    $('timerChip').classList.add('urgent');
    updateHud();
    anim.frozen = true;
  } else if (kind === 'levels') {
    stageCampaignProgress(72);
    startLevel(72);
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
  beast: beastAtState(state),
  won: state.won, chalkCharges, previewOn, intentOn, charges: state.charges, anchored: state.anchored, lanternTurns: state.lanternTurns, score: scoreFor(state, optimal, elapsed), relics: unlockedRelics(progress).length, decision: statsCache.stats, time: Math.round(elapsed), parTime,
  timeLeft: Math.round(timeState(elapsed, parTime).remaining), urgent,
  note: 'grid x east, y south; beam index 0=E clockwise, +1 per action',
});
window.advanceTime = (ms) => {
  const steps = Math.max(1, Math.round(ms / (1000 / 60)));
  for (let i = 0; i < steps; i++) update(1 / 60);
  draw();
};
