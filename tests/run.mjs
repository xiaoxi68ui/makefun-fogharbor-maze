// Automated tests for Fog Harbor Lighthouse: Tidal Maze.
// Run: node tests/run.mjs   (exits non-zero on any failure)
import {
  LEVELS, PARSED_LEVELS, newGame, step, solve, hint, isLit, walkable,
  beastAt, generateEndless, shardsDone, starsFor,
} from '../game/src/logic.js';

let pass = 0, fail = 0;
function ok(cond, msg) {
  if (cond) { pass++; } else { fail++; console.error('FAIL:', msg); }
}
function eq(a, b, msg) { ok(a === b, `${msg} (got ${a}, want ${b})`); }

// 1. Every handcrafted level is solvable; replaying the BFS solution wins
//    in exactly the optimal number of steps.
const optimals = [];
PARSED_LEVELS.forEach((level, i) => {
  const sol = solve(level);
  ok(sol !== null, `level ${i + 1} ${level.name} solvable`);
  if (!sol) return;
  optimals.push(sol.steps);
  let s = newGame(level);
  for (const action of sol.actions) {
    const r = step(s, action);
    ok(r !== null, `level ${i + 1}: solution action ${action} not blocked`);
    if (!r) break;
    s = r.state;
  }
  ok(s.won, `level ${i + 1}: replaying solution wins`);
  eq(s.steps, sol.steps, `level ${i + 1}: replay step count == optimal`);
  ok(shardsDone(s), `level ${i + 1}: all shards collected at win`);
  eq(starsFor(s, sol.steps) >= 2, true, `level ${i + 1}: optimal run earns >=2 stars`);
});
console.log('optimal steps per level:', optimals.join(', '));

// 2. Beam rotation: every action (move or wait) turns the beam exactly 45°.
{
  const level = PARSED_LEVELS[2];
  let s = newGame(level);
  const a0 = s.a;
  s = step(s, 'wait').state;
  eq(s.a, (a0 + 1) % 8, 'wait rotates beam by one index');
  s = step(s, 'E').state;
  eq(s.a, (a0 + 2) % 8, 'move rotates beam by one index');
  for (let i = 0; i < 6; i++) s = step(s, 'wait').state;
  eq(s.a, a0, 'eight actions = full beam revolution');
}

// 3. Blocked moves cost nothing: no step, no rotation.
{
  const level = PARSED_LEVELS[0];
  const s = newGame(level);
  eq(step(s, 'W'), null, 'walking off the pier is blocked');
  eq(s.steps, 0, 'blocked move does not count as a step');
}

// 4. Planks: walkable only while lit; fog planks follow the same rule.
{
  const level = PARSED_LEVELS[0];
  let litAngles = 0;
  for (let a = 0; a < 8; a++) {
    eq(walkable(level, 4, 2, a), isLit(level, 4, 2, a), `plank walkable == lit at angle ${a}`);
    if (isLit(level, 4, 2, a)) litAngles++;
  }
  ok(litAngles >= 1 && litAngles <= 3, `plank lit for a narrow window (${litAngles}/8 angles)`);
  const fog = PARSED_LEVELS[4];
  for (let a = 0; a < 8; a++) {
    eq(walkable(fog, 5, 2, a), isLit(fog, 5, 2, a), `fog plank walkable == lit at angle ${a}`);
  }
}

// 5. Tide gates alternate with beam parity.
{
  const level = PARSED_LEVELS[3]; // Two Gates, Two Tides: g at (5,2), G at (8,2)
  for (let a = 0; a < 8; a++) {
    eq(walkable(level, 5, 2, a), a % 2 === 0, `teal gate at angle ${a}`);
    eq(walkable(level, 8, 2, a), a % 2 === 1, `amber gate at angle ${a}`);
  }
}

// 6. Twin lighthouses: second beam is anti-phase (+4).
{
  const level = PARSED_LEVELS[8]; // Twin Lights, l at (10,6)
  // A tile due west of the second lighthouse is lit exactly when the main
  // beam points east (so the second points west), range permitting.
  eq(isLit(level, 8, 6, 0), true, 'second beam lights west tile when main beam east');
  eq(isLit(level, 8, 6, 4), false, 'second beam dark on west tile when main beam west');
}

// 7. Fog beast patrols ping-pong and catches the keeper.
{
  const level = PARSED_LEVELS[6];
  const path = level.beast.path;
  eq(beastAt(level, 0).join(), path[0].join(), 'beast starts at path head');
  eq(beastAt(level, path.length - 1).join(), path[path.length - 1].join(), 'beast reaches path tail');
  eq(beastAt(level, 2 * (path.length - 1)).join(), path[0].join(), 'beast ping-pongs back');
  // Stand on the beast's next tile and wait: caught, sent home, hit counted.
  let s = newGame(level);
  const target = beastAt(level, 1);
  s = { ...s, x: target[0], y: target[1] };
  const r = step(s, 'wait');
  ok(r.events.some((e) => e.type === 'caught'), 'beast catch event fires');
  eq(r.state.x, level.start[0], 'caught keeper wakes at start');
  eq(r.state.hits, 1, 'hit counted');
}

// 8. Exit door needs every shard.
{
  const level = PARSED_LEVELS[0];
  let s = newGame(level);
  s = { ...s, x: level.exit[0] - 1, y: level.exit[1] };
  const r = step(s, 'E');
  ok(r && !r.state.won, 'door does not win without shards');
  s = { ...s, shardMask: (1 << level.shards.length) - 1 };
  const r2 = step(s, 'E');
  ok(r2 && r2.state.won, 'door wins with all shards');
}

// 9. Hint returns a legal action that stays on an optimal line.
{
  const level = PARSED_LEVELS[9];
  const s = newGame(level);
  const h = hint(s);
  ok(h !== null, 'hint exists at level start');
  const r = step(s, h);
  ok(r !== null, 'hint action is legal');
  eq(solve(level, r.state).steps, solve(level).steps - 1, 'hint keeps optimal line');
}

// 10. Endless generator: deterministic per seed, always solvable, varied.
{
  const seen = new Set();
  for (let seed = 1; seed <= 60; seed++) {
    const a = generateEndless(seed);
    const b = generateEndless(seed);
    eq(JSON.stringify(a.grid), JSON.stringify(b.grid), `seed ${seed} reproduces same harbour`);
    eq(a.optimal, b.optimal, `seed ${seed} reproduces same optimal`);
    const sol = solve(a);
    ok(sol !== null && sol.steps === a.optimal, `seed ${seed} solvable at recorded optimal`);
    ok(a.shards.length >= 2, `seed ${seed} has >=2 shards`);
    seen.add(JSON.stringify(a.grid));
  }
  ok(seen.size >= 55, `endless harbours vary by seed (${seen.size}/60 distinct)`);
}

// 11. Explored map fills as the keeper moves (minimap source data).
{
  const level = PARSED_LEVELS[2];
  let s = newGame(level);
  const before = s.explored.size;
  for (let i = 0; i < 4; i++) s = step(s, 'E').state;
  ok(s.explored.size > before, 'explored set grows while walking');
}

// 12. Level metadata sanity: names, tips, shard/beacon overlays on walkable-ish tiles.
LEVELS.forEach((def, i) => {
  ok(def.name && def.cn && def.tip, `level ${i + 1} has name/cn/tip`);
  const level = PARSED_LEVELS[i];
  ok(level.start && level.exit && level.light, `level ${i + 1} has start/exit/lighthouse`);
  for (const [x, y] of [...level.shards, ...level.beacons]) {
    ok('pf.gG'.includes(level.tiles[y][x]), `level ${i + 1} overlay at ${x},${y} on a path tile`);
  }
});

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
