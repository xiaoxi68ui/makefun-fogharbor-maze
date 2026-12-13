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
    name: "First Light",
    tip: "Every step turns the beam 45 degrees. Planks rise only in the light \u2014 wait (Space) for your moment.",
    beam0: 3, range: 12,
    grid: [
      'L....#.....#',
      '.##..##.#*.#',
      'S...#pp##.##',
      '.##..pp.#.E#',
      '..#.#...#..#',
      '.#.##.#...##',
      '.#....#.#..#',
      '############',
    ],
    shards: [[9,1]], beacons: [[2,6]],
  },
  {
    name: "The Causeway",
    tip: "A plank causeway over the channel, then a winding pier maze. Ride the light east, loop back for the shard.",
    beam0: 4, range: 13,
    grid: [
      'L...#~~#....#',
      '.##.#~~#.#.*#',
      'S....pp..#..#',
      '.##.~~~~.#.E#',
      '...#~~~~....#',
      '.#.#~~~~#.###',
      '.#...~~.....#',
      '#############',
    ],
    shards: [[11,1]], beacons: [[2,6],[10,4]],
  },
  {
    name: "Tide Gate",
    tip: "Tide gates (teal) open only on even beam angles. Watch the dial under the lighthouse.",
    beam0: 0, range: 13,
    grid: [
      'L....#......##',
      '.##.###.##*.##',
      'S......g..#.##',
      '.###.##.##.E##',
      '....#...#...##',
      '.#.#..#...####',
      '.#..#........#',
      '##############',
    ],
    shards: [[10,1]], beacons: [[7,4]],
  },
  {
    name: "Two Gates, Two Tides",
    tip: "Teal gates open on even angles, amber gates on odd. They are never open together \u2014 plan the wait.",
    beam0: 1, range: 14,
    grid: [
      'L....#.......#',
      '.##..#..##.*.#',
      'S..#..g#..G#E#',
      '.##..#...#...#',
      '....#..#.#.#.#',
      '.#.#..#...#.##',
      '.#..#...#....#',
      '##############',
    ],
    shards: [[11,1]], beacons: [[9,6]],
  },
  {
    name: "The Fog Road",
    tip: "Some planks hide in the fog and only exist while the beam touches them. Trust the sweep.",
    beam0: 7, range: 13,
    grid: [
      'L....#......#',
      '.##..#f.##*##',
      'S..#..ff....#',
      '.##..#f..##E#',
      '....#..#.#..#',
      '.#.#..#.#..##',
      '.#..#....#..#',
      '#############',
    ],
    shards: [[10,1]], beacons: [[7,2]],
  },
  {
    name: "Lantern Row",
    tip: "Light every harbour beacon (amber lanterns) for the third star. Shards open the door.",
    beam0: 0, range: 14,
    grid: [
      'L....#.......#',
      '.##..#pp#.##*#',
      'S..#.#.#.#...#',
      '.##...#.pp.#E#',
      '....#.pp.#...#',
      '.#..##..#..###',
      '.#....#......#',
      '##############',
    ],
    shards: [[12,1],[6,4]], beacons: [[7,1],[10,2],[8,6]],
  },
  {
    name: "Something in the Fog",
    tip: "A fog beast patrols the east corridor, one tile per your step. If it catches you, you wake at the start.",
    beam0: 3, range: 13,
    grid: [
      'L....#......#',
      '.##..##.##*.#',
      'S....pp#....#',
      '.##..#...##E#',
      '....#..#.#..#',
      '.#.#..#.#..##',
      '.#..#....#..#',
      '#############',
    ],
    shards: [[10,1]], beacons: [[8,4]],
    beast: { path: [[8,2],[9,2],[10,2],[11,2]] },
  },
  {
    name: "Beast and Bridge",
    tip: "Time the bridges and the beast together. Waiting turns the beam \u2014 and moves the beast.",
    beam0: 5, range: 14,
    grid: [
      'L....#.......#',
      '.##..#ppp.##*#',
      'S..#.#.#.#...#',
      '.##...#.pp##E#',
      '....#ppp.#...#',
      '.#.##...#.#.##',
      '.#....#......#',
      '##############',
    ],
    shards: [[12,1],[6,4]], beacons: [[10,4]],
    beast: { path: [[10,4],[11,4],[12,4]] },
  },
  {
    name: "Twin Lights",
    tip: "A second lighthouse answers the first, its beam always opposite. Two sweeps, twice the road.",
    beam0: 0, range: 10,
    grid: [
      'L....#.......#',
      '.##..#ppp.##.#',
      'S..#.#.#.#..*#',
      '.##...#.pp#.##',
      '....#ppp.#...#',
      '.#..##..#..#E#',
      '.#....#...#..#',
      '..#.#....#...l',
      '##############',
    ],
    shards: [[12,2]], beacons: [[7,1],[7,7]],
  },
  {
    name: "Crossed Beams",
    tip: "Twin beams, tide gates, fog planks. Read the harbour like a clock.",
    beam0: 3, range: 10,
    grid: [
      'L....#.......#',
      '.##.##f#.##*.#',
      'S.....g#.pp#.#',
      '.###.#f...#..#',
      '....#..#.G..E#',
      '.#.#..#f#.#.##',
      '.#..#....#...l',
      '##############',
    ],
    shards: [[11,1],[8,3]], beacons: [[10,2],[8,6]],
  },
  {
    name: "The Long Channel",
    tip: "Three shards across the channel maze, and the beast knows the far pier well.",
    beam0: 4, range: 16,
    grid: [
      'L.....#........##',
      '.###..#ppp.###.##',
      'S...#.##.##.#.*##',
      '.###....#pp..#.##',
      '....##ppp..##.E##',
      '.#.#.#..##.g.#.##',
      '.#.....#..#..#.##',
      '..#.#......#....#',
      '#################',
    ],
    shards: [[14,2],[7,4],[12,6]], beacons: [[9,1],[13,7]],
    beast: { path: [[13,7],[14,7],[15,7]] },
  },
  {
    name: "Keeper's Night",
    tip: "Everything the fog has taught you, in one night. Bring the light home.",
    beam0: 7, range: 11,
    grid: [
      'L....#........#',
      '.##..#f#.###*.#',
      'S..#..g#.pp.#.#',
      '.##..#f....#..#',
      '....#..#.#G.#E#',
      '.#.#..#pp.#...#',
      '.#..#....#..#.l',
      '###############',
    ],
    shards: [[12,1],[8,3],[8,6]], beacons: [[10,2],[11,5]],
    beast: { path: [[11,5],[12,5],[13,5]] },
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
    cone: def.cone ?? 0.66, // beam half-angle, radians (~37.8 deg): a wide sweep
    // so a two-plank bridge stays up across the step that turns the beam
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

export function starBreakdown(s, optimal) {
  const lit = s.level.beacons.filter((_, i) => s.beaconMask & (1 << i)).length;
  const total = s.level.beacons.length;
  const allowance = optimal ? Math.max(4, Math.round(optimal * 0.25)) : 0;
  const routeStar = !!(optimal && s.steps <= optimal + allowance);
  const beaconStar = lit === total && s.hits === 0;
  const reasons = [];
  if (!routeStar) reasons.push(`ROUTE ${s.steps} vs ${optimal ?? '?'} OPTIMAL \u2192 \u22121\u2605`);
  if (lit < total) reasons.push(`BEACONS ${lit}/${total} \u2192 \u22121\u2605`);
  else if (s.hits > 0) reasons.push(`CAUGHT ${s.hits}x \u2192 \u22121\u2605`);
  return {
    stars: s.won ? 1 + (routeStar ? 1 : 0) + (beaconStar ? 1 : 0) : 0,
    routeStar, beaconStar, lit, total, allowance,
    label: reasons.length ? reasons.join(' \u00b7 ') : 'PERFECT ROUTE \u00b7 ALL BEACONS \u00b7 NO CATCH',
  };
}

export function starsFor(s, optimal) {
  return starBreakdown(s, optimal).stars;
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

// Route planner for staging readable mid-game frames (screenshots, demos):
// BFS over the full state (position x beam x shards x beacons x beast phase)
// for a real, replayable route that has every shard in hand, at least
// `minBeacons` beacons lit, and stops short of winning near the door.
// Returns the action list, or null when no such route exists.
export function planRoute(level, { minBeacons = 1, maxExtra = 16 } = {}) {
  const optimal = solve(level)?.steps ?? 40;
  const cycle = beastCycle(level);
  const start = newGame(level);
  const key = (s) => [s.x, s.y, s.a, s.shardMask, s.beaconMask, s.steps % cycle].join('|');
  const seen = new Map([[key(start), null]]);
  let frontier = [start];
  let best = null;
  const countBits = (n) => { let c = 0; while (n) { c += n & 1; n >>= 1; } return c; };
  for (let depth = 0; frontier.length && depth <= optimal + maxExtra; depth++) {
    const next = [];
    for (const s of frontier) {
      if (!s.won && shardsDone(s) && countBits(s.beaconMask) >= minBeacons) {
        const dist = Math.abs(s.x - level.exit[0]) + Math.abs(s.y - level.exit[1]);
        const beamBonus = (s.a === 0 || s.a === 1) ? 7 : (s.a === 2 || s.a === 7) ? 3 : 0;
        const score = countBits(s.beaconMask) * 8 + beamBonus - dist * 1.2 - depth * 0.35;
        if (!best || score > best.score) best = { score, key: key(s) };
      }
      for (const action of ACTION_NAMES) {
        const r = step(s, action);
        if (!r || r.state.won) continue;
        const k = key(r.state);
        if (seen.has(k)) continue;
        seen.set(k, { prev: key(s), action });
        next.push(r.state);
      }
    }
    frontier = next;
  }
  if (!best) return null;
  const actions = [];
  let cur = best.key;
  while (seen.get(cur)) { actions.unshift(seen.get(cur).action); cur = seen.get(cur).prev; }
  return actions;
}

// --- Keeper's tools + decision accounting -----------------------------------
// Three physical tools, drawn as objects in the harbour (not menu text):
// the gold chalk line on the stones, the ghost beam showing the next
// angle, and the red intent arrow over the beast. All three only read
// the BFS solver — they never change the rules, so every route they
// promise is a route the keeper can really walk.
export const TOOLS = [
  { id: 'chalk', name: 'Chalk Route', key: 'C', blurb: 'Gold line: next 8 optimal steps' },
  { id: 'preview', name: 'Beam Preview', key: 'B', blurb: 'Ghost beam: what rises next turn' },
  { id: 'intent', name: 'Beast Intent', key: 'V', blurb: 'Red arrow: where the beast steps next' },
];
export const CONTENT_STATS = {
  mazes: 12, endless: true, tools: TOOLS.length, stars: 36,
  titleLine: '12 mazes + endless · 3 keeper tools · 36 stars',
};

// Optimal route from a live state as board positions (keeper first),
// replayed through the real rules so teleports (beast catches) show true.
export function chalkRoute(s, maxSteps = 8) {
  const r = solve(s.level, s);
  if (!r) return null;
  const points = [[s.x, s.y]];
  let cur = s;
  for (const action of r.actions.slice(0, maxSteps)) {
    const next = step(cur, action);
    if (!next) break;
    cur = next.state;
    points.push([cur.x, cur.y]);
  }
  return { points, total: r.steps, nextAction: r.actions[0] ?? null };
}

// The numbers behind every decision, in one place: how far the door
// really is, what waiting costs, how much star budget is left, and
// where the beast steps next. The HUD prints these as big figures.
export function decisionStats(s, optimal = null) {
  const route = solve(s.level, s);
  const remaining = route ? route.steps : null;
  const waited = step(s, 'wait');
  const waitRoute = waited && !waited.state.won ? solve(s.level, waited.state) : null;
  const waitCost = remaining !== null && waitRoute ? (1 + waitRoute.steps) - remaining : null;
  const starBudget = optimal
    ? optimal + Math.max(4, Math.round(optimal * 0.25)) - s.steps
    : null;
  const beast = beastAt(s.level, s.steps);
  const beastNext = beastAt(s.level, s.steps + 1);
  return {
    remaining,
    nextAction: route && route.actions.length ? route.actions[0] : null,
    waitCost,
    starBudget,
    gatesNext: (s.a + 1) % 2 === 0 ? 'teal' : 'amber',
    beast,
    beastNext,
    beastDist: beast ? Math.abs(beast[0] - s.x) + Math.abs(beast[1] - s.y) : null,
    overBest: optimal ? s.steps - optimal : null,
    beamNext: (s.a + 1) % 8,
    gateOpensIn: 1, // parity flips every step: the shut colour opens next turn
    beastMovesHere: beastNext ? (beastNext[0] === s.x && beastNext[1] === s.y) : false,
    // Forecast line: what the NEXT turn changes, in plain figures.
    routeTotal: remaining === null ? null : s.steps + remaining,
    gatesPresent: s.level.tiles.some((row) => row.some((c) => c === 'g' || c === 'G')),
    beastAfterWaitDist: beastNext
      ? Math.abs(beastNext[0] - s.x) + Math.abs(beastNext[1] - s.y) : null,
    shardsLeft: s.level.shards.length - [...Array(s.level.shards.length)]
      .filter((_, i) => s.shardMask & (1 << i)).length,
  };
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
  const g = Array.from({ length: h }, () => Array(w).fill('#')); // rock maze, corridors carved below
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
    if (g[y][x] === '#') spine.push([x, y]);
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
      if (g[cy][cx] === '#') { g[cy][cx] = '.'; branches.push([cx, cy]); }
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
  // Flood a few rock pockets back into harbour water for silhouette
  // (both block movement; the maze corridors stay carved in stone).
  for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
    if (g[y][x] === '#' && rand() < 0.16) g[y][x] = '~';
  }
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
