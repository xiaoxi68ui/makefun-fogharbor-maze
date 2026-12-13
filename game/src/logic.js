// Fog Harbor Lighthouse: Tidal Maze — core rules, levels, solver, generator.
// Pure ES module: the browser game and the Node test-suite share this file.
//
// The keeper crosses a foggy harbour of stone piers and floating planks.
// Every action (a step, or waiting) rotates the lighthouse beam by 45°.
// Planks float up only while a beam lights them; fog planks are invisible
// until lit; tide gates open on alternate beam angles; a fog beast patrols
// some piers; late levels add a second, anti-phase lighthouse. The long
// campaign adds brass keys and locked doors, moon-gate portals, sliding
// drift stones, one-way currents, cracked piers that fall behind you,
// collectible light motes and tide-trial clocks. Collect every lens
// shard, then reach the lighthouse door.

export const ACTIONS = {
  N: [0, -1], S: [0, 1], E: [1, 0], W: [-1, 0], wait: [0, 0],
  anchor: [0, 0], lantern: [0, 0], whistle: [0, 0],
  prism: [0, 0], bell: [0, 0], hook: [0, 0],
};
export const TOOL_ACTIONS = ['anchor', 'lantern', 'whistle', 'prism', 'bell', 'hook'];
let solveCache = null; // campaign generation solves during module init
const staticHeuristicCache = new WeakMap(); // ditto: declared before LEVELS build
export const CURRENT_DIRS = { '>': [1, 0], '<': [-1, 0], '^': [0, -1], v: [0, 1] };
export const ACTION_NAMES = ['N', 'S', 'E', 'W', 'wait'];

// Corrupt-input guards: public helpers are called from save/menu/debug
// paths as well as the solver, so malformed levels/states must fail
// closed (null/false/zero) instead of throwing or looping forever.
const finiteInt = (v, fallback = 0) => Number.isFinite(v) ? Math.trunc(v) : fallback;
const clampInt = (v, lo, hi, fallback = lo) => Math.max(lo, Math.min(hi, finiteInt(v, fallback)));
const maskBits = (v) => {
  let n = Number.isFinite(v) ? Math.max(0, Math.trunc(v)) >>> 0 : 0;
  let c = 0;
  while (n) { c += n & 1; n >>>= 1; } // unsigned shift: negative masks cannot hang
  return c;
};
const isPair = (v) => Array.isArray(v) && Number.isFinite(v[0]) && Number.isFinite(v[1]);
const normAngle = (a) => ((finiteInt(a) % 8) + 8) % 8; // corrupt angles wrap, never go negative
const validatedLevels = new WeakSet(); // solver calls step() constantly
const validLevel = (level) => {
  if (!level || typeof level !== 'object') return false;
  if (validatedLevels.has(level)) return true;
  const ok = Array.isArray(level.tiles) && level.tiles.length > 0
    && level.tiles.every((row) => Array.isArray(row) && row.length > 0)
    && Number.isInteger(level.w) && Number.isInteger(level.h)
    && level.w > 0 && level.h > 0 && level.tiles.length >= level.h
    && level.tiles.slice(0, level.h).every((row) => row.length >= level.w)
    && isPair(level.start) && isPair(level.exit) && isPair(level.light)
    && Array.isArray(level.shards) && Array.isArray(level.beacons)
    // A hand-forged level missing its index maps / overlay lists must
    // fail closed here, not throw inside walkable/step/solve.
    && Array.isArray(level.portals) && Array.isArray(level.keys)
    && Array.isArray(level.doors) && Array.isArray(level.cracked)
    && Array.isArray(level.motes) && Array.isArray(level.movers)
    && level.doorIndex instanceof Map && level.crackedIndex instanceof Map;
  if (ok) validatedLevels.add(level);
  return ok;
};
const validState = (s) => validLevel(s?.level)
  && Number.isInteger(s.x) && Number.isInteger(s.y)
  && s.x >= 0 && s.y >= 0 && s.x < s.level.w && s.y < s.level.h;

// Beam angle index 0..7, 0 = east, increasing clockwise in grid space
// (x east, y south), one index per player action.
export function beamVector(a) {
  const t = ((Number.isFinite(a) ? a : 0) % 8) * Math.PI / 4;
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
//   k brass key   D locked door (spends a key, stays open)
//   o/O moon gates (paired portals)     > < ^ v one-way current tiles
//   x cracked pier (falls into the harbour after you leave it)
// shards / beacons / motes are overlays. beast.path is a ping-pong patrol.
// movers slide one tile per turn along a two-tile track and block entry.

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


// --- Campaign: 124 harbours in 10 acts --------------------------------------
// The first 24 harbours teach the beam, gates, fog, beast and twin lights.
// Acts III-X add one harbour system at a time, then combine them: brass
// keys, moon gates, drift stones, light motes, tide trials, beast country
// and twin moons. Every generated harbour is produced from a fixed seed
// and a fixed, offline-verified attempt: same maze on every machine, and
// the test suite re-solves all 124 with the state-space BFS (keys, doors,
// portals, currents, cracked piers and movers included in the state).
export const ACTS = [
  { name: 'Act I · First Harbours', range: [0, 12], focus: 'Beam, planks, gates, fog, beast, twin lights' },
  { name: 'Act II · The Outer Piers', range: [12, 24], focus: 'Longer piers and meaner fog' },
  { name: 'Act III · Brass Keys', range: [24, 36], focus: 'Keys, locked doors and first currents' },
  { name: 'Act IV · Moon Doors', range: [36, 48], focus: 'Paired moon-gate portals' },
  { name: 'Act V · Moving Stone', range: [48, 60], focus: 'Drift stones and cracked piers' },
  { name: "Act VI · Collector's Tide", range: [60, 72], focus: 'Light-mote collection routes' },
  { name: 'Act VII · Clockwork Fog', range: [72, 84], focus: 'Tide-trial clocks under pressure' },
  { name: 'Act VIII · Beast Country', range: [84, 96], focus: 'A beast on every pier' },
  { name: 'Act IX · Twin Moons', range: [96, 108], focus: 'Anti-phase beams, every system combined' },
  { name: "Act X · The Keeper's Reckoning", range: [108, 124], focus: 'The longest harbours, all systems at once' },
];
const EXTRA_SPECS = [
  ['Saltmarsh Steps', 101, 14, 10, {}],
  ['The Drowned Arcade', 202, 14, 10, { fog: 0.16 }],
  ['Gullwing Causeway', 303, 15, 10, { beast: true }],
  ['Amber Lock', 404, 15, 11, { gates: 0.12 }],
  ['The Widow\'s Pier', 505, 15, 11, { beast: true, fog: 0.14 }],
  ['Harbour of Bells', 606, 16, 11, { twin: true }],
  ['The Sunken Market', 707, 16, 11, { beast: true, gates: 0.10 }],
  ['Vortex Channel', 808, 16, 12, { fog: 0.18 }],
  ['The Cartographer\'s Error', 909, 17, 12, { beast: true }],
  ['Two Moons Rising', 1111, 17, 12, { twin: true, gates: 0.10 }],
  ['The Beast\'s Ledger', 1212, 18, 12, { beast: true, fog: 0.15 }],
  ['Dawn Watch', 1313, 18, 12, { twin: true, beast: true, gates: 0.10 }],
];
// Offline-verified generator attempts for levels 25-124 (one per harbour).
// Each was accepted only after BFS proved it solvable with its act's new
// mechanic present and reachable; see tests/run.mjs section 25.
const CAMPAIGN_ATTEMPTS = [
  2, 0, 0, 0, 3, 4, 0, 3, 0, 1, 2, 5,
  0, 2, 0, 0, 0, 0, 0, 0, 2, 1, 4, 1,
  3, 0, 6, 0, 1, 0, 0, 1, 2, 4, 0, 1,
  0, 1, 3, 0, 0, 1, 0, 0, 8, 1, 0, 0,
  0, 2, 0, 0, 1, 0, 0, 0, 0, 1, 1, 0,
  0, 0, 2, 3, 2, 0, 1, 3, 0, 0, 6, 2,
  0, 0, 0, 0, 3, 1, 0, 1, 0, 5, 1, 0,
  34, 13, 1, 11, 24, 23, 12, 3, 16, 42, 50, 17,
  19, 38, 47, 16,
];
const NAME_A = ['Brass', 'Moonlit', 'Salt', 'Amber', 'Velvet', 'Iron', 'Pearl',
  'Storm', 'Quiet', 'Copper', 'Silver', 'Lantern', 'Fogbound', 'Tidal',
  'Gull', 'Anchor', 'Prism', 'Drift', 'Echo', 'Dawn'];
const NAME_B = ['Keyway', 'Moon Gate', 'Ledger', 'Causeway', 'Arcade', 'Steps',
  'Channel', 'Market', 'Pier', 'Stair', 'Vault', 'Crossing', 'Harbour',
  'Watch', 'Gatehouse', 'Spur', 'Landing', 'Reach', 'Lock', 'Quay'];
const MECHANIC_TIPS = {
  key: 'Find the brass key before the locked door — the detour is the puzzle.',
  portal: 'Moon gates come in pairs: step in here, step out across the harbour.',
  mover: 'Drift stones slide one tile per turn and block the track. Time the gap.',
  cracked: 'Cracked piers fall behind you. Cross once, and mean it.',
  motes: "Collector's tide: gather every light mote for the collector bonus.",
  trial: 'Tide trial: the clock is tight. Route Math first, heroics second.',
  current: 'Currents carry you one extra tile. Ride them, do not fight them.',
  beast: 'The beast patrols here. Whistle it still or route around its beat.',
  twin: 'Twin beams sweep in anti-phase. Two roads rise at once.',
  plain: 'Read the dead-end odds before you commit to a corridor.',
};
export function campaignSpecs() {
  const specs = [];
  for (let act = 2; act < 10; act++) {
    const [from, to] = ACTS[act].range;
    for (let i = from; i < to; i++) {
      const local = i - from;
      const opts = { fog: 0.10 + act * 0.008, gates: 0.07 + (local % 3) * 0.02,
        shards: act >= 7 && act < 9 && local % 3 === 2 ? 4 : 3, beacons: local % 4 === 3 ? 3 : 2 };
      let primary = 'plain';
      if (act === 2) {
        opts.keyDoor = true; primary = 'key';
        if (local % 3 === 1) opts.currents = 3;
        if (local % 4 === 3) opts.beast = true;
      } else if (act === 3) {
        opts.portal = true; primary = 'portal';
        if (local % 2 === 0) opts.keyDoor = true;
        if (local % 3 === 1) opts.currents = 3;
        if (local % 3 === 2) opts.beast = true;
        if (local === 11) opts.twin = true;
      } else if (act === 4) {
        opts.movers = local % 3 === 2 ? 2 : 1; primary = 'mover';
        if (local % 2 === 0) { opts.cracked = 3; if (local % 4 === 2) primary = 'cracked'; }
        if (local % 3 === 0) opts.keyDoor = true;
        if (local % 4 === 1) opts.portal = true;
        if (local % 3 === 2) opts.beast = true;
      } else if (act === 5) {
        opts.motes = 5 + (local % 3); primary = 'motes';
        if (local % 2 === 0) opts.currents = 3;
        if (local % 3 === 0) opts.portal = true;
        if (local % 4 === 1) opts.keyDoor = true;
        if (local % 3 === 2) opts.cracked = 3;
        if (local % 4 === 3) opts.beast = true;
      } else if (act === 6) {
        opts.trial = true; primary = 'trial'; opts.gates = 0.13;
        if (local % 2 === 0) opts.movers = 1;
        if (local % 3 === 0) opts.beast = true;
        if (local % 3 === 1) opts.currents = 3;
        if (local % 2 === 1) opts.motes = 5;
        if (local % 4 === 2) opts.keyDoor = true;
      } else if (act === 7) {
        opts.beast = true; opts.fog = 0.16; primary = 'beast';
        if (local % 2 === 0) opts.portal = true;
        if (local % 3 === 0) opts.keyDoor = true;
        if (local % 3 === 1) opts.movers = 1;
        if (local % 4 === 2) opts.cracked = 3;
        if (local % 4 === 3) opts.currents = 3;
      } else if (act === 8) {
        opts.twin = true; primary = 'twin';
        if (local % 2 === 0) opts.keyDoor = true;
        if (local % 3 !== 1) opts.portal = true;
        if (local % 3 === 0) opts.movers = 1;
        if (local % 4 === 1) opts.motes = 6;
        if (local % 4 === 3) opts.beast = true;
        if (local % 5 === 2) opts.cracked = 3;
      } else {
        opts.keyDoor = true; opts.portal = true; opts.movers = 1;
        opts.motes = 5; opts.currents = 2; opts.cracked = 2;
        opts.beast = local % 2 === 0; opts.twin = local % 3 !== 1;
        opts.trial = local % 3 === 0; opts.fog = 0.17; opts.gates = 0.12;
        primary = ['key', 'portal', 'mover', 'motes', 'trial', 'beast', 'twin'][local % 7];
        if (primary === 'trial' && !opts.trial) primary = 'motes';
        if (primary === 'beast' && !opts.beast) primary = 'portal';
        if (primary === 'twin' && !opts.twin) primary = 'key';
      }
      const w = Math.min(20, 14 + act - 2 + (local % 3));
      const h = Math.min(13, 10 + Math.floor((act - 2) / 2) + (local % 2));
      const name = `${NAME_A[i % NAME_A.length]} ${NAME_B[Math.floor(i / NAME_A.length) % NAME_B.length]}`;
      specs.push({ name, seed: 5000 + i * 137, w, h, opts, primary,
        attempt: CAMPAIGN_ATTEMPTS[i - 24] || 0 });
    }
  }
  return specs;
}
function campaignExtra() {
  const outer = EXTRA_SPECS.map(([name, seed, w, h, opts]) => {
    for (let attempt = 0; attempt < 400; attempt++) {
      const rand = rng((seed * 2654435761 + attempt * 40503) >>> 0);
      const def = genCandidate(rand, { w, h, ...opts });
      def.name = name;
      def.tip = 'Act II: longer piers, meaner fog. Route Math is your friend — read the dead-end odds.';
      def.range = Math.max(w, h) + 2;
      const level = parseLevel(def);
      if (!level.start || !level.exit || level.shards.length < 2 || !level.beacons.length) continue;
      if (opts.beast && !level.beast) continue;
      if (opts.twin && !level.light2) continue;
      let dead = 0, walls = 0;
      for (let y = 0; y < level.h; y++) for (let x = 0; x < level.w; x++) {
        if (level.tiles[y][x] === '#') walls++;
        if (level.tiles[y][x] !== '.') continue;
        let n = 0;
        for (const [dx, dy] of [[1,0],[-1,0],[0,1],[0,-1]]) {
          const c = level.tiles[y + dy]?.[x + dx];
          if (c && c !== '#' && c !== '~') n++;
        }
        if (n === 1) dead++;
      }
      if (dead < 4 || walls / (level.w * level.h) < 0.34) continue;
      const sol = solve(level);
      if (sol && sol.steps >= 20 && sol.steps <= 80) return def;
    }
    return { ...LEVELS[0], name };
  });
  const longCampaign = campaignSpecs().map(({ name, seed, w, h, opts, primary, attempt }) => {
    const rand = rng((seed * 2654435761 + attempt * 40503) >>> 0);
    const def = genCandidate(rand, { w, h, ...opts });
    def.name = name;
    def.tip = MECHANIC_TIPS[primary];
    def.range = Math.max(w, h) + 2;
    def.primary = primary;
    return def;
  });
  return [...outer, ...longCampaign];
}
LEVELS.push(...campaignExtra());
LEVELS.forEach((lv, i) => {
  lv.act = ACTS.findIndex((act) => i >= act.range[0] && i < act.range[1]);
  lv.actName = ACTS[lv.act].name;
  // Real floor structure: 31 floors x 4 harbours = 124. Each act is
  // exactly three floors (the final act four), so floor, act and level
  // numbering can never disagree.
  lv.floor = Math.floor(i / 4);
  lv.chamber = (i % 4) + 1;
});
export const FLOOR_NAMES = [
  'First Landing', 'Gatehouse', 'Fog Stair', 'Outer Pier', 'Bell Landing',
  'Dawn Gallery', 'Brass Vault', 'Key Gallery', 'Locksmith Row',
  'Moon Landing', 'Portal Gallery', 'Silver Crossing', 'Drift Gallery',
  'Stone Track', 'Cracked Landing', 'Mote Gallery', 'Collector Stair',
  'Jar Landing', 'Clock Gallery', 'Trial Stair', 'Fog Clock',
  'Beast Landing', 'Patrol Gallery', 'Ledger Stair', 'Twin Landing',
  'Moon Gallery', 'Prism Stair', 'Reckoning Landing', 'Iron Gallery',
  'Final Stair', 'Dawn Watch',
];
export const FLOORS = FLOOR_NAMES.map((name, floor) => {
  const range = [floor * 4, floor * 4 + 4];
  const act = LEVELS[range[0]].act;
  const mechanics = [...new Set(LEVELS.slice(range[0], range[1])
    .map((lv) => lv.primary || (lv.beast ? 'beast' : lv.light2 ? 'twin' : 'plain')))];
  return { floor, name, range, act, actName: ACTS[act].name,
    focus: ACTS[act].focus, mechanics };
});
LEVELS.forEach((lv) => { lv.floorName = FLOORS[lv.floor].name; });

// --- Parsing -----------------------------------------------------------------

export function parseLevel(def) {
  // Corrupt definitions fail closed instead of throwing on .grid/.length:
  // a level with no readable grid rows is not a level at all.
  if (!def || typeof def !== 'object' || Array.isArray(def)
    || !Array.isArray(def.grid) || !def.grid.length
    || !def.grid.every((r) => typeof r === 'string' && r.length)) return null;
  const h = def.grid.length;
  const w = Math.max(...def.grid.map((r) => r.length));
  const tiles = [];
  const keys = [], doors = [], cracked = [];
  let start = null, exit = null, light = null, light2 = null;
  let portalA = null, portalB = null;
  for (let y = 0; y < h; y++) {
    const row = [];
    for (let x = 0; x < w; x++) {
      let c = def.grid[y][x] || '#';
      if (c === 'S') { start = [x, y]; c = '.'; }
      else if (c === 'E') { exit = [x, y]; c = '.'; }
      else if (c === 'L') { light = [x, y]; }
      else if (c === 'l') { light2 = [x, y]; }
      else if (c === 'b' || c === '*') { c = '.'; }
      else if (c === 'k') keys.push([x, y]);
      else if (c === 'D') doors.push([x, y]);
      else if (c === 'x') cracked.push([x, y]);
      else if (c === 'o') portalA = [x, y];
      else if (c === 'O') portalB = [x, y];
      row.push(c);
    }
    tiles.push(row);
  }
  // Overlay lists are sanitized to real coordinate pairs: a corrupt
  // shard/beacon/mote/mover entry must not crash collect/render paths.
  const pairs = (v) => Array.isArray(v) ? v.filter(isPair) : [];
  const movers = (Array.isArray(def.movers) ? def.movers : [])
    .filter((m) => Array.isArray(m?.path) && m.path.length >= 2 && m.path.every(isPair));
  return {
    ...def, w, h, tiles, start, exit, light, light2,
    keys, doors, cracked,
    portals: portalA && portalB ? [portalA, portalB] : [],
    motes: pairs(def.motes), movers,
    doorIndex: new Map(doors.map((c, i) => [c.join(','), i])),
    crackedIndex: new Map(cracked.map((c, i) => [c.join(','), i])),
    moverBlocked: [0, 1].map((phase) => new Set(
      movers.map((m, i) => m.path[((phase + finiteInt(m.offset) + i) % 2 + 2) % 2].join(',')))),
    shards: pairs(def.shards), beacons: pairs(def.beacons),
    cone: Number.isFinite(def.cone) ? def.cone : 0.66, // beam half-angle, radians (~37.8 deg): a wide sweep
    // so a two-plank bridge stays up across the step that turns the beam
  };
}

export const PARSED_LEVELS = LEVELS.map(parseLevel);


// --- Beam / walkability ------------------------------------------------------

// Is tile (x,y) inside a beam when the main beam angle index is `a`?
export function isLit(level, x, y, a) {
  if (!validLevel(level) || !Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(a)) return false;
  const check = (lx, ly, ang) => {
    const dx = x - lx, dy = y - ly;
    const dist = Math.hypot(dx, dy);
    if (dist > level.range) return false;
    if (dist < 0.6) return true;
    return angleDiff(Math.atan2(dy, dx), ang * Math.PI / 4) <= level.cone;
  };
  if (check(level.light[0], level.light[1], a)) return true;
  return !!(isPair(level.light2) && check(level.light2[0], level.light2[1], (a + 4) % 8));
}

export function moverCells(level, phase = 0) {
  if (!validLevel(level) || !Array.isArray(level.movers)) return [];
  const ph = finiteInt(phase);
  return level.movers
    .filter((m) => Array.isArray(m?.path) && m.path.length && m.path.every(isPair))
    .map((m, i) => m.path[((ph + finiteInt(m.offset) + i) % 2 + 2) % 2]);
}
export function keysHeld(s) {
  if (!s || typeof s !== 'object') return 0;
  return Math.max(0, maskBits(s.keyMask) - maskBits(s.openedMask));
}
export function walkable(level, x, y, a, from = null) {
  if (!validLevel(level) || !Number.isInteger(x) || !Number.isInteger(y) || !Number.isFinite(a)
    || x < 0 || y < 0 || x >= level.w || y >= level.h) return false;
  const c = level.tiles[y][x];
  // A drift stone on its track blocks entry this turn.
  if (from && level.moverBlocked?.[finiteInt(from.moverPhase) & 1]?.has(x + ',' + y)) return false;
  if (c === '.' || c === 'k' || c === 'o' || c === 'O' || Object.hasOwn(CURRENT_DIRS, c)) return true;
  if (c === 'x') {
    if (!from) return true;
    const i = level.crackedIndex?.get(x + ',' + y) ?? -1;
    return i < 0 || !(finiteInt(from.crackedMask) & (1 << i));
  }
  if (c === 'D') {
    if (!from) return false;
    const i = level.doorIndex?.get(x + ',' + y) ?? -1;
    return (i >= 0 && !!(finiteInt(from.openedMask) & (1 << i))) || keysHeld(from) > 0;
  }
  if (c === 'p' || c === 'f') {
    if (isLit(level, x, y, a)) return true;
    // Fog Lantern: planks within two tiles of the keeper stay up.
    return !!(from && Number.isFinite(from.x) && Number.isFinite(from.y) && from.lanternTurns > 0 &&
      Math.abs(x - from.x) + Math.abs(y - from.y) <= 2);
  }
  if (c === 'g') return normAngle(a) % 2 === 0;
  if (c === 'G') return normAngle(a) % 2 === 1;
  return false;
}

// Beast tile after `steps` player actions (ping-pong along its path).
export function beastAt(level, steps) {
  if (!validLevel(level) || !Array.isArray(level.beast?.path) || !level.beast.path.length
    || !level.beast.path.every(isPair)) return null;
  const path = level.beast.path;
  if (path.length === 1) return path[0];
  const cycle = 2 * (path.length - 1);
  const st = Number.isFinite(steps) ? Math.max(0, Math.trunc(steps)) : 0;
  let i = st % cycle;
  if (i >= path.length) i = cycle - i;
  return path[i];
}

export function beastCycle(level) {
  if (!validLevel(level) || !Array.isArray(level.beast?.path) || level.beast.path.length < 2) return 1;
  return 2 * (level.beast.path.length - 1);
}

export function beastAtState(s) {
  if (!validState(s)) return null;
  return beastAt(s.level, finiteInt(s.steps) + finiteInt(s.beastOffset));
}

// --- Game state --------------------------------------------------------------

export function newGame(level, mods = {}) {
  if (!validLevel(level)) return null;
  if (!mods || typeof mods !== 'object' || Array.isArray(mods)) mods = {};
  const charge = (v) => 2 + clampInt(v, 0, 99, 0);
  const s = {
    level, x: level.start[0], y: level.start[1],
    a: ((finiteInt(level.beam0) % 8) + 8) % 8, steps: 0, hits: 0,
    shardMask: 0, beaconMask: 0, keyMask: 0, openedMask: 0,
    moteMask: 0, crackedMask: 0, moverPhase: 0, won: false,
    explored: new Set(),
    charges: {
      anchor: charge(mods.anchor),
      lantern: charge(mods.lantern),
      whistle: charge(mods.whistle),
      prism: charge(mods.prism),
      bell: charge(mods.bell),
      hook: charge(mods.hook),
    },
    anchored: false, lanternTurns: 0, freezeTurns: 0, beastOffset: 0,
    scoreMult: Number.isFinite(mods.scoreMult) && mods.scoreMult > 0 ? Math.min(10, mods.scoreMult) : 1,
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
  (s.level.keys || []).forEach(([x, y], i) => {
    if (x === s.x && y === s.y && !(s.keyMask & (1 << i))) {
      s.keyMask |= 1 << i; events.push({ type: 'key', x, y, i });
    }
  });
  (s.level.motes || []).forEach(([x, y], i) => {
    if (x === s.x && y === s.y && !(s.moteMask & (1 << i))) {
      s.moteMask |= 1 << i; events.push({ type: 'mote', x, y, i });
    }
  });
}

export function shardsDone(s) {
  return validState(s) && finiteInt(s.shardMask) === (1 << s.level.shards.length) - 1;
}
export function motesDone(s) {
  if (!validState(s)) return false;
  const motes = Array.isArray(s.level.motes) ? s.level.motes : [];
  return !motes.length || finiteInt(s.moteMask) === (1 << motes.length) - 1;
}

// Moon Hook target: nearest beacon within five tiles with footing up
// right now (lit or not — grappling to a lit beacon is still a move).
// One definition for step() and the HUD button, so the button can
// never disagree with the rule about whether the hook would fizzle.
export function hookTargetFor(s) {
  if (!validState(s)) return null;
  let best = Infinity, target = null;
  for (const [bx, by] of s.level.beacons) {
    const d = Math.abs(bx - s.x) + Math.abs(by - s.y);
    // Never grapple onto a sunk plank: the beacon post may stand in
    // the water, but the keeper needs footing that is up right now.
    if (d > 0 && d <= 5 && d < best && walkable(s.level, bx, by, s.a, s)) {
      best = d; target = [bx, by];
    }
  }
  return target;
}

// Apply one action. Returns {state, events} or null when the move is blocked
// (bumping into rock/water/sunk plank costs nothing and does not turn the beam).
// Landing effects resolve in harbour order: locked door spends a key,
// collectibles are gathered, currents carry, moon gates teleport, and a
// cracked pier falls once the keeper has left it.
export function step(s, action, light = false) {
  // hasOwn, not truthiness: '__proto__'/'constructor'/'toString' resolve
  // through Object.prototype and would crash the destructure below.
  if (!validState(s) || s.won || !Object.hasOwn(ACTIONS, action)) return null;
  const [dx, dy] = ACTIONS[action];
  let nx = s.x + dx, ny = s.y + dy;
  const isTool = TOOL_ACTIONS.includes(action);
  if (isTool && !(s.charges && Number.isFinite(s.charges[action]) && s.charges[action] > 0)) return null;
  if (action === 'anchor' && s.anchored) return null; // already held: do not burn a charge
  // No-target tools must not burn a charge (or a step, or the beam):
  // 73 harbours have no beast to whistle at, 50 have nothing to freeze.
  if (action === 'whistle' && !s.level.beast) return null;
  if (action === 'bell' && !s.level.beast && !(s.level.movers || []).length) return null;
  if (!isTool && action !== 'wait' && !walkable(s.level, nx, ny, s.a, s)) return null;
  // Moon Hook: grapple to the nearest beacon within five tiles.
  if (action === 'hook') {
    const hookTarget = hookTargetFor(s);
    if (!hookTarget) return null;
    [nx, ny] = hookTarget;
  }
  const frozen = action === 'bell' || clampInt(s.freezeTurns, 0, 99, 0) > 0;
  const ns = {
    ...s, x: nx, y: ny, steps: clampInt(s.steps, 0, 1000000, 0) + 1,
    hits: clampInt(s.hits, 0, 1000000, 0),
    shardMask: Math.max(0, finiteInt(s.shardMask)), beaconMask: Math.max(0, finiteInt(s.beaconMask)),
    keyMask: Math.max(0, finiteInt(s.keyMask)), openedMask: Math.max(0, finiteInt(s.openedMask)),
    moteMask: Math.max(0, finiteInt(s.moteMask)), crackedMask: Math.max(0, finiteInt(s.crackedMask)),
    // Tide Anchor holds the beam; Prism turns it back one index instead.
    a: action === 'prism' ? normAngle(finiteInt(s.a) - 1)
      : action === 'anchor' || s.anchored ? normAngle(s.a) : normAngle(finiteInt(s.a) + 1),
    anchored: action === 'anchor' ? true : false,
    lanternTurns: action === 'lantern' ? 4 : Math.max(0, clampInt(s.lanternTurns, 0, 99, 0) - 1),
    freezeTurns: action === 'bell' ? 3 : Math.max(0, clampInt(s.freezeTurns, 0, 99, 0) - 1),
    // Whistle / Stillwater Bell: the beast misses its step this tick.
    beastOffset: clampInt(s.beastOffset, -1000000, 1000000, 0) - (action === 'whistle' || frozen ? 1 : 0),
    moverPhase: finiteInt(s.moverPhase) & 1,
    charges: light ? s.charges : { ...(s.charges || {}) },
    explored: light && s.explored instanceof Set ? s.explored : new Set(s.explored instanceof Set ? s.explored : []),
  };
  if (isTool) { if (light) ns.charges = { ...s.charges }; ns.charges[action]--; }
  const events = light ? [] : [{ type: isTool ? action : action === 'wait' ? 'wait' : 'move',
    from: [s.x, s.y], to: [nx, ny] }];
  const visited = [];
  const land = () => {
    visited.push([ns.x, ns.y]);
    const c = s.level.tiles[ns.y][ns.x];
    if (c === 'D') {
      const i = s.level.doorIndex?.get(ns.x + ',' + ns.y) ?? -1;
      if (i >= 0 && !(ns.openedMask & (1 << i))) {
        ns.openedMask |= 1 << i;
        events.push({ type: 'door', x: ns.x, y: ns.y, i });
      }
    }
    collectAt(ns, events);
    if (!light) markExplored(ns);
  };
  land();
  // Currents and portals chain, but never loop forever.
  const seenLandings = new Set([ns.x + ',' + ns.y]);
  for (let guard = 0; guard < 8; guard++) {
    const c = s.level.tiles[ns.y][ns.x];
    if (Object.hasOwn(CURRENT_DIRS, c)) {
      const [cx, cy] = CURRENT_DIRS[c];
      const tx = ns.x + cx, ty = ns.y + cy;
      // The current carries only onto footing that is up right now.
      if (!walkable(s.level, tx, ty, s.a, { ...ns, x: ns.x, y: ns.y })) break;
      events.push({ type: 'current', from: [ns.x, ns.y], to: [tx, ty], dir: c });
      ns.x = tx; ns.y = ty; land();
    } else if ((c === 'o' || c === 'O') && s.level.portals?.length === 2) {
      const [a, b] = s.level.portals;
      const dest = (ns.x === a[0] && ns.y === a[1]) ? b : a;
      if (seenLandings.has(dest.join(','))) break;
      events.push({ type: 'portal', from: [ns.x, ns.y], to: [...dest] });
      ns.x = dest[0]; ns.y = dest[1]; land();
    } else break;
    if (seenLandings.has(ns.x + ',' + ns.y) &&
        !Object.hasOwn(CURRENT_DIRS, s.level.tiles[ns.y][ns.x])) break;
    seenLandings.add(ns.x + ',' + ns.y);
  }
  // Cracked piers fall after the keeper leaves them — including a
  // current/portal chain that leaves and lands back on the same pier
  // in one turn, and any cracked pier the chain merely passes through.
  // Waiting or using a tool in place does not break it. The beast-catch
  // teleport home (below) also counts as leaving, so it is folded in
  // after the catch resolves.
  const breakCrackedAt = (bx, by) => {
    if (s.level.tiles[by]?.[bx] !== 'x') return;
    const i = s.level.crackedIndex?.get(bx + ',' + by) ?? -1;
    if (i >= 0 && !(ns.crackedMask & (1 << i))) {
      ns.crackedMask |= 1 << i;
      events.push({ type: 'cracked', x: bx, y: by, i });
    }
  };
  const pathTiles = [[s.x, s.y], ...visited];
  for (let i = 0; i + 1 < pathTiles.length; i++) {
    const [ax, ay] = pathTiles[i], [bx, by] = pathTiles[i + 1];
    if (ax !== bx || ay !== by) breakCrackedAt(ax, ay);
  }
  // Drift stones slide unless frozen or the keeper stands on the landing
  // cell — then the stone waits, which is itself a timing tool.
  if ((s.level.movers || []).length && !frozen) {
    const nextPhase = (finiteInt(s.moverPhase) & 1) ^ 1;
    const blocked = moverCells(s.level, nextPhase)
      .some(([mx, my]) => mx === ns.x && my === ns.y);
    if (!blocked) {
      ns.moverPhase = nextPhase;
      events.push({ type: 'mover', phase: nextPhase });
    } else {
      events.push({ type: 'moverHeld', x: ns.x, y: ns.y });
    }
  }
  // Fog beast moves with the same tick; a catch sends the keeper home
  // (collectibles stay collected, the beam keeps its new angle).
  const beast = beastAtState(ns);
  if (beast) {
    const prev = beastAtState(s);
    const caught = (beast[0] === ns.x && beast[1] === ns.y) ||
      (prev[0] === ns.x && prev[1] === ns.y && beast[0] === s.x && beast[1] === s.y);
    if (caught) {
      const cx = ns.x, cy = ns.y;
      ns.x = s.level.start[0]; ns.y = s.level.start[1]; ns.hits = clampInt(s.hits, 0, 1000000, 0) + 1;
      events.push({ type: 'caught', x: cx, y: cy });
      // Teleporting home still leaves the pier he was caught on.
      if (cx !== ns.x || cy !== ns.y) breakCrackedAt(cx, cy);
    }
  }
  if (!light) markExplored(ns);
  if (ns.x === s.level.exit[0] && ns.y === s.level.exit[1] && shardsDone(ns)) {
    ns.won = true;
    events.push({ type: 'win' });
  }
  void visited;
  return { state: ns, events };
}

export function starBreakdown(s, optimal) {
  if (!validState(s)) return { stars: 0, routeStar: false, beaconStar: false, lit: 0, total: 0, allowance: 0, motes: 0, motesTotal: 0, collector: false, label: '' };
  const lit = s.level.beacons.filter((_, i) => s.beaconMask & (1 << i)).length;
  const total = s.level.beacons.length;
  optimal = Number.isFinite(optimal) && optimal > 0 ? Math.trunc(optimal) : null;
  const allowance = optimal ? Math.max(4, Math.round(optimal * 0.25)) : 0;
  const routeStar = !!(optimal && clampInt(s.steps, 0, 1000000, 0) <= optimal + allowance);
  const beaconStar = lit === total && clampInt(s.hits, 0, 1000000, 0) === 0;
  const reasons = [];
  if (!routeStar) reasons.push(`ROUTE ${clampInt(s.steps, 0, 1000000, 0)} vs ${optimal ?? '?'} OPTIMAL \u2192 \u22121\u2605`);
  else if (lit < total || clampInt(s.hits, 0, 1000000, 0) > 0)
    reasons.push(`ROUTE ${clampInt(s.steps, 0, 1000000, 0)}/${optimal} \u00b7 ROUTE STAR KEPT`);
  if (lit < total) reasons.push(`BEACONS ${lit}/${total} \u00b7 3RD STAR NEEDS ALL ${total} \u2192 \u22121\u2605`);
  else if (clampInt(s.hits, 0, 1000000, 0) > 0) reasons.push(`CAUGHT ${clampInt(s.hits, 0, 1000000, 0)}x \u2192 \u22121\u2605`);
  const motesTotal = (s.level.motes || []).length;
  const motes = motesTotal
    ? [...Array(motesTotal)].filter((_, i) => s.moteMask & (1 << i)).length : 0;
  const collector = motesTotal > 0 && motes === motesTotal;
  if (motesTotal) reasons.push(collector ? 'ALL MOTES \u00b7 COLLECTOR' : `MOTES ${motes}/${motesTotal}`);
  return {
    stars: s.won ? 1 + (routeStar ? 1 : 0) + (beaconStar ? 1 : 0) : 0,
    routeStar, beaconStar, lit, total, allowance, motes, motesTotal, collector,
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
export function parTimeFor(optimal, level = null) {
  if (!Number.isFinite(optimal) || optimal <= 0) return level?.trial ? 75 : 120;
  if (level?.trial) return Math.min(180, Math.max(45, Math.round(optimal * 2.4)));
  return Math.min(300, Math.max(90, Math.round(optimal * 5)));
}

export function timeState(elapsed, par) {
  par = Number.isFinite(par) && par > 0 ? par : 120;
  elapsed = Number.isFinite(elapsed) ? Math.max(0, elapsed) : 0;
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

// Static (beam-blind) distance to the door through every shard, by
// reverse BFS over (tile, shardMask). Edges mirror one real action's
// possible landings: a step onto a current/portal chain (each chain
// landing is an edge, with the shards collected along the way), and a
// beast catch sending the keeper home from any patrol tile. Timing,
// locks and stones are ignored, so distances only underestimate.
function staticHeuristic(level) {
  let cached = staticHeuristicCache.get(level);
  if (!cached) {
    const { w, h } = level;
    const passable = (x, y) => x >= 0 && y >= 0 && x < w && y < h
      && !'#~Ll'.includes(level.tiles[y][x]);
    const shardBit = new Map(level.shards.map(([x, y], i) => [y * w + x, 1 << i]));
    const beastTiles = new Set((level.beast?.path || []).map(([x, y]) => y * w + x));
    const startPos = level.start[1] * w + level.start[0];
    // Reverse adjacency: rev[q] = [[p, collectedBits], ...]
    const rev = Array.from({ length: w * h }, () => []);
    const addEdge = (p, q, bits) => rev[q].push([p, bits]);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      if (!passable(x, y)) continue;
      const p = y * w + x;
      if (beastTiles.has(p)) addEdge(p, startPos, 0); // wait here, get caught home
      // Waiting ON a current/moon gate still chains: the wait action
      // lands, collects, then the current carries / gate teleports.
      // Missing these edges overestimated portal harbours (117/120).
      if (Object.hasOwn(CURRENT_DIRS, level.tiles[y][x])
        || level.tiles[y][x] === 'o' || level.tiles[y][x] === 'O') {
        let cx = x, cy = y, bits = shardBit.get(p) || 0;
        const seenChain = new Set([p]);
        for (let guard = 0; guard < 9; guard++) {
          const c = level.tiles[cy][cx];
          let nx = null, ny = null;
          if (Object.hasOwn(CURRENT_DIRS, c)) {
            [nx, ny] = [cx + CURRENT_DIRS[c][0], cy + CURRENT_DIRS[c][1]];
            if (!passable(nx, ny)) break;
          } else if ((c === 'o' || c === 'O') && level.portals?.length === 2) {
            const [pa, pb] = level.portals;
            [nx, ny] = (cx === pa[0] && cy === pa[1]) ? pb : pa;
            if (seenChain.has(ny * w + nx)) break;
          } else break;
          cx = nx; cy = ny;
          const q = cy * w + cx;
          bits |= shardBit.get(q) || 0;
          addEdge(p, q, bits);
          if (beastTiles.has(q)) addEdge(p, startPos, bits);
          seenChain.add(q);
        }
      }
      for (const [dx, dy] of [[0, -1], [0, 1], [1, 0], [-1, 0]]) {
        let cx = x + dx, cy = y + dy;
        if (!passable(cx, cy)) continue;
        // Follow the current/portal chain, edge to every landing.
        let bits = 0;
        const seenChain = new Set();
        for (let guard = 0; guard < 9; guard++) {
          const q = cy * w + cx;
          bits |= shardBit.get(q) || 0;
          addEdge(p, q, bits);
          if (beastTiles.has(q)) addEdge(p, startPos, bits); // caught on landing
          const c = level.tiles[cy][cx];
          let nx = null, ny = null;
          if (Object.hasOwn(CURRENT_DIRS, c)) {
            [nx, ny] = [cx + CURRENT_DIRS[c][0], cy + CURRENT_DIRS[c][1]];
            if (!passable(nx, ny)) break;
          } else if ((c === 'o' || c === 'O') && level.portals?.length === 2) {
            const [a, b] = level.portals;
            [nx, ny] = (cx === a[0] && cy === a[1]) ? b : a;
            if (seenChain.has(ny * w + nx)) break;
          } else break;
          seenChain.add(q);
          cx = nx; cy = ny;
        }
      }
    }
    const full = (1 << level.shards.length) - 1;
    const dist = new Int32Array(w * h * 16).fill(-1);
    const queue = [level.exit[1] * w + level.exit[0], full];
    dist[queue[0] * 16 + full] = 0;
    for (let head = 0; head < queue.length; head += 2) {
      const q = queue[head], mask = queue[head + 1];
      const d = dist[q * 16 + mask];
      for (const [p, bits] of rev[q]) {
        if (bits & ~mask) continue; // landing would collect a shard mask lacks
        // Predecessor mask: mask with any subset of `bits` not yet held.
        for (let sub = bits; ; sub = (sub - 1) & bits) {
          const m = mask & ~sub;
          if (dist[p * 16 + m] < 0) {
            dist[p * 16 + m] = d + 1;
            queue.push(p, m);
          }
          if (sub === 0) break;
        }
      }
    }
    // Angled variant: (tile, shardMask, beamAngle) with plank/gate
    // passability at the angle the action starts on, so waiting for
    // the beam is priced in. Still admissible — locks, stones, beast
    // timing and cracked piers are ignored — but NOT under Tide Anchor
    // (beam holds) or Fog Lantern (unlit planks stay up), where the
    // beam-blind distance above is the honest fallback.
    const passableAt = (x, y, a) => {
      if (!passable(x, y)) return false;
      const c = level.tiles[y][x];
      if (c === 'p' || c === 'f') return isLit(level, x, y, a);
      if (c === 'g') return a % 2 === 0;
      if (c === 'G') return a % 2 === 1;
      return true;
    };
    const revA = Array.from({ length: w * h * 8 }, () => []);
    const addEdgeA = (p, q, bits, a) => revA[q * 8 + ((a + 1) % 8)].push([p, bits]);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      if (!passable(x, y)) continue;
      const p = y * w + x;
      for (let a = 0; a < 8; a++) {
        addEdgeA(p, p, shardBit.get(p) || 0, a); // wait: beam turns, keeper stays
        if (beastTiles.has(p)) addEdgeA(p, startPos, 0, a);
        // Wait-on-current/portal chain (see beam-blind build above).
        if (Object.hasOwn(CURRENT_DIRS, level.tiles[y][x])
          || level.tiles[y][x] === 'o' || level.tiles[y][x] === 'O') {
          let cx = x, cy = y, bits = shardBit.get(p) || 0;
          const seenChain = new Set([p]);
          for (let guard = 0; guard < 9; guard++) {
            const c = level.tiles[cy][cx];
            let nx = null, ny = null;
            if (Object.hasOwn(CURRENT_DIRS, c)) {
              [nx, ny] = [cx + CURRENT_DIRS[c][0], cy + CURRENT_DIRS[c][1]];
              if (!passableAt(nx, ny, a)) break;
            } else if ((c === 'o' || c === 'O') && level.portals?.length === 2) {
              const [pa, pb] = level.portals;
              [nx, ny] = (cx === pa[0] && cy === pa[1]) ? pb : pa;
              if (seenChain.has(ny * w + nx)) break;
            } else break;
            cx = nx; cy = ny;
            const q = cy * w + cx;
            bits |= shardBit.get(q) || 0;
            addEdgeA(p, q, bits, a);
            if (beastTiles.has(q)) addEdgeA(p, startPos, bits, a);
            seenChain.add(q);
          }
        }
        for (const [dx, dy] of [[0, -1], [0, 1], [1, 0], [-1, 0]]) {
          let cx = x + dx, cy = y + dy;
          if (!passableAt(cx, cy, a)) continue;
          let bits = 0;
          const seenChain = new Set();
          for (let guard = 0; guard < 9; guard++) {
            const q = cy * w + cx;
            bits |= shardBit.get(q) || 0;
            addEdgeA(p, q, bits, a);
            if (beastTiles.has(q)) addEdgeA(p, startPos, bits, a);
            const c = level.tiles[cy][cx];
            let nx = null, ny = null;
            if (Object.hasOwn(CURRENT_DIRS, c)) {
              [nx, ny] = [cx + CURRENT_DIRS[c][0], cy + CURRENT_DIRS[c][1]];
              if (!passableAt(nx, ny, a)) break;
            } else if ((c === 'o' || c === 'O') && level.portals?.length === 2) {
              const [pa, pb] = level.portals;
              [nx, ny] = (cx === pa[0] && cy === pa[1]) ? pb : pa;
              if (seenChain.has(ny * w + nx)) break;
            } else break;
            seenChain.add(q);
            cx = nx; cy = ny;
          }
        }
      }
    }
    const distA = new Int32Array(w * h * 16 * 8).fill(-1);
    const exitPos = level.exit[1] * w + level.exit[0];
    const queueA = [];
    for (let a = 0; a < 8; a++) {
      distA[(exitPos * 16 + full) * 8 + a] = 0;
      queueA.push(exitPos, full, a);
    }
    for (let head = 0; head < queueA.length; head += 3) {
      const q = queueA[head], mask = queueA[head + 1], na = queueA[head + 2];
      const d = distA[(q * 16 + mask) * 8 + na];
      const a = (na + 7) % 8;
      for (const [p, bits] of revA[q * 8 + na]) {
        if (bits & ~mask) continue;
        for (let sub = bits; ; sub = (sub - 1) & bits) {
          const m = mask & ~sub;
          const idx = (p * 16 + m) * 8 + a;
          if (distA[idx] < 0) {
            distA[idx] = d + 1;
            queueA.push(p, m, a);
          }
          if (sub === 0) break;
        }
      }
    }
    cached = { dist, distA };
    staticHeuristicCache.set(level, cached);
  }
  const { dist, distA } = cached;
  return (s) => {
    const pos = s.y * level.w + s.x, mask = s.shardMask & 15;
    if (!s.anchored && !(s.lanternTurns > 0)) {
      const d = distA[(pos * 16 + mask) * 8 + normAngle(s.a)];
      if (d > 0) return d;
      if (d === 0) return 0;
    }
    const d = dist[pos * 16 + mask];
    return d > 0 ? d : 0;
  };
}

export function solve(level, from = null, opts = {}) {
  if (!validLevel(level)) return null;
  if (!opts || typeof opts !== 'object' || Array.isArray(opts)) opts = {};
  const start = from || newGame(level);
  if (!validState(start) || start.level !== level) return null;
  if (start.won) return { steps: 0, actions: [] };
  const cycle = beastCycle(level);
  const key = (s) => {
    let k = s.y * level.w + s.x;
    k = k * 8 + s.a; k = k * 16 + s.shardMask; k = k * 128 + (s.moteMask || 0);
    k = k * 4 + (s.keyMask || 0); k = k * 4 + (s.openedMask || 0);
    k = k * 16 + (s.crackedMask || 0); k = k * 2 + (s.moverPhase || 0);
    k = k * 4 + (s.freezeTurns || 0);
    k = k * 16 + (((s.steps + (s.beastOffset || 0)) % cycle) + cycle) % cycle;
    return k * 10 + (s.anchored ? 5 : 0) + Math.min(4, s.lanternTurns || 0);
  };
  if (!solveCache) solveCache = new WeakMap();
  let cache = solveCache.get(level);
  if (!cache) { cache = new Map(); solveCache.set(level, cache); }
  // Cache key doubles the state key to carry requireMotes, but the
  // search itself must key the start node by its raw state key: a
  // successor whose raw key equals 2*key(start) (the encoding is
  // near-linear, so this really happens) would otherwise collide
  // with the start node in seen/bestDepth and be pruned at depth 0,
  // silently returning a route one step over optimal.
  const startStateKey = key(start);
  const startKey = startStateKey * 2 + (opts.requireMotes ? 1 : 0);
  if (cache.has(startKey)) return cache.get(startKey);
  // A* over the full rule state. The heuristic is a static BFS distance
  // (position x shard mask) that ignores beam timing, gates, doors and
  // drift stones — every real action maps to one static edge, including
  // current/portal chains and a beast catch teleporting home — so it
  // never overestimates, yet stays informative on shortcut harbours
  // where plain Manhattan would be inadmissible and Dijkstra froze the
  // HUD for ~1s per step on late levels (decisionStats solves 6x).
  const heuristic = staticHeuristic(level);
  const seen = new Map([[startStateKey, null]]);
  const bestDepth = new Map([[startStateKey, 0]]);
  // Binary heap of [f, depth, state, key].
  const heap = [[heuristic(start), 0, start, startStateKey]];
  const push = (node) => {
    heap.push(node);
    let i = heap.length - 1;
    while (i > 0) {
      const parent = (i - 1) >> 1;
      if (heap[parent][0] <= heap[i][0]) break;
      [heap[parent], heap[i]] = [heap[i], heap[parent]]; i = parent;
    }
  };
  const pop = () => {
    const top = heap[0], last = heap.pop();
    if (heap.length) {
      heap[0] = last;
      let i = 0;
      for (;;) {
        const l = i * 2 + 1, r = l + 1;
        let m = i;
        if (l < heap.length && heap[l][0] < heap[m][0]) m = l;
        if (r < heap.length && heap[r][0] < heap[m][0]) m = r;
        if (m === i) break;
        [heap[m], heap[i]] = [heap[i], heap[m]]; i = m;
      }
    }
    return top;
  };
  let result = null, expansions = 0, truncated = false;
  while (heap.length) {
    const [, depth, s, sk] = pop(); expansions++;
    if (depth > (bestDepth.get(sk) ?? Infinity)) continue;
    if (depth > 400 || (Number.isFinite(opts.maxExpansions) && opts.maxExpansions > 0 && expansions > opts.maxExpansions)) { truncated = true; break; }
    // Goal test on POP, not on generation: with a nonzero heuristic a
    // generated win can be beaten by a heap node with smaller f, and
    // returning it early silently gave routes over optimal (levels
    // 117/120 once the static heuristic replaced Dijkstra).
    if (s.won && (!opts.requireMotes || motesDone(s))) {
      const actions = [];
      let cur = sk;
      while (seen.get(cur)) { actions.unshift(seen.get(cur).action); cur = seen.get(cur).prev; }
      result = { steps: depth, actions, expansions };
      break;
    }
    for (const action of ACTION_NAMES) {
      const r = step(s, action, true);
      if (!r) continue;
      const k = key(r.state);
      if ((bestDepth.get(k) ?? Infinity) <= depth + 1) continue;
      bestDepth.set(k, depth + 1);
      seen.set(k, { prev: sk, action });
      push([depth + 1 + heuristic(r.state), depth + 1, r.state, k]);
    }
  }
  if (cache.size > 4000) cache.clear();
  if (!truncated) cache.set(startKey, result); // a capped search must not poison later full solves
  return result;
}

// Next best action from a live state (the Hint button), or null.
export function hint(s) {
  if (!validState(s)) return null;
  const r = solve(s.level, s);
  return r && r.actions.length ? r.actions[0] : null;
}

// Route planner for staging readable mid-game frames (screenshots, demos):
// BFS over the full state (position x beam x shards x beacons x beast phase)
// for a real, replayable route that has every shard in hand, at least
// `minBeacons` beacons lit, and stops short of winning near the door.
// Returns the action list, or null when no such route exists.
export function planRoute(level, options = {}) {
  if (!validLevel(level)) return null;
  if (!options || typeof options !== 'object' || Array.isArray(options)) options = {};
  const minBeacons = clampInt(options.minBeacons, 0, 99, 1);
  const maxExtra = clampInt(options.maxExtra, 0, 64, 16);
  const optimal = solve(level)?.steps ?? 40;
  const cycle = beastCycle(level);
  const start = newGame(level);
  const key = (s) => {
    let k = s.y * level.w + s.x;
    k = k * 8 + s.a; k = k * 16 + s.shardMask; k = k * 128 + (s.moteMask || 0); k = k * 8 + s.beaconMask;
    k = k * 4 + (s.keyMask || 0); k = k * 4 + (s.openedMask || 0);
    k = k * 16 + (s.crackedMask || 0); k = k * 2 + (s.moverPhase || 0);
    return k * 16 + (((s.steps + (s.beastOffset || 0)) % cycle) + cycle) % cycle;
  };
  const seen = new Map([[key(start), null]]);
  let frontier = [start];
  let best = null;
  const countBits = maskBits;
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
        const r = step(s, action, true);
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
  { id: 'intent', name: 'Beast Intent', key: 'V', blurb: 'Arrow: where the beast steps next' },
  { id: 'anchor', name: 'Tide Anchor', key: 'T', blurb: 'Hold the beam still for your next move' },
  { id: 'lantern', name: 'Fog Lantern', key: 'F', blurb: 'Planks near you stay up for 4 turns' },
  { id: 'whistle', name: 'Echo Whistle', key: 'E', blurb: 'The fog beast misses its next step' },
  { id: 'prism', name: 'Prism Lens', key: 'Q', blurb: 'Turn the beam back 45 degrees' },
  { id: 'bell', name: 'Stillwater Bell', key: 'G', blurb: 'Beast and drift stones freeze 3 turns' },
  { id: 'hook', name: 'Moon Hook', key: 'J', blurb: 'Grapple to the nearest beacon (5 tiles)' },
];
// Relics: earned from campaign progress, each with a real, applied effect.
// Unlocks read total stars / harbours cleared from the save, spread across
// the full 124-harbour campaign so late acts keep paying out.
export const RELICS = [
  { id: 'brass-compass', name: 'Brass Compass', icon: '🧭', need: { cleared: 1 }, effect: '+1 chalk charge', mods: { chalk: 1 } },
  { id: 'tide-anchor-charm', name: 'Anchor Charm', icon: '⚓', need: { cleared: 3 }, effect: '+1 tide anchor', mods: { anchor: 1 } },
  { id: 'storm-lantern', name: 'Storm Lantern', icon: '🏮', need: { cleared: 5 }, effect: '+1 fog lantern', mods: { lantern: 1 } },
  { id: 'echo-bell', name: 'Echo Bell', icon: '🔔', need: { cleared: 7 }, effect: '+1 echo whistle', mods: { whistle: 1 } },
  { id: 'keeper-ledger', name: "Keeper's Ledger", icon: '📒', need: { stars: 12 }, effect: '+10% score', mods: { scoreMult: 0.10 } },
  { id: 'hourglass-tide', name: 'Tide Hourglass', icon: '⏳', need: { stars: 18 }, effect: '+15% tide clock', mods: { parMult: 0.15 } },
  { id: 'gilded-chalk', name: 'Gilded Chalk', icon: '✎', need: { stars: 24 }, effect: '+1 chalk charge', mods: { chalk: 1 } },
  { id: 'iron-anchor', name: 'Iron Anchor', icon: '⚙', need: { cleared: 12 }, effect: '+1 tide anchor', mods: { anchor: 1 } },
  { id: 'dawn-lens', name: 'Dawn Lens', icon: '◆', need: { cleared: 15 }, effect: '+1 fog lantern, +10% score', mods: { lantern: 1, scoreMult: 0.10 } },
  { id: 'beast-bell', name: 'Beast Bell', icon: '♞', need: { cleared: 18 }, effect: '+1 echo whistle', mods: { whistle: 1 } },
  { id: 'harbour-atlas', name: 'Harbour Atlas', icon: '🗺', need: { stars: 48 }, effect: '+15% tide clock', mods: { parMult: 0.15 } },
  { id: 'brass-keyring', name: 'Brass Keyring', icon: '⚿', need: { cleared: 30 }, effect: '+1 prism lens', mods: { prism: 1 } },
  { id: 'moon-hook', name: 'Moon Hook', icon: '☾', need: { cleared: 42 }, effect: '+1 moon hook', mods: { hook: 1 } },
  { id: 'stillwater-bell', name: 'Stillwater Bell', icon: '◉', need: { cleared: 54 }, effect: '+1 stillwater bell', mods: { bell: 1 } },
  { id: 'mote-jar', name: 'Mote Jar', icon: '✧', need: { stars: 150 }, effect: '+15% score', mods: { scoreMult: 0.15 } },
  { id: 'trial-hourglass', name: 'Trial Hourglass', icon: '⌛', need: { cleared: 72 }, effect: '+20% tide clock', mods: { parMult: 0.20 } },
  { id: 'prism-array', name: 'Prism Array', icon: '△', need: { stars: 210 }, effect: '+1 prism, +1 chalk', mods: { prism: 1, chalk: 1 } },
  { id: 'beast-ward', name: 'Beast Ward', icon: '♜', need: { cleared: 90 }, effect: '+1 whistle, +1 bell', mods: { whistle: 1, bell: 1 } },
  { id: 'twin-lens', name: 'Twin Lens', icon: '✦✦', need: { cleared: 102 }, effect: '+1 lantern, +1 hook', mods: { lantern: 1, hook: 1 } },
  { id: 'atlas-master', name: 'Atlas Master', icon: '✚', need: { stars: 300 }, effect: '+20% score, +10% clock', mods: { scoreMult: 0.20, parMult: 0.10 } },
  { id: 'reckoning-anchor', name: 'Reckoning Anchor', icon: '⚓⚓', need: { cleared: 114 }, effect: '+1 anchor, +1 prism', mods: { anchor: 1, prism: 1 } },
  { id: 'keeper-crown', name: "Keeper's Crown", icon: '♛', need: { stars: 345 }, effect: '+25% score', mods: { scoreMult: 0.25 } },
  { id: 'first-light', name: 'First Light', icon: '✦', need: { cleared: 124 }, effect: '+25% score, +1 every tool', mods: { scoreMult: 0.25, chalk: 1, anchor: 1, lantern: 1, whistle: 1, prism: 1, bell: 1, hook: 1 } },
  { id: 'dawn-watch', name: 'Dawn Watch', icon: '☀', need: { stars: 372 }, effect: '+30% score, +15% clock', mods: { scoreMult: 0.30, parMult: 0.15 } },
];
export function unlockedRelics(progress = {}) {
  if (!progress || typeof progress !== 'object') progress = {}; // corrupt save must not crash the atlas
  // Only real campaign slots count, clamped to 0-3: a corrupt save with
  // {x: 372} or {0: 99} must not unlock the whole relic shelf.
  const raw = (progress.stars && typeof progress.stars === 'object' && !Array.isArray(progress.stars))
    ? progress.stars : {};
  let stars = 0, cleared = 0;
  for (let i = 0; i < PARSED_LEVELS.length; i++) {
    const n = Number(raw[i]);
    if (!Number.isFinite(n)) continue;
    const v = Math.max(0, Math.min(3, Math.trunc(n)));
    stars += v; if (v > 0) cleared++;
  }
  return RELICS.filter((r) =>
    (r.need.stars === undefined || stars >= r.need.stars) &&
    (r.need.cleared === undefined || cleared >= r.need.cleared));
}
export function relicMods(progress = {}) {
  const mods = { chalk: 0, anchor: 0, lantern: 0, whistle: 0, prism: 0, bell: 0,
    hook: 0, parMult: 1, scoreMult: 1 };
  for (const r of unlockedRelics(progress)) {
    for (const [k, v] of Object.entries(r.mods)) {
      if (k === 'parMult' || k === 'scoreMult') mods[k] += v;
      else mods[k] += v;
    }
  }
  return mods;
}
export const CONTENT_STATS = {
  mazes: PARSED_LEVELS.length, floors: FLOORS.length, acts: ACTS.length, endless: true,
  tools: TOOLS.length, relics: RELICS.length, stars: PARSED_LEVELS.length * 3,
  titleLine: '124 mazes · 31 floors · 10 acts + endless · 9 keeper tools · 24 relics · 372 stars',
};
// Live score: shards and beacons pay, efficiency pays, catches cost.
export function scoreFor(s, optimal = null, elapsed = 0) {
  if (!validState(s)) return 0;
  const shards = s.level.shards.filter((_, i) => s.shardMask & (1 << i)).length;
  const beacons = s.level.beacons.filter((_, i) => s.beaconMask & (1 << i)).length;
  const motes = (s.level.motes || []).filter((_, i) => s.moteMask & (1 << i)).length;
  const moteBonus = motes * 75 + (motes && motes === (s.level.motes || []).length ? 300 : 0);
  const steps = clampInt(s.steps, 0, 1000000, 0), hits = clampInt(s.hits, 0, 1000000, 0);
  const eff = Number.isFinite(optimal) && optimal > 0 ? Math.max(0, optimal * 20 - Math.max(0, steps - optimal) * 15) : 0;
  elapsed = Number.isFinite(elapsed) ? Math.max(0, elapsed) : 0;
  const raw = shards * 250 + beacons * 150 + moteBonus + eff + (s.won ? 500 : 0)
    - hits * 200 - Math.floor(elapsed) * 2;
  const mult = Number.isFinite(s.scoreMult) && s.scoreMult > 0 ? Math.min(10, s.scoreMult) : 1;
  return Math.max(0, Math.round(raw * mult));
}
// Dead-end odds at this junction: share of legal moves whose optimal
// remaining route grows by 3+ steps (a wrong turn with a real price).
export function deadEndRisk(s, remaining = null) {
  if (!validState(s)) return { pct: 0, wrongCost: 0, legal: 0 };
  const base = Number.isFinite(remaining) && remaining >= 0 ? remaining : solve(s.level, s)?.steps ?? null;
  if (base === null) return { pct: 0, wrongCost: 0, legal: 0 };
  let legal = 0, bad = 0, wrongCost = 0;
  for (const action of ['N', 'S', 'E', 'W']) {
    const r = step(s, action, true);
    if (!r) continue;
    legal++;
    const rem = r.state.won ? 0 : solve(s.level, r.state)?.steps ?? 999;
    const cost = 1 + rem - base;
    if (cost >= 3) bad++;
    if (cost > wrongCost) wrongCost = cost;
  }
  return { pct: legal ? Math.round(bad / legal * 100) : 0, wrongCost, legal };
}

// Optimal route from a live state as board positions (keeper first),
// replayed through the real rules so teleports (beast catches) show true.
export function chalkRoute(s, maxSteps = 8) {
  if (!validState(s)) return null;
  maxSteps = Number.isFinite(maxSteps) ? Math.max(0, Math.trunc(maxSteps)) : 8;
  const r = solve(s.level, s);
  if (!r) return null;
  const points = [[s.x, s.y]];
  let cur = s;
  for (const action of r.actions.slice(0, maxSteps)) {
    const next = step(cur, action, true);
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
  if (!validState(s)) return null;
  optimal = Number.isFinite(optimal) && optimal > 0 ? Math.trunc(optimal) : null;
  const route = solve(s.level, s);
  const remaining = route ? route.steps : null;
  const waited = step(s, 'wait', true);
  const waitRoute = waited && !waited.state.won ? solve(s.level, waited.state) : null;
  const waitCost = remaining !== null && waitRoute ? (1 + waitRoute.steps) - remaining : null;
  const starBudget = optimal
    ? optimal + Math.max(4, Math.round(optimal * 0.25)) - s.steps
    : null;
  const beast = beastAtState(s);
  // Stillwater freeze: the beast does not step on the next tick, so the
  // forecast must not promise a landing tile it will never reach.
  const beastNext = clampInt(s.freezeTurns, 0, 99, 0) > 0 ? beast
    : beastAt(s.level, finiteInt(s.steps) + finiteInt(s.beastOffset) + 1);
  // Waiting is not always standing still: a current carries the keeper
  // and a moon gate teleports him, so the wait forecast must measure
  // from where the wait actually lands him (and a catch is a catch,
  // even when the beast steps onto the tile he was carried away from
  // or the tile he was carried onto).
  const waitCaught = !!waited && waited.events.some((e) => e.type === 'caught');
  const waitPos = waited ? [waited.state.x, waited.state.y] : [s.x, s.y];
  // Tide Anchor: the next action holds the beam, so gates keep their
  // current colour instead of flipping.
  const beamNext = s.anchored ? normAngle(s.a) : normAngle(finiteInt(s.a) + 1);
  return {
    remaining,
    nextAction: route && route.actions.length ? route.actions[0] : null,
    waitCost,
    starBudget,
    gatesNext: beamNext % 2 === 0 ? 'teal' : 'amber',
    beast,
    beastNext,
    beastDist: beast ? Math.abs(beast[0] - s.x) + Math.abs(beast[1] - s.y) : null,
    overBest: optimal ? clampInt(s.steps, 0, 1000000, 0) - optimal : null,
    beamNext,
    gateOpensIn: s.anchored ? 2 : 1, // anchored: parity flips one action later
    beastMovesHere: waitCaught,
    // Forecast line: what the NEXT turn changes, in plain figures.
    routeTotal: remaining === null ? null : clampInt(s.steps, 0, 1000000, 0) + remaining,
    gatesPresent: s.level.tiles.some((row) => row.some((c) => c === 'g' || c === 'G')),
    beastAfterWaitDist: beastNext
      ? Math.abs(beastNext[0] - waitPos[0]) + Math.abs(beastNext[1] - waitPos[1]) : null,
    shardsLeft: s.level.shards.length - [...Array(s.level.shards.length)]
      .filter((_, i) => s.shardMask & (1 << i)).length,
    score: scoreFor(s, optimal),
    deadEnd: deadEndRisk(s, remaining),
    charges: { ...(s.charges || {}) },
    anchored: !!s.anchored, lanternTurns: clampInt(s.lanternTurns, 0, 99, 0),
    freezeTurns: clampInt(s.freezeTurns, 0, 99, 0),
    keysHeld: keysHeld(s),
    keysTotal: (s.level.keys || []).length,
    doorsOpen: [...Array((s.level.doors || []).length)]
      .filter((_, i) => s.openedMask & (1 << i)).length,
    doorsTotal: (s.level.doors || []).length,
    motes: [...Array((s.level.motes || []).length)]
      .filter((_, i) => s.moteMask & (1 << i)).length,
    motesTotal: (s.level.motes || []).length,
    moverPhase: finiteInt(s.moverPhase) & 1,
    trial: !!s.level.trial,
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

export function genCandidate(rand, opts = {}) {
  // Corrupt generator input fails safe: a non-function rand, NaN sizes
  // or billion-count options must not throw or hang the harbour forge.
  if (typeof rand !== 'function') rand = rng(1);
  const rawRand = rand;
  rand = () => { const v = rawRand(); return Number.isFinite(v) ? Math.max(0, Math.min(0.999999, v)) : 0.5; };
  if (!opts || typeof opts !== 'object' || Array.isArray(opts)) opts = {};
  const count = (v, dflt, hi) => clampInt(v ?? dflt, 0, hi, dflt);
  opts = { ...opts,
    fog: Math.max(0, Math.min(1, Number.isFinite(opts.fog) ? opts.fog : 0.10)),
    gates: Math.max(0, Math.min(1, Number.isFinite(opts.gates) ? opts.gates : 0.06)),
    shards: opts.shards == null ? undefined : count(opts.shards, 2, 6),
    beacons: count(opts.beacons, 2, 6),
    currents: count(opts.currents, 0, 8),
    cracked: count(opts.cracked, 0, 8),
    movers: count(opts.movers, 0, 4),
    motes: count(opts.motes, 0, 10) };
  const w = clampInt(opts.w, 9, 24, 13), h = clampInt(opts.h, 8, 18, 10);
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
    if (g[y][x] !== 'S') g[y][x] = '.';
  }
  const exit = [w - 1, y];
  g[exit[1]][exit[0]] = 'E';
  // Side branches for shards and beacons.
  const branches = [];
  const branchOrigin = new Map();
  for (let i = 0; i < 26; i++) {
    const origin = Math.floor(rand() * spine.length);
    const [bx, by] = spine[origin];
    const [dx, dy] = [[1, 0], [-1, 0], [0, 1], [0, -1]][Math.floor(rand() * 4)];
    let cx = bx, cy = by;
    const len = 1 + Math.floor(rand() * 3);
    for (let j = 0; j < len; j++) {
      cx += dx; cy += dy;
      if (cx < 0 || cy < 0 || cx >= w || cy >= h) break;
      if (g[cy][cx] === '#') { g[cy][cx] = '.'; branches.push([cx, cy]); branchOrigin.set(cx + ',' + cy, origin); }
    }
  }
  // Turn stretches of the spine into planks / fog planks / gates, keeping
  // the ends solid so the keeper always has somewhere to wait.
  const inner = spine.slice(2, -2);
  for (const [px, py] of inner) {
    const r = rand();
    const fogP = opts.fog ?? 0.10, gateP = opts.gates ?? 0.06;
    if (r < 0.34) g[py][px] = 'p';
    else if (r < 0.34 + fogP) g[py][px] = 'f';
    else if (r < 0.34 + fogP + gateP) g[py][px] = rand() < 0.5 ? 'g' : 'G';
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
  const shardCount = opts.shards ?? (2 + Math.floor(rand() * 2));
  for (let i = 0; i < shardCount; i++) {
    const c = pick(branches.length ? branches : pierCells, used) || pick(pierCells, used);
    if (c) shards.push(c);
  }
  const beacons = [];
  for (let i = 0; i < (opts.beacons ?? 2); i++) {
    const c = pick(pierCells, used);
    if (c) beacons.push(c);
  }
  if (opts.twin) {
    // Second lighthouse in the far corner, anti-phase like the campaign.
    if (g[h - 1][w - 1] !== 'E') g[h - 1][w - 1] = 'l';
    else g[h - 2][w - 1] = 'l';
  }
  let beast = null;
  if (opts.beast) {
    outer: for (let y = h - 2; y > 0; y--) {
      for (let x = w - 4; x > 2; x--) {
        if (g[y][x] === '.' && g[y][x + 1] === '.' && g[y][x + 2] === '.') {
          beast = { path: [[x, y], [x + 1, y], [x + 2, y]] };
          break outer;
        }
      }
    }
  }
  // --- Long-campaign systems ---------------------------------------------
  // Placed on real carved corridors: key on a branch before a locked door
  // on the spine, moon gates across the harbour, currents along the spine,
  // cracked branch piers, drift-stone tracks and collectible motes.
  if (beast) beast.path.forEach((c) => used.add(c.join(',')));
  const spineSet = new Set(spine.map((c) => c.join(',')));
  const freeFrom = (pool, tiles = ['.']) => {
    for (let i = 0; i < 80; i++) {
      const c = pool[Math.floor(rand() * pool.length)];
      if (c && !used.has(c.join(',')) && tiles.includes(g[c[1]][c[0]])) {
        used.add(c.join(',')); return c;
      }
    }
    for (const c of pool) {
      if (!used.has(c.join(',')) && tiles.includes(g[c[1]][c[0]])) {
        used.add(c.join(',')); return c;
      }
    }
    return null;
  };
  if (opts.keyDoor) {
    const doorStart = Math.floor(spine.length * 0.5);
    const doorPool = spine.slice(doorStart, -2);
    const door = freeFrom(doorPool, ['.', 'p', 'f', 'g', 'G']);
    if (door) {
      g[door[1]][door[0]] = 'D';
      const doorIdx = spine.findIndex(([sx, sy]) => sx === door[0] && sy === door[1]);
      const keyPool = branches.filter((c) => (branchOrigin.get(c.join(',')) ?? 99) < doorIdx - 2);
      const spineKeyPool = spine.slice(2, Math.max(3, doorIdx - 2));
      const key = freeFrom(keyPool) || freeFrom(spineKeyPool, ['.', 'p', 'f'])
        || freeFrom(pierCells.filter(([kx]) => kx < door[0]));
      if (key) g[key[1]][key[0]] = 'k';
    }
  }
  if (opts.portal) {
    const hasNeighbour = ([px, py]) => [[1,0],[-1,0],[0,1],[0,-1]]
      .some(([dx, dy]) => '.pfgGkxoO><^v'.includes(g[py + dy]?.[px + dx] || '#'));
    const a = freeFrom(pierCells.filter((c) => c[0] < w / 2 && hasNeighbour(c)));
    const b = freeFrom(pierCells.filter((c) => c[0] >= w / 2 && hasNeighbour(c)));
    if (a && b) { g[a[1]][a[0]] = 'o'; g[b[1]][b[0]] = 'O'; }
  }
  if (opts.currents) {
    let placed = 0;
    for (let i = 3; i < spine.length - 3 && placed < opts.currents; i += 3) {
      const [cx, cy] = spine[i];
      const [nx2, ny2] = spine[i + 1];
      const dx = Math.sign(nx2 - cx), dy = Math.sign(ny2 - cy);
      if ((dx === 0 && dy === 0) || used.has(cx + ',' + cy)) continue;
      if (g[cy][cx] !== '.') continue;
      g[cy][cx] = dx === 1 ? '>' : dx === -1 ? '<' : dy === 1 ? 'v' : '^';
      used.add(cx + ',' + cy); placed++;
    }
  }
  if (opts.cracked) {
    const objective = new Set([...shards, ...beacons].map((c) => c.join(',')));
    const crackedPool = [...branches, ...spine].filter(([cx, cy]) =>
      ![[0,0],[1,0],[-1,0],[0,1],[0,-1]].some(([dx, dy]) => objective.has((cx + dx) + ',' + (cy + dy))));
    for (let i = 0; i < opts.cracked; i++) {
      const c = freeFrom(crackedPool.length ? crackedPool : pierCells);
      if (c) g[c[1]][c[0]] = 'x';
    }
  }
  const movers = [];
  if (opts.movers) {
    const pairs = [];
    for (let my = 1; my < h - 1; my++) for (let mx = 1; mx < w - 2; mx++) {
      for (const [dx, dy] of [[1, 0], [0, 1]]) {
        const a = [mx, my], b = [mx + dx, my + dy];
        if (g[a[1]][a[0]] !== '.' || g[b[1]][b[0]] !== '.') continue;
        const nearSpine = [a, b].some(([cx, cy]) => spineSet.has(cx + ',' + cy) ||
          [[1,0],[-1,0],[0,1],[0,-1]].some(([ox, oy]) => spineSet.has((cx + ox) + ',' + (cy + oy))));
        if (nearSpine) pairs.push([a, b]);
      }
    }
    for (let i = pairs.length - 1; i > 0; i--) {
      const j = Math.floor(rand() * (i + 1));
      [pairs[i], pairs[j]] = [pairs[j], pairs[i]];
    }
    for (const [a, b] of pairs) {
      if (movers.length >= opts.movers) break;
      if (used.has(a.join(',')) || used.has(b.join(','))) continue;
      movers.push({ path: [a, b], offset: movers.length % 2 });
      used.add(a.join(',')); used.add(b.join(','));
    }
  }
  const motes = [];
  if (opts.motes) {
    const pool = [...spine.slice(2, -2), ...branches].filter(([mx, my]) =>
      g[my][mx] === '.' && [[1,0],[-1,0],[0,1],[0,-1]]
        .some(([dx, dy]) => '.pfgGkxoO><^v'.includes(g[my + dy]?.[mx + dx] || '#')));
    for (let i = 0; i < opts.motes; i++) {
      const c = freeFrom(pool.length ? pool : pierCells);
      if (c) motes.push(c);
    }
  }
  return {
    ...(beast ? { beast } : {}),
    ...(motes.length ? { motes } : {}),
    ...(movers.length ? { movers } : {}),
    ...(opts.trial ? { trial: true } : {}),
    name: 'Endless Harbour',
    tip: 'A seeded harbour: same seed, same fog. Collect the shards, reach the door.',
    beam0: Math.floor(rand() * 8), range: 15,
    grid: g.map((r) => r.join('')), shards, beacons,
  };
}

// Generate a harbour for `seed`, verified solvable by the same BFS the
// hint button uses, with an optimal length worth playing.
export function generateEndless(seed) {
  if (!Number.isFinite(seed)) seed = 2026; // ?seed=abc must not name a harbour #NaN
  // Clamp to the seed input's range: a huge ?seed= loses integer
  // precision, flips every mechanism on at once and the solver hangs.
  seed = Math.min(999999999, Math.max(1, Math.trunc(seed)));
  for (let attempt = 0; attempt < 200; attempt++) {
    const rand = rng((seed * 2654435761 + attempt * 40503) >>> 0);
    const def = genCandidate(rand, {
      keyDoor: seed % 3 === 0, portal: seed % 4 === 0,
      currents: seed % 2 === 0 ? 3 : 0, cracked: seed % 3 === 1 ? 3 : 0,
      movers: seed % 5 === 0 ? 1 : 0, motes: 5,
      beast: seed % 4 === 1, twin: seed % 6 === 0,
    });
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
