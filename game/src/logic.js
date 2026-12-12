// Fog Harbor Lighthouse: Tidal Maze — core rules, levels, solver, generator.
// Pure ES module: the browser game and the Node test-suite share this file.
//
// The keeper crosses a foggy harbour of stone piers and floating planks.
// Every action (a step, or waiting) rotates the lighthouse beam by 45°.
// Planks float up only while a beam lights them; fog planks are invisible
// until lit; tide gates open on alternate beam angles; a fog beast patrols
// some piers; late levels add a second, anti-phase lighthouse. Collect every
// lens shard, then reach the lighthouse door.

export const ACTIONS = {
  N: [0, -1], S: [0, 1], E: [1, 0], W: [-1, 0], wait: [0, 0],
};
export const ACTION_NAMES = ['N', 'S', 'E', 'W', 'wait'];

// Beam angle index 0..7, 0 = east, increasing clockwise in grid space
// (x east, y south), one index per player action.
export function beamVector(a) {
  const t = (a % 8) * Math.PI / 4;
  return [Math.cos(t), Math.sin(t)];
}

function angleDiff(x, y) {
  let d = Math.abs(x - y) % (Math.PI * 2);
  if (d > Math.PI) d = Math.PI * 2 - d;
  return d;
}

// --- Level definitions -------------------------------------------------------
// Grid legend:
//   # rock        ~ water       . stone pier     p floating plank (lit = up)
//   f fog plank (invisible + sunk until lit)     g tide gate (open: even angle)
//   G tide gate (open: odd angle)                S start   E lighthouse door
//   L lighthouse  l second lighthouse (beam anti-phase, +4)
// shards / beacons are overlays on tiles. beast.path is a ping-pong patrol.

export const LEVELS = [
  {
    name: 'First Light',
    tip: 'Every step turns the beam 45°. Planks rise only in the light — wait (Space) for your moment.',
    beam0: 4, range: 11,
    grid: [
      'L...#####',
      '....pp.*#',
      'S...pp..#',
      '....pp.E#',
      '####~~###',
    ],
    shards: [[7, 1]], beacons: [[6, 3]],
  },
  {
    name: 'The Causeway',
    tip: 'A long plank causeway. The beam sweeps — ride the light, and mind the shard on the far pier.',
    beam0: 6, range: 12,
    grid: [
      'L...#######',
      '....~~~~.*#',
      'S....ppp...#',
      '....~~~~..#',
      '....~~~~.E#',
      '###########',
    ],
    shards: [[9, 1]], beacons: [[4, 2], [9, 3]],
  },
  {
    name: 'Tide Gate',
    tip: 'Tide gates (teal) open only on even beam angles. Watch the dial under the lighthouse.',
    beam0: 0, range: 12,
    grid: [
      'L....######',
      '.....~...*#',
      'S....g....#',
      '.....~....#',
      '.....~...E#',
      '###########',
    ],
    shards: [[9, 1]], beacons: [[7, 3]],
  },
  {
    name: 'Two Gates, Two Tides',
    tip: 'Teal gates open on even angles, amber gates on odd. They are never open together — plan the wait.',
    beam0: 2, range: 13,
    grid: [
      'L....~.....#',
      '.....~..*..#',
      'S....g..G.E#',
      '.....~.....#',
      '.....~..b..#',
      '############',
    ],
    shards: [[8, 1]], beacons: [[8, 4]],
  },
  {
    name: 'The Fog Road',
    tip: 'Some planks hide in the fog and only exist while the beam touches them. Trust the sweep.',
    beam0: 5, range: 12,
    grid: [
      'L...#######',
      '....~f...*#',
      'S...ff....#',
      '....f.....#',
      '....~f...E#',
      '###########',
    ],
    shards: [[9, 1]], beacons: [[6, 2]],
  },
  {
    name: 'Lantern Row',
    tip: 'Light every harbour beacon (amber lanterns) for the third star. Shards open the door.',
    beam0: 4, range: 13,
    grid: [
      'L....~......#',
      '.....ppp...*#',
      'S....~..pp..#',
      '.....ppp....#',
      '.....~...ppE#',
      '#############',
    ],
    shards: [[11, 1], [6, 3]], beacons: [[7, 1], [9, 2], [7, 4]],
  },
  {
    name: 'Something in the Fog',
    tip: 'A fog beast patrols the pier, one tile per your step. If it catches you, you wake at the start.',
    beam0: 4, range: 12,
    grid: [
      'L....#######',
      '.....~....*#',
      'S....ppp...#',
      '.....~.....#',
      '.....~....E#',
      '############',
    ],
    shards: [[10, 1]], beacons: [[8, 3]],
    beast: { path: [[8, 1], [8, 2], [8, 3], [8, 4], [9, 4], [10, 4]] },
  },
  {
    name: 'Beast and Bridge',
    tip: 'Time the bridge and the beast together. Waiting turns the beam — and moves the beast.',
    beam0: 4, range: 13,
    grid: [
      'L....~.......#',
      '.....ppp....*#',
      'S....~..pp...#',
      '.....ppp.....#',
      '.....~.....E.#',
      '##############',
    ],
    shards: [[12, 1], [6, 3]], beacons: [[10, 3]],
    beast: { path: [[10, 1], [10, 2], [10, 3], [10, 4], [11, 4], [12, 4]] },
  },
  {
    name: 'Twin Lights',
    tip: 'A second lighthouse answers the first, its beam always opposite. Two sweeps, twice the road.',
    beam0: 3, range: 9,
    grid: [
      'L....~.....#',
      '.....ppp...#',
      'S....~..pp*#',
      '.....ppp...#',
      '.....~...E.#',
      '#####~.....#',
      '.....~....l#',
      '############',
    ],
    shards: [[10, 2]], beacons: [[7, 1], [7, 5]],
  },
  {
    name: 'Crossed Beams',
    tip: 'Twin beams, tide gates, fog planks. Read the harbour like a clock.',
    beam0: 6, range: 9,
    grid: [
      'L....~......#',
      '.....~f....*#',
      'S....g..pp..#',
      '.....~f.....#',
      '.....~..G.E.#',
      '#####~.......',
      '.....~f....l#',
      '#############',
    ],
    shards: [[11, 1], [7, 3]], beacons: [[9, 2], [7, 6]],
  },
  {
    name: 'The Long Channel',
    tip: 'Three shards across the channel, and the beast knows the far pier well.',
    beam0: 2, range: 14,
    grid: [
      'L.....~........#',
      '......ppp......#',
      'S.....~..pp...*#',
      '......ppp.......',
      '......~..g....E#',
      '......ppp.......',
      '......~........#',
      '################',
    ],
    shards: [[14, 2], [7, 3], [11, 5]], beacons: [[9, 1], [12, 6]],
    beast: { path: [[12, 2], [12, 3], [12, 4], [12, 5], [13, 5], [14, 5]] },
  },
  {
    name: "Keeper's Night",
    tip: 'Everything the fog has taught you, in one night. Bring the light home.',
    beam0: 6, range: 10,
    grid: [
      'L....~.......#',
      '.....~f.....#',
      'S....g..pp.*#',
      '.....~f......',
      '.....~..G..E#',
      '#####~.......',
      '.....~pp....l#',
      '##############',
    ],
    shards: [[11, 2], [7, 3], [7, 6]], beacons: [[9, 2], [10, 5]],
    beast: { path: [[10, 1], [10, 2], [10, 3], [10, 4], [11, 4]] },
  },
];

// --- Parsing -----------------------------------------------------------------

export function parseLevel(def) {
  const h = def.grid.length;
  const w = Math.max(...def.grid.map((r) => r.length));
  const tiles = [];
  let start = null, exit = null, light = null, light2 = null;
  for (let y = 0; y < h; y++) {
    const row = [];
    for (let x = 0; x < w; x++) {
      let c = def.grid[y][x] || '#';
      if (c === 'S') { start = [x, y]; c = '.'; }
      else if (c === 'E') { exit = [x, y]; c = '.'; }
      else if (c === 'L') { light = [x, y]; }
      else if (c === 'l') { light2 = [x, y]; }
      else if (c === 'b' || c === '*') { c = '.'; }
      row.push(c);
    }
    tiles.push(row);
  }
  return {
    ...def, w, h, tiles, start, exit, light, light2,
    shards: def.shards || [], beacons: def.beacons || [],
    cone: def.cone ?? 0.50, // beam half-angle, radians (~28.6°)
  };
}

export const PARSED_LEVELS = LEVELS.map(parseLevel);

// --- Beam / walkability ------------------------------------------------------

// Is tile (x,y) inside a beam when the main beam angle index is `a`?
export function isLit(level, x, y, a) {
  const beams = [[level.light, a]];
  if (level.light2) beams.push([level.light2, (a + 4) % 8]);
  for (const [[lx, ly], ang] of beams) {
    const dx = x - lx, dy = y - ly;
    const dist = Math.hypot(dx, dy);
    if (dist > level.range) continue;
    if (dist < 0.6) return true;
    const t = ang * Math.PI / 4;
    if (angleDiff(Math.atan2(dy, dx), t) <= level.cone) return true;
  }
  return false;
}

// Can the keeper step onto (x,y) in the board state shown at angle `a`?
// What you see is what you can step on: the check uses the pre-rotation angle.
export function walkable(level, x, y, a) {
  if (x < 0 || y < 0 || x >= level.w || y >= level.h) return false;
  const c = level.tiles[y][x];
  if (c === '.') return true;
  if (c === 'p' || c === 'f') return isLit(level, x, y, a);
  if (c === 'g') return a % 2 === 0;
  if (c === 'G') return a % 2 === 1;
  return false;
}

// Beast tile after `steps` player actions (ping-pong along its path).
export function beastAt(level, steps) {
  if (!level.beast) return null;
  const path = level.beast.path;
  if (path.length === 1) return path[0];
  const cycle = 2 * (path.length - 1);
  let i = steps % cycle;
  if (i >= path.length) i = cycle - i;
  return path[i];
}

export function beastCycle(level) {
  if (!level.beast || level.beast.path.length < 2) return 1;
  return 2 * (level.beast.path.length - 1);
}

// --- Game state --------------------------------------------------------------

export function newGame(level) {
  const s = {
    level, x: level.start[0], y: level.start[1],
    a: level.beam0 % 8, steps: 0, hits: 0,
    shardMask: 0, beaconMask: 0, won: false,
    explored: new Set(),
  };
  markExplored(s);
  collectAt(s, []);
  return s;
}

function markExplored(s) {
  const { level } = s;
  for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) {
    const x = s.x + dx, y = s.y + dy;
    if (x >= 0 && y >= 0 && x < level.w && y < level.h && dx * dx + dy * dy <= 6) {
      s.explored.add(x + ',' + y);
    }
  }
}

function collectAt(s, events) {
  s.level.shards.forEach(([x, y], i) => {
    if (x === s.x && y === s.y && !(s.shardMask & (1 << i))) {
      s.shardMask |= 1 << i; events.push({ type: 'shard', x, y, i });
    }
  });
  s.level.beacons.forEach(([x, y], i) => {
    if (x === s.x && y === s.y && !(s.beaconMask & (1 << i))) {
      s.beaconMask |= 1 << i; events.push({ type: 'beacon', x, y, i });
    }
  });
}

export function shardsDone(s) {
  return s.shardMask === (1 << s.level.shards.length) - 1;
}

// Apply one action. Returns {state, events} or null when the move is blocked
// (bumping into rock/water/sunk plank costs nothing and does not turn the beam).
export function step(s, action) {
  if (s.won) return null;
  const [dx, dy] = ACTIONS[action];
  const nx = s.x + dx, ny = s.y + dy;
  if (action !== 'wait' && !walkable(s.level, nx, ny, s.a)) return null;
  const ns = {
    ...s, x: nx, y: ny, a: (s.a + 1) % 8, steps: s.steps + 1,
    explored: new Set(s.explored),
  };
  const events = [{ type: action === 'wait' ? 'wait' : 'move', from: [s.x, s.y], to: [nx, ny] }];
  collectAt(ns, events);
  // Fog beast moves with the same tick; a catch sends the keeper home
  // (shards and beacons stay collected, the beam keeps its new angle).
  const beast = beastAt(s.level, ns.steps);
  if (beast) {
    const prev = beastAt(s.level, s.steps);
    const caught = (beast[0] === nx && beast[1] === ny) ||
      (prev[0] === nx && prev[1] === ny && beast[0] === s.x && beast[1] === s.y);
    if (caught) {
      ns.x = s.level.start[0]; ns.y = s.level.start[1]; ns.hits = s.hits + 1;
      events.push({ type: 'caught', x: nx, y: ny });
    }
  }
  markExplored(ns);
  if (ns.x === s.level.exit[0] && ns.y === s.level.exit[1] && shardsDone(ns)) {
    ns.won = true;
    events.push({ type: 'win' });
  }
  return { state: ns, events };
}

export function starsFor(s, optimal) {
  if (!s.won) return 0;
  let stars = 1;
  if (optimal && s.steps <= optimal + Math.max(4, Math.round(optimal * 0.25))) stars++;
  const allBeacons = s.beaconMask === (1 << s.level.beacons.length) - 1;
  if (allBeacons && s.hits === 0) stars++;
  return stars;
}

// --- Par-time tide clock ------------------------------------------------------
// Generous countdown derived from the BFS-optimal route (~5s of thinking per
// optimal step, floored at 90s). Stars still come from steps/beacons/hits;
// the clock only adds pressure: the final 10% is the urgent window, and at
// zero the fog closes in (a soft fail — retry keeps all progress).
export function parTimeFor(optimal) {
  if (!optimal || optimal <= 0) return 120;
  return Math.min(300, Math.max(90, Math.round(optimal * 5)));
}

export function timeState(elapsed, par) {
  const remaining = Math.max(0, par - elapsed);
  const fraction = par > 0 ? remaining / par : 0;
  return {
    par, remaining, fraction,
    urgent: remaining > 0 && fraction <= 0.10,
    expired: remaining <= 0,
  };
}

// --- Solver (state-space BFS) ------------------------------------------------
// State: position × beam angle × shard mask × beast phase. Returns the
// optimal step count and, when asked, the full action list from `from`.

export function solve(level, from = null) {
  const start = from || newGame(level);
  if (start.won) return { steps: 0, actions: [] };
  const cycle = beastCycle(level);
  const key = (s) => [s.x, s.y, s.a, s.shardMask, s.steps % cycle].join('|');
  const seen = new Map([[key(start), null]]);
  let frontier = [start];
  for (let depth = 0; frontier.length; depth++) {
    const next = [];
    for (const s of frontier) {
      for (const action of ACTION_NAMES) {
        const r = step(s, action);
        if (!r) continue;
        const k = key(r.state);
        if (seen.has(k)) continue;
        seen.set(k, { prev: key(s), action });
        if (r.state.won) {
          const actions = [];
          let cur = k;
          while (seen.get(cur)) { actions.unshift(seen.get(cur).action); cur = seen.get(cur).prev; }
          return { steps: depth + 1, actions };
        }
        next.push(r.state);
      }
    }
    frontier = next;
    if (depth > 400) break;
  }
  return null;
}

// Next best action from a live state (the Hint button), or null.
export function hint(s) {
  const r = solve(s.level, s);
  return r && r.actions.length ? r.actions[0] : null;
}

// --- Seeded endless harbours -------------------------------------------------
// Own PRNG (mulberry32): one seed, one harbour, on every machine.

export function rng(seed) {
  let t = (seed >>> 0) || 1;
  return () => {
    t = (t + 0x6D2B79F5) >>> 0;
    let r = Math.imul(t ^ (t >>> 15), 1 | t);
    r ^= r + Math.imul(r ^ (r >>> 7), 61 | r);
    return ((r ^ (r >>> 14)) >>> 0) / 4294967296;
  };
}

function genCandidate(rand) {
  const w = 13, h = 10;
  const g = Array.from({ length: h }, () => Array(w).fill('~'));
  // Carve a winding pier spine from west to east with a biased random walk.
  let x = 0, y = 2 + Math.floor(rand() * (h - 4));
  const spine = [[x, y]];
  g[y][x] = 'S';
  let guard = 0;
  while (x < w - 1 && guard++ < 300) {
    const r = rand();
    if (r < 0.55) x++;
    else if (r < 0.78 && y > 1) y--;
    else if (y < h - 2) y++;
    else x++;
    if (g[y][x] === '~') spine.push([x, y]);
    g[y][x] = '.';
  }
  const exit = [w - 1, y];
  g[exit[1]][exit[0]] = 'E';
  // Side branches for shards and beacons.
  const branches = [];
  for (let i = 0; i < 26; i++) {
    const [bx, by] = spine[Math.floor(rand() * spine.length)];
    const [dx, dy] = [[1, 0], [-1, 0], [0, 1], [0, -1]][Math.floor(rand() * 4)];
    let cx = bx, cy = by;
    const len = 1 + Math.floor(rand() * 3);
    for (let j = 0; j < len; j++) {
      cx += dx; cy += dy;
      if (cx < 0 || cy < 0 || cx >= w || cy >= h) break;
      if (g[cy][cx] === '~') { g[cy][cx] = '.'; branches.push([cx, cy]); }
    }
  }
  // Turn stretches of the spine into planks / fog planks / gates, keeping
  // the ends solid so the keeper always has somewhere to wait.
  const inner = spine.slice(2, -2);
  for (const [px, py] of inner) {
    const r = rand();
    if (r < 0.34) g[py][px] = 'p';
    else if (r < 0.44) g[py][px] = 'f';
    else if (r < 0.50) g[py][px] = rand() < 0.5 ? 'g' : 'G';
  }
  // Rocks around the rim for silhouette.
  for (let i = 0; i < w; i++) { if (rand() < 0.8) g[0][i] = '#'; if (rand() < 0.8) g[h - 1][i] = '#'; }
  g[0][0] = 'L';
  if (g[1][0] === '#') g[1][0] = '~';
  // Shards on branch ends (fall back to spine), beacons scattered on piers.
  const pierCells = [];
  for (let yy = 0; yy < h; yy++) for (let xx = 0; xx < w; xx++) {
    if (g[yy][xx] === '.') pierCells.push([xx, yy]);
  }
  const pick = (pool, used) => {
    for (let i = 0; i < 40; i++) {
      const c = pool[Math.floor(rand() * pool.length)];
      if (c && !used.has(c.join(','))) { used.add(c.join(',')); return c; }
    }
    return null;
  };
  const used = new Set([spine[0].join(','), exit.join(',')]);
  const shards = [];
  const shardCount = 2 + Math.floor(rand() * 2);
  for (let i = 0; i < shardCount; i++) {
    const c = pick(branches.length ? branches : pierCells, used) || pick(pierCells, used);
    if (c) shards.push(c);
  }
  const beacons = [];
  for (let i = 0; i < 2; i++) {
    const c = pick(pierCells, used);
    if (c) beacons.push(c);
  }
  return {
    name: 'Endless Harbour',
    tip: 'A seeded harbour: same seed, same fog. Collect the shards, reach the door.',
    beam0: Math.floor(rand() * 8), range: 15,
    grid: g.map((r) => r.join('')), shards, beacons,
  };
}

// Generate a harbour for `seed`, verified solvable by the same BFS the
// hint button uses, with an optimal length worth playing.
export function generateEndless(seed) {
  for (let attempt = 0; attempt < 200; attempt++) {
    const rand = rng((seed * 2654435761 + attempt * 40503) >>> 0);
    const def = genCandidate(rand);
    def.name = `Endless #${seed}`;
    const level = parseLevel(def);
    if (!level.start || !level.exit || level.shards.length < 2) continue;
    const sol = solve(level);
    if (sol && sol.steps >= 16 && sol.steps <= 70) {
      level.optimal = sol.steps;
      level.seed = seed;
      return level;
    }
  }
  // Deterministic fallback: the first handcrafted harbour, re-labelled.
  const level = parseLevel({ ...LEVELS[5], name: `Endless #${seed}` });
  level.optimal = solve(level).steps;
  level.seed = seed;
  return level;
}
