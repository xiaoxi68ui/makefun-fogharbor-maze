// Fog Harbor Lighthouse: Tidal Maze — game shell: screens, input, animation,
// HUD, progress. Rules live in logic.js, drawing in render.js, sound in audio.js.
import {
  PARSED_LEVELS, newGame, step, solve, hint, isLit, beastAt, generateEndless,
  starsFor, starBreakdown, ACTIONS, parTimeFor, timeState, shardsDone, planRoute, chalkRoute, decisionStats,
  ACTS, FLOORS, TOOLS, RELICS, unlockedRelics, relicMods, scoreFor, beastAtState,
  moverCells, keysHeld, motesDone, hookTargetFor,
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
  if (raw) {
    const saved = JSON.parse(raw);
    if (saved && typeof saved === 'object' && !Array.isArray(saved)) {
      const stars = {};
      if (saved.stars && typeof saved.stars === 'object' && !Array.isArray(saved.stars)) {
        for (const [k, v] of Object.entries(saved.stars)) {
          const idx = Number(k), n = Number(v);
          if (Number.isInteger(idx) && idx >= 0 && idx < PARSED_LEVELS.length && Number.isFinite(n)) {
            stars[idx] = Math.max(0, Math.min(3, Math.trunc(n)));
          }
        }
      }
      progress = { stars, reduce: !!saved.reduce, muted: !!saved.muted, musicMuted: !!saved.musicMuted };
    }
  }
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
let chargesMax = {}; // per-tool starting charges (base 2 + relics), for honest pips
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
    if (c === 'p' || c === 'f') anim.raise.set(x + ',' + y,
      isLit(level, x, y, state.a) ||
      (state.lanternTurns > 0 && Math.abs(x - state.x) + Math.abs(y - state.y) <= 2) ? 1 : 0);
    if (c === 'g' || c === 'G') anim.gateOpen.set(x + ',' + y, (c === 'g') === (state.a % 2 === 0) ? 1 : 0);
  }
  anim.particles = []; anim.rings = []; anim.trauma = 0; anim.focus = null;
  anim.moverPos = moverCells(level, state.moverPhase || 0).map((c) => [...c]);
  anim.moverMotions = anim.moverPos.map(([mx, my]) =>
    createMotion(mx, my, { omega: 8.5, zeta: 1.12 }));
}

function startLevel(idx, seed = null) {
  if (seed === null) idx = Math.max(0, Math.min(PARSED_LEVELS.length - 1, Math.trunc(idx) || 0)); // corrupt idx never crashes
  if (seed !== null) {
    seed = Number.isFinite(seed) ? Math.min(999999999, Math.max(1, Math.trunc(seed))) : 2026;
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
  chargesMax = { ...state.charges };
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
    : ''}${level.name}${level.trial ? ' · TIDE TRIAL' : ''}</b> — ${
      (window.matchMedia?.('(pointer: coarse)').matches || window.innerWidth < 900)
        ? level.tip.replace('(Space)', '(tap yourself)') : level.tip}`;
  renderRelicPanel();
  updateHud();
}

function fmtTime(sec) {
  const m = Math.floor(sec / 60), s = Math.floor(sec % 60);
  return `${m}:${String(s).padStart(2, '0')}`;
}

function countBits(n) { let c = 0; n = Number.isFinite(n) ? Math.max(0, Math.trunc(n)) >>> 0 : 0; while (n) { c += n & 1; n >>>= 1; } return c; } // unsigned: a negative mask must not hang the HUD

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
  $('btnUndo').disabled = undoStack.length === 0 || state.won;
  // Charges/hits/won belong in the key: undo, then a tool instead of a
  // step, can land on the same tile/angle/steps with different charges,
  // and a stale cache would report the undone run's accounting.
  const sKey = [levelIndex, endlessSeed, state.x, state.y, state.a, state.steps, state.hits, state.won, state.shardMask, state.beaconMask, state.keyMask, state.openedMask, state.moteMask, state.crackedMask, state.moverPhase, state.freezeTurns, state.anchored, state.lanternTurns, state.beastOffset,
    state.charges?.anchor, state.charges?.lantern, state.charges?.whistle,
    state.charges?.prism, state.charges?.bell, state.charges?.hook].join('|');
  if (statsCache.key !== sKey) statsCache = { key: sKey, stats: decisionStats(state, optimal) };
  const ds = statsCache.stats;
  $('dRemaining').innerHTML = ds.remaining === null ? '—' : `${ds.remaining}<small> steps</small>`;
  $('dWait').innerHTML = ds.waitCost === null ? '—'
    : ds.waitCost < 0 ? `${ds.waitCost}<small> steps · saves</small>` : `+${ds.waitCost}<small> steps</small>`;
  $('dWait').className = 'v'; // FREE prints white: EXIT green is the only saturated focal
  $('dBeast').textContent = ds.beastDist === null ? 'NONE HERE'
    : ds.beastMovesHere ? 'HERE NEXT!' : `${ds.beastDist} tiles`;
  $('dBeast').className = 'v danger' + (ds.beastDist === null ? ' none' : '');
  const gateWord = ds.anchored
    ? (ds.gatesPresent ? `NEXT STEP: BEAM HELD · ${ds.gatesNext.toUpperCase()} GATE STAYS OPEN`
      : 'NEXT STEP: BEAM HELD BY ANCHOR')
    : ds.gatesPresent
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
    const max = Math.max(n, chargesMax[key] ?? 2);
    $(id).textContent = '●'.repeat(n) + '○'.repeat(Math.max(0, max - n));
  }
  // Disabled when the tool could only fizzle: no charge, already
  // anchored, no beast to whistle at, nothing for the bell to still,
  // no beacon in hook range with footing up. The hook check is the
  // rule's own hookTargetFor, so the button never lies about a move.
  const hookTarget = !!hookTargetFor(state);
  $('toolAnchor').disabled = !(state.charges?.anchor > 0) || state.anchored;
  $('toolLantern').disabled = !(state.charges?.lantern > 0);
  $('toolWhistle').disabled = !(state.charges?.whistle > 0) || !level.beast;
  $('toolPrism').disabled = !(state.charges?.prism > 0);
  $('toolBell').disabled = !(state.charges?.bell > 0)
    || (!level.beast && !level.movers?.length);
  $('toolHook').disabled = !(state.charges?.hook > 0) || !hookTarget;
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
  const show = screen === 'play' && levelIndex === 0 && state.steps < 18 && !state.won;
  coach.classList.toggle('hidden', !show);
  if (!show) return;
  const moved = state.steps > 0;
  const done = shardsDone(state);
  const touch = window.matchMedia?.('(pointer: coarse)').matches || window.innerWidth < 900;
  $('coach1').textContent = touch
    ? '① Swipe or tap a tile — every step turns the beam 45°'
    : '① Arrow keys / WASD — every step turns the beam 45°';
  $('coach2').textContent = touch
    ? '② Planks rise in the light · tap yourself to wait'
    : '② Planks rise in the light · Space waits a turn';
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
    if (action === 'anchor' && prev.anchored) toast('Anchor already set — the beam holds for your next move');
    else if (action === 'hook' && !(prev.charges?.hook > 0)) toast('No charges left for that tool this harbour');
    else if (action === 'hook') toast('Moon Hook — no beacon within 5 tiles');
    else if (action === 'whistle' && !level.beast) toast('No beast here — save the whistle');
    else if (action === 'bell' && !level.beast && !level.movers.length) toast('Nothing to freeze here — save the bell');
    else if (['anchor', 'lantern', 'whistle', 'prism', 'bell'].includes(action))
      toast('No charges left for that tool this harbour');
    else if (tx === level.exit[0] && ty === level.exit[1] && !shardsDone(prev)) {
      sfx.locked();
      toast('Locked — collect every lens shard first');
    } else if (c === 'p' || c === 'f') toast('Sunk in the fog — wait for the beam');
    else if (c === 'g' || c === 'G') { sfx.gate(); toast('Tide gate shut — it opens on the other angle'); }
    return;
  }
  undoStack.push({ state: prev, chalkCharges }); // undo also refunds chalk spent after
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
  // Logical target advances from the previous target, not from the
  // animated float: rapid-fire actions cannot leave the beam wedge
  // lagging a whole index behind the real angle once it settles.
  anim.beamTo += action === 'prism' ? -1 : state.a === prev.a ? 0 : 1;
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
    } else if ((c === 'g' || c === 'G') && (prev.a % 2) !== (state.a % 2)) gatesFlipped++;
    // Gates flip only on a parity change: an anchored/prism-held beam
    // must not clank the gates on every step.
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
      sfx.prism(); banner('PRISM LENS', 'THE BEAM TURNS BACK 45 DEGREES', 1500);
    } else if (e.type === 'bell') {
      sfx.bell(); ring(state.x, state.y, 16, '#cdd9f0');
      banner('STILLWATER BELL', 'BEAST AND DRIFT STONES FREEZE · 3 TURNS', 1600);
    } else if (e.type === 'hook') {
      sfx.hook(); burst(state.x, state.y, 30, '#cdd9f0', 20, 52); ring(state.x, state.y, 14, '#cdd9f0');
      banner('MOON HOOK', 'GRAPPLED TO THE BEACON', 1500);
    } else if (e.type === 'win') {
      onWin();
    }
  }
  updateHud();
}

function doUndo() {
  // The win is locked once the door is reached: undoing during the
  // fanfare would erase the escape after its stars were already saved.
  if (screen !== 'play' || state.won || undoStack.length === 0) return;
  const entry = undoStack.pop();
  state = entry?.state ?? entry; // staging pushes bare states
  if (Number.isFinite(entry?.chalkCharges)) chalkCharges = entry.chalkCharges;
  sfx.undo();
  hintDir = null; chalkPoints = null; // chalk line belonged to the undone state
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
function togglePreview() { if (screen !== 'play' && screen !== 'pause') return; previewOn = !previewOn; sfx.click(); toast(`Beam Preview ${previewOn ? 'on — ghost beam = next angle' : 'off'}`); updateHud(); }
function toggleIntent() { if (screen !== 'play' && screen !== 'pause') return; intentOn = !intentOn; sfx.click(); toast(`Beast Intent ${intentOn ? 'on — red arrow = next tile' : 'off'}`); updateHud(); }

function unlockLine() {
  if (levelIndex === PARSED_LEVELS.length - 1)
    return 'UNLOCKED: ENDLESS HARBOUR — ANY SEED YOU TYPE';
  if (levelIndex >= 0) return `NEXT: ${PARSED_LEVELS[levelIndex + 1].name.toUpperCase()} — NEW HARBOUR AHEAD`;
  return `NEXT SEED #${endlessSeed + 1} — SAME FOG RULES, NEW MAZE`;
}

let endlessPreviewCache = null;
function endlessPreview() {
  // Generating seed 2026 takes ~0.3s; the settlement card must not
  // freeze on every win, so the rendered preview is built once.
  if (endlessPreviewCache) return endlessPreviewCache;
  // Real generated endless harbour (seed 2026) rendered as an isometric
  // scene: raised wall blocks, plank bridges, lighthouse with beam wedge
  // and the green exit pillar — a place, not a pixel grid.
  const lv = generateEndless(2026);
  const tw = 56, th = 19, ox = 350, oy = 92;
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
  let body = `<rect width="700" height="300" fill="#0a2436"/>`;
  // Sky + water dressing so the preview is a place at night, matching
  // the main scene: stars, moon, harbour silhouette, shimmer.
  for (let i = 0; i < 42; i++) {
    const sx = (i * 167) % 700, sy = (i * 53) % 92;
    body += `<rect x="${sx}" y="${sy}" width="1.8" height="1.8" fill="rgba(220,235,255,${0.3 + (i % 5) * 0.12})"/>`;
  }
  body += `<circle cx="604" cy="38" r="19" fill="rgba(240,246,255,0.12)"/>`
    + `<circle cx="604" cy="38" r="13" fill="rgba(235,242,250,0.85)"/>`
    + `<circle cx="612" cy="33" r="11" fill="#0a2436"/>` // crescent, not a grey disc
  // String lights sagging across the preview sky, like the real harbour.
  for (let i = 0; i <= 16; i++) {
    const lx2 = 30 + i * 40, ly2 = 26 + Math.sin(i / 16 * Math.PI) * 20;
    body += `<circle cx="${lx2}" cy="${ly2.toFixed(1)}" r="2.6" fill="rgba(255,205,110,${0.45 + (i % 3) * 0.18})"/>`;
  }
  // Harbour silhouette behind the tiles. (This used to be a dead
  // `+ <path>` expression after the loop: valid syntax, never appended,
  // so the preview skyline silently never rendered.)
  body += `<path d="M0 118 L70 96 L150 112 L250 92 L360 110 L470 94 L580 112 L700 98 L700 300 L0 300 Z" fill="rgba(9,34,50,0.65)"/>`;
  for (let i = 0; i < 26; i++) {
    const wx = (i * 211) % 680 + 8, wy = 196 + (i * 37) % 92;
    body += `<line x1="${wx}" y1="${wy}" x2="${wx + 16 + (i % 4) * 7}" y2="${wy + 4}" stroke="rgba(150,205,230,${0.10 + (i % 4) * 0.05})" stroke-width="2.4" stroke-linecap="round"/>`;
  }
  // Beam wedge from the lighthouse lamp, under the tiles it lights.
  const [lx, ly] = iso(lv.light[0], lv.light[1], 82);
  const ang = 1 * Math.PI / 4;
  const wedge = [[lx, ly]];
  for (const da of [-0.42, 0, 0.42]) {
    const gx = lv.light[0] + Math.cos(ang + da) * lv.range * 0.55;
    const gy = lv.light[1] + Math.sin(ang + da) * lv.range * 0.55;
    wedge.push(iso(gx, gy, 8));
  }
  body += `<polygon points="${pts(wedge)}" fill="rgba(255,217,138,0.28)"/>`;
  const order = [];
  for (let y = 0; y < lv.h; y++) for (let x = 0; x < lv.w; x++) order.push([x + y, x, y]);
  order.sort((a, b) => a[0] - b[0]);
  for (const [, x, y] of order) {
    const c = lv.tiles[y][x];
    if (c === '~') continue;
    if (c === '#') body += block(x, y, 28, 32, '#5d7f96', '#22384a', '#2e4a5e');
    else if (c === 'p' || c === 'f') body += block(x, y, 8, 10, '#c08d55', '#5d4630', '#6e5439');
    else if (c === 'g') body += block(x, y, 6, 15, '#3f7d72', '#274a44', '#315e56');
    else if (c === 'G') body += block(x, y, 6, 15, '#a8895a', '#5e4c30', '#75603c');
    else body += block(x, y, 10, 17, (x + y) % 2 ? '#c9b489' : '#b3a58d', '#3c4a52', '#4c5c64');
  }
  // Shards, beacons and the keeper himself: the same actors as play.
  for (const [sx2, sy2] of lv.shards) {
    const [px, py] = iso(sx2, sy2, 26);
    body += `<polygon points="${px},${py - 11} ${px + 7},${py} ${px},${py + 11} ${px - 7},${py}" fill="#7de8ff"/>`;
  }
  for (const [bx2, by2] of lv.beacons) {
    const [px, py] = iso(bx2, by2, 10);
    body += `<rect x="${px - 3}" y="${py - 30}" width="6" height="30" fill="#4a3a28"/>`
      + `<circle cx="${px}" cy="${py - 36}" r="13" fill="rgba(255,190,90,0.35)"/>`
      + `<circle cx="${px}" cy="${py - 36}" r="6" fill="#ffd98a"/>`;
  }
  const [kx, ky] = iso(lv.start[0], lv.start[1], 10);
  // Keeper at hero scale (1.7x about his boots): at 1x he was a speck
  // next to the lighthouse and the preview had no human anchor.
  body += `<g transform="translate(${kx} ${ky + 4}) scale(1.7) translate(${-kx} ${-(ky + 4)})">`
    + `<ellipse cx="${kx}" cy="${ky + 4}" rx="13" ry="5" fill="rgba(4,12,20,0.5)"/>`
    + `<polygon points="${kx - 9},${ky + 2} ${kx + 9},${ky + 2} ${kx + 5},${ky - 26} ${kx - 5},${ky - 26}" fill="#a9743c"/>`
    + `<polygon points="${kx - 9},${ky + 2} ${kx - 2},${ky + 2} ${kx - 3},${ky - 26} ${kx - 5},${ky - 26}" fill="#8a5c2e"/>` // coat shade side
    + `<rect x="${kx - 8}" y="${ky}" width="6" height="4" rx="1.5" fill="#2b2118"/>` // boots
    + `<rect x="${kx + 2}" y="${ky}" width="6" height="4" rx="1.5" fill="#2b2118"/>`
    + `<line x1="${kx + 4}" y1="${ky - 22}" x2="${kx + 13}" y2="${ky - 14}" stroke="#8a5c2e" stroke-width="4.5" stroke-linecap="round"/>` // arm to lantern
    + `<polygon points="${kx - 6},${ky - 27} ${kx + 6},${ky - 27} ${kx + 2},${ky - 20} ${kx - 10},${ky - 21}" fill="#b04a3a"/>` // scarf
    + `<circle cx="${kx}" cy="${ky - 33}" r="8" fill="#e8c39a"/>`
    + `<polygon points="${kx - 5},${ky - 30} ${kx + 6},${ky - 30} ${kx + 1},${ky - 19}" fill="#e8e2d4"/>` // beard
    + `<circle cx="${kx + 3}" cy="${ky - 34}" r="1.3" fill="#22303c"/>` // eye
    + `<ellipse cx="${kx}" cy="${ky - 40}" rx="13" ry="4.5" fill="#2e4a5e"/>`
    + `<rect x="${kx - 7}" y="${ky - 50}" width="14" height="11" rx="4" fill="#2e4a5e"/>`
    + `<rect x="${kx - 7}" y="${ky - 42}" width="14" height="3" fill="#b04a3a"/>` // hat band
    + `<circle cx="${kx + 15}" cy="${ky - 12}" r="12" fill="rgba(255,205,110,0.4)"/>`
    + `<rect x="${kx + 10}" y="${ky - 18}" width="10" height="13" rx="2" fill="#ffd98a"/>`
    + `<rect x="${kx + 10}" y="${ky - 18}" width="10" height="3" fill="#4a3a28"/></g>`;
  // Exit pillar + door.
  const [ex, ey] = iso(lv.exit[0], lv.exit[1], 10);
  body += `<rect x="${ex - 14}" y="${ey - 104}" width="28" height="104" fill="rgba(61,255,176,0.35)"/>`
    + `<rect x="${ex - 10}" y="${ey - 34}" width="20" height="34" rx="10" fill="#3dffb0"/>`
    + `<rect x="${ex - 10}" y="${ey - 34}" width="20" height="34" rx="10" fill="none" stroke="#0d7a52" stroke-width="2"/>`;
  // Lighthouse: striped tower + lamp glow.
  body += `<polygon points="${pts([[lx - 13, ly + 74], [lx + 13, ly + 74], [lx + 8, ly + 10], [lx - 8, ly + 10]])}" fill="#e8e2d4"/>`
    + `<polygon points="${pts([[lx - 11.5, ly + 56], [lx + 11.5, ly + 56], [lx + 10, ly + 38], [lx - 10, ly + 38]])}" fill="#c64b3a"/>`
    + `<polygon points="${pts([[lx - 10, ly + 30], [lx + 10, ly + 30], [lx + 8.5, ly + 16], [lx - 8.5, ly + 16]])}" fill="#c64b3a"/>`
    + `<circle cx="${lx}" cy="${ly}" r="24" fill="rgba(255,217,138,0.35)"/>`
    + `<circle cx="${lx}" cy="${ly}" r="8" fill="#ffd98a"/>`;
  endlessPreviewCache = `<svg viewBox="88 -2 524 278" preserveAspectRatio="xMidYMid meet" aria-hidden="true">${body}</svg><div class="cap">ENDLESS HARBOUR \u00b7 SEED 2026 \u00b7 BFS-VERIFIED</div>`;
  return endlessPreviewCache;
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
  const stars = starsFor(state, optimal);
  banner(countBits(state.beaconMask) === level.beacons.length && level.beacons.length ? 'HARBOUR LIT!' : 'DOOR OPEN \u2014 ESCAPED', '★ '.repeat(stars) + '☆ '.repeat(3 - stars), 3000);
  burst(level.exit[0], level.exit[1], 34, '#ffd98a', 42, 80);
  burst(level.exit[0], level.exit[1], 34, '#7de8ff', 26, 62);
  ring(level.exit[0], level.exit[1], 12, '#ffd98a');
  if (levelIndex >= 0) {
    const before = new Set(unlockedRelics(progress).map((r) => r.id));
    const prevBest = progress.stars[levelIndex] || 0;
    if (stars > prevBest) progress.stars[levelIndex] = stars;
    saveProgress();
    const fresh = unlockedRelics(progress).filter((r) => !before.has(r.id));
    if (fresh.length) setTimeout(() => { sfx.relic(); toast(`Relic earned: ${fresh.map((r) => r.icon + ' ' + r.name).join(' · ')}`, 4200); }, 1400);
  }
  setTimeout(() => {
    if (!state.won || screen === 'menu') return; // left during the fanfare: no overlay ambush
    $('pauseOverlay').classList.add('hidden');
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
  // Three explicit star rows — escape / route / beacons — so the
  // settlement explains itself without decoding compressed pills.
  const b = starBreakdown(state, optimal);
  const row = (got, text) =>
    `<span class="${got ? 'got' : 'missed'}">${got ? '★' : '☆'} ${text}</span>`;
  $('winWhy').innerHTML =
    row(state.won, 'ESCAPE — door reached')
    + row(b.routeStar, optimal
      ? `ROUTE — ${state.steps}/${optimal} steps${b.routeStar ? '' : ' (over par)'}`
      : 'ROUTE — no par set')
    + row(b.beaconStar, b.total
      ? `BEACONS — ${b.lit}/${b.total} lit${b.beaconStar ? '' : `, all ${b.total} for the third star`}`
      : 'BEACONS — none here')
    + (b.motesTotal
      ? `<span class="${b.collector ? 'got' : 'missed'}">✧ MOTES — ${b.motes}/${b.motesTotal} collected</span>`
      : '');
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
      + `<div style="color:var(--dim);font-size:11.5px;">9 tools: chalk · preview · intent · anchor · lantern · whistle · prism · bell · hook</div></span>`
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
    const exitDot = `<rect x="${lv.exit[0] * 3 - 0.4}" y="${lv.exit[1] * 3 - 0.4}" width="3.4" height="3.4" fill="#3dffb0" stroke="#06281a" stroke-width="0.5"/>`;
    const markers = [
      `<circle cx="${lv.start[0] * 3 + 1.3}" cy="${lv.start[1] * 3 + 1.3}" r="1.7" fill="#ffffff" stroke="#123" stroke-width="0.5"/>`,
      ...lv.shards.map(([sx, sy]) => `<path d="M ${sx * 3 + 1.3} ${sy * 3 - 0.4} L ${sx * 3 + 3} ${sy * 3 + 1.3} L ${sx * 3 + 1.3} ${sy * 3 + 3} L ${sx * 3 - 0.4} ${sy * 3 + 1.3} Z" fill="#ffd98a"/>`),
      ...lv.beacons.map(([bx, by]) => `<circle cx="${bx * 3 + 1.3}" cy="${by * 3 + 1.3}" r="1.5" fill="#ff9d5c"/>`),
      ...(lv.beast ? [`<circle cx="${lv.beast.path[0][0] * 3 + 1.3}" cy="${lv.beast.path[0][1] * 3 + 1.3}" r="1.8" fill="#c084fc" stroke="#2a1240" stroke-width="0.5"/>`] : []),
    ].join('');
    const flat = lv.tiles.flat().join('');
    const mech = [lv.keys.length ? '⚿ key door' : '', lv.portals.length ? '☾ moon gate' : '',
      lv.movers.length ? '▦ drift stone' : '', lv.motes.length ? `✧ ${lv.motes.length} motes` : '',
      lv.trial ? '⌛ tide trial' : '', lv.light2 ? '✦✦ twin' : '', lv.beast ? '♞ beast' : '',
      /[><^v]/.test(flat) ? '≋ current' : '', flat.includes('x') ? '✕ cracked' : '',
      /[gG]/.test(flat) ? '⇄ gates' : '', flat.includes('f') ? '◌ fog' : ''].filter(Boolean).slice(0, 2).join(' · ');
    btn.innerHTML = `<span class="stars">${'★'.repeat(st)}<span class="off">${'★'.repeat(3 - st)}</span></span>
      <svg class="thumb" preserveAspectRatio="xMidYMid slice" viewBox="0 0 ${lv.w * 3} ${lv.h * 3}" aria-hidden="true">${rects}${markers}${exitDot}</svg>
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
    return `<div class="relic${got ? '' : ' locked'}" title="${r.name} — ${got ? r.effect : 'Locked · ' + needOf(r)}">${r.icon}<small>${r.name}</small>${got ? '' : `<small class="need">${needOf(r)}</small>`}</div>`;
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
  // Leaving mid-urgency (pause -> menu in the final 10%) must not
  // carry the urgent styling/music into the atlas.
  urgent = false; setUrgent(false); timerRunning = false;
  document.body.classList.remove('urgent', 'urgent-reduce');
  $('timerChip').classList.remove('urgent');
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
    // Score decays with elapsed time, so Route Math must tick with the
    // clock instead of only refreshing after the next action.
    $('dScore').textContent = scoreFor(state, optimal, elapsed).toLocaleString('en-US');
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
    const lanternHeld = state.lanternTurns > 0 &&
      Math.abs(x - state.x) + Math.abs(y - state.y) <= 2;
    const target = isLit(level, x, y, state.a) || lanternHeld ? 1 : 0;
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
  const dt = Math.max(0, Math.min(0.05, (now - lastNow) / 1000 || 0));
  lastNow = now;
  try { update(dt); draw(); }
  finally { requestAnimationFrame(frame); } // one bad frame never freezes the harbour
}

// --- Input --------------------------------------------------------------------
const KEYMAP = {
  ArrowUp: 'N', KeyW: 'N', ArrowDown: 'S', KeyS: 'S',
  ArrowRight: 'E', KeyD: 'E', ArrowLeft: 'W', KeyA: 'W',
  Space: 'wait',
};
window.addEventListener('keydown', (e) => {
  const tag = e.target?.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || e.target?.isContentEditable) return;
  // Browser/OS shortcuts (Ctrl+R, Cmd+Z, Alt+arrows) are not game input.
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  // Held Enter on a focused button natively re-clicks it: that would
  // burn tool charges / chalk / undo repeatedly, same as held keys.
  if (e.code === 'Enter' && e.repeat && e.target.tagName === 'BUTTON') {
    e.preventDefault();
    return;
  }
  if (Object.hasOwn(KEYMAP, e.code) && screen === 'play') {
    // Only hijack movement/Space during play: on menu/win/pause
    // overlays Space must still activate the focused button.
    e.preventDefault();
    if (!e.repeat || KEYMAP[e.code] !== 'wait') doAction(KEYMAP[e.code]);
  } else if (e.repeat) {
    // Held keys must not burn tool charges, chalk, or undo the whole run.
    return;
  } else if (e.code === 'KeyZ' || e.code === 'Backspace') { e.preventDefault(); doUndo(); }
  else if (e.code === 'KeyR') {
    // Restart works from pause / timeout / win too, not only mid-play:
    // those screens all offer a retry button, so R should match it.
    if (screen !== 'menu') startLevel(levelIndex, endlessSeed);
  }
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
  // Only the primary pointer's main button moves the keeper: a
  // right-click tap or a second finger must not step him.
  if (!e.isPrimary || e.button !== 0) return;
  pointerStart = [e.clientX, e.clientY, performance.now(), e.pointerId];
});
// A cancelled pointer (touch interrupted, OS gesture) must not leave a
// stale start point for the next pointerup to swipe from.
canvas.addEventListener('pointercancel', () => { pointerStart = null; });
canvas.addEventListener('pointerup', (e) => {
  if (!pointerStart || e.pointerId !== pointerStart[3]) return;
  const dx = e.clientX - pointerStart[0];
  const dy = e.clientY - pointerStart[1];
  pointerStart = null; // cleared even if the screen changed mid-press
  if (screen !== 'play') return;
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
    const horiz = ddx > 0 ? 'E' : ddx < 0 ? 'W' : null;
    const vert = ddy > 0 ? 'S' : ddy < 0 ? 'N' : null;
    const order = (Math.abs(ddx) >= Math.abs(ddy) ? [horiz, vert] : [vert, horiz]).filter(Boolean);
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
  if (levelIndex === -1) startLevel(-1, endlessSeed >= 999999999 ? 1 : endlessSeed + 1);
  else if (levelIndex >= PARSED_LEVELS.length - 1) startLevel(-1, 2026);
  else startLevel(levelIndex + 1);
});
$('btnEndless').addEventListener('click', () => {
  const seed = Math.min(999999999, Math.max(1, Math.floor(Number($('seedInput').value) || 1)));
  $('seedInput').value = seed; // show the seed actually sailed, not the raw typing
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
      undoStack.push({ state, chalkCharges });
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
    // Stop at step 31 of the real route: keeper (9,8), beast (13,9),
    // EXIT (15,7) form a wide triangle instead of one bottom-centre
    // cluster, with every shard in hand and the door already open.
    playRoute(1, 31);
    anim.gaitAmp = 0.85; anim.frozen = true; // mid-stride, three actors apart
    // No chalk numbers on the cover: keeper, beast and EXIT are the
    // three actors; Route Math carries the decision accounting.
    previewOn = false; updateHud(); // no SINKS labels competing with EXIT
    anim.focus = { x: 10.6, y: 5.4, zoom: 0.99, fx: 0.43, fy: 0.65 }; // subject fills frame, lamp whole, EXIT pill above door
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
    const mapsFor = (a, lanternTurns) => {
      const raise = new Map(), gateOpen = new Map();
      for (let y = 0; y < level.h; y++) for (let x = 0; x < level.w; x++) {
        const c = level.tiles[y][x];
        if (c === 'p' || c === 'f') raise.set(x + ',' + y,
          isLit(level, x, y, a) ||
          (lanternTurns > 0 && Math.abs(x - state.x) + Math.abs(y - state.y) <= 2) ? 1 : 0);
        if (c === 'g' || c === 'G') gateOpen.set(x + ',' + y, (c === 'g') === (a % 2 === 0) ? 1 : 0);
      }
      return { raise, gateOpen };
    };
    const nextA = state.anchored ? state.a : (state.a + 1) % 8;
    splitView = { nextA, ...mapsFor(nextA, Math.max(0, state.lanternTurns - 1)) };
    anim.focus = { x: 12.6, y: 7.2, zoom: 1.21, fy: 0.56 }; // close-up fills frame, less empty water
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
    anim.focus = { x: level.exit[0] - 5, y: level.exit[1] + 1, zoom: 1.0, fx: 0.76, fy: 0.56 }; // keeper + EXIT right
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
const KNOWN_SHOTS = ['cover', 'map', 'reward', 'settle', 'crossed', 'endless', 'urgent', 'levels'];
if (shot && KNOWN_SHOTS.includes(shot)) {
  stageShot(shot, Number(params.get('seed')) || null);
} else if (params.get('level')) {
  const lv = Number(params.get('level')); startLevel(Number.isFinite(lv) ? Math.min(PARSED_LEVELS.length - 1, Math.max(0, Math.trunc(lv) - 1)) : 0);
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
