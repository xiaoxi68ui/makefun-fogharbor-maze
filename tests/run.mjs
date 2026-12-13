// Automated tests for Fog Harbor Lighthouse: Tidal Maze.
// Run: node tests/run.mjs   (exits non-zero on any failure)
import { readFileSync } from 'node:fs';
import {
  LEVELS, PARSED_LEVELS, newGame, step, solve, hint, isLit, walkable,
  beastAt, generateEndless, shardsDone, starsFor, parTimeFor, timeState,
  planRoute, ACTION_NAMES, beastCycle,
} from '../game/src/logic.js';
import {
  createAudioState, toggleMusic, toggleSfx, setUrgentState, barSeconds,
  PROGRESSION, MELODY,
} from '../game/src/audio.js';
import {
  createMotion, retargetMotion, advanceMotion, motionSpeed, keeperPose,
  createSpring, impulseSpring, advanceSpring,
} from '../game/src/anim.js';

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
    eq(walkable(level, 5, 2, a), isLit(level, 5, 2, a), `plank walkable == lit at angle ${a}`);
    if (isLit(level, 5, 2, a)) litAngles++;
  }
  ok(litAngles >= 2 && litAngles <= 3, `plank lit for a crossing window (${litAngles}/8 angles)`);
  const fog = PARSED_LEVELS[4];
  for (let a = 0; a < 8; a++) {
    eq(walkable(fog, 6, 2, a), isLit(fog, 6, 2, a), `fog plank walkable == lit at angle ${a}`);
  }
}

// 5. Tide gates alternate with beam parity.
{
  const level = PARSED_LEVELS[3]; // Two Gates, Two Tides: g at (6,2), G at (10,2)
  for (let a = 0; a < 8; a++) {
    eq(walkable(level, 6, 2, a), a % 2 === 0, `teal gate at angle ${a}`);
    eq(walkable(level, 10, 2, a), a % 2 === 1, `amber gate at angle ${a}`);
  }
}

// 6. Twin lighthouses: second beam is anti-phase (+4).
{
  const level = PARSED_LEVELS[8]; // Twin Lights, l at (13,7)
  // A tile due west of the second lighthouse is lit exactly when the main
  // beam points east (so the second points west), range permitting.
  eq(isLit(level, 11, 7, 0), true, 'second beam lights west tile when main beam east');
  eq(isLit(level, 11, 7, 4), false, 'second beam dark on west tile when main beam west');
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
  // Stand on the corridor tile west of the door (level 1 exit approach).
  s = { ...s, x: level.exit[0] - 1, y: level.exit[1] };
  eq(level.tiles[s.y][s.x], '.', 'exit approach tile is corridor floor');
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
  ok(def.name && def.tip, `level ${i + 1} has name/tip`);
  const level = PARSED_LEVELS[i];
  ok(level.start && level.exit && level.light, `level ${i + 1} has start/exit/lighthouse`);
  for (const [x, y] of [...level.shards, ...level.beacons]) {
    ok('pf.gG'.includes(level.tiles[y][x]), `level ${i + 1} overlay at ${x},${y} on a path tile`);
  }
});

// 13. Tide clock: par time is generous, final 10% is urgent, zero expires.
{
  eq(parTimeFor(11), 90, 'par time floors at 90s');
  eq(parTimeFor(25), 125, 'par time scales with optimal steps');
  ok(parTimeFor(70) <= 300, 'par time capped for long endless routes');
  const par = parTimeFor(20); // 100s
  eq(timeState(0, par).urgent, false, 'not urgent at start');
  eq(timeState(par * 0.89, par).urgent, false, 'not urgent before final 10%');
  eq(timeState(par * 0.90, par).urgent, true, 'urgent exactly at final 10%');
  eq(timeState(par * 0.99, par).urgent, true, 'urgent near zero');
  eq(timeState(par, par).expired, true, 'expired at par');
  eq(timeState(par + 30, par).remaining, 0, 'remaining never negative');
  // Every handcrafted level gets a par time a thinking player can beat.
  PARSED_LEVELS.forEach((level, i) => {
    ok(parTimeFor(solve(level).steps) >= 90, `level ${i + 1} par time generous`);
  });
}

// 14. Audio state machine: independent music/SFX mute, urgent tempo.
{
  let a = createAudioState();
  eq(a.musicOn && a.sfxOn && !a.urgent && !a.started, true, 'audio starts calm, both buses on');
  a = toggleMusic(a);
  eq(a.musicOn, false, 'music toggles off');
  eq(a.sfxOn, true, 'SFX unaffected by music toggle');
  a = toggleSfx(a);
  eq(a.sfxOn, false, 'SFX toggles off independently');
  a = setUrgentState(a, true);
  eq(a.urgent, true, 'urgent flag sets');
  ok(barSeconds(true) < barSeconds(false), 'urgent tempo is faster');
  eq(PROGRESSION.length, 4, 'four-chord progression');
  ok(PROGRESSION.every((c) => c.length === 5 && c.every((f) => f > 30 && f < 400)),
    'chord frequencies in a gentle range');
  ok(MELODY.length >= 5, 'pentatonic melody pool present');
}

// 15. Page is fully English: no CJK characters in any shipped game source.
{
  const files = ['game/index.html', 'game/src/main.js', 'game/src/render.js',
    'game/src/logic.js', 'game/src/audio.js', 'game/src/anim.js'];
  for (const f of files) {
    const src = readFileSync(new URL('../' + f, import.meta.url), 'utf8');
    ok(!/[\u3400-\u9fff]/.test(src), `${f} has no CJK text`);
  }
  const html = readFileSync(new URL('../game/index.html', import.meta.url), 'utf8');
  ok(html.includes('TIME LEFT') && html.includes('btnMusic') && html.includes('timeoutOverlay'),
    'HUD has countdown, music toggle and timeout overlay');
  ok(html.includes('id="coach"') && html.includes('goalPills'),
    'first-level coach strip and menu goal pills present');
}

// 16. Walk motion: spring start/settle, velocity carried across chained
// steps, gait footfalls, smooth turning, pose and plank-dip springs.
{
  const run = (motion, seconds, opts) => {
    const events = [];
    let peak = 0;
    for (let t = 0; t < seconds; t += 1 / 60) {
      events.push(...advanceMotion(motion, 1 / 60, opts));
      peak = Math.max(peak, motionSpeed(motion));
    }
    return { events, peak };
  };
  // One tile: eases out of rest, peaks mid-stride, lands exactly on target.
  const m = createMotion(2, 2);
  retargetMotion(m, 3, 2, { face: 1 });
  advanceMotion(m, 1 / 60);
  const startSpeed = motionSpeed(m);
  const one = run(m, 1.2);
  ok(startSpeed > 0 && startSpeed < one.peak * 0.55,
    `walk accelerates from rest (start ${startSpeed.toFixed(2)}, peak ${one.peak.toFixed(2)})`);
  ok(one.peak > 2.2 && one.peak < 5.6, `walk peak speed is brisk, not a teleport (${one.peak.toFixed(2)})`);
  eq(m.x, 3, 'walk lands exactly on the target tile');
  eq(m.settled, true, 'walk settles after landing');
  ok(one.events.filter((e) => e.type === 'footfall').length >= 2,
    'one tile produces two footfalls for step sounds');
  ok(one.events.some((e) => e.type === 'landed'), 'landing event fires once settled');
  ok(m.phase > 0.9 && m.phase < 1.2, `gait phase tracks distance (${m.phase.toFixed(2)} cycles/tile)`);

  // Chained steps: retargeting mid-stride must not reset velocity.
  const chain = createMotion(0, 0);
  retargetMotion(chain, 1, 0);
  run(chain, 0.16);
  const speedBefore = motionSpeed(chain);
  retargetMotion(chain, 2, 0);
  advanceMotion(chain, 1 / 60);
  ok(motionSpeed(chain) > speedBefore * 0.8,
    `chained step keeps velocity (${speedBefore.toFixed(2)} -> ${motionSpeed(chain).toFixed(2)})`);
  run(chain, 1.4);
  eq(chain.x, 2, 'chained walk still lands exactly');

  // Turning sweeps through profile instead of snapping.
  const turn = createMotion(0, 0, { face: 1 });
  retargetMotion(turn, -1, 0, { face: -1 });
  advanceMotion(turn, 1 / 60);
  ok(turn.face < 1 && turn.face > 0.4, `turn starts smoothly (face ${turn.face.toFixed(2)})`);
  run(turn, 0.8);
  ok(turn.face < -0.9, 'turn completes to the new facing');

  // Pose: legs alternate, arms counter-swing, lantern/hat lag, idle breathes.
  const poseA = keeperPose({ phase: 0.25, amp: 1, time: 0 });
  const poseB = keeperPose({ phase: 0.75, amp: 1, time: 0 });
  ok(poseA.legSwing > 0.9 && poseB.legSwing < -0.9, 'legs split opposite ways mid-stride');
  ok(poseA.armSwing < 0 && poseB.armSwing > 0, 'arms counter-swing the legs');
  const passing = keeperPose({ phase: 0, amp: 1, time: 0 });
  ok(passing.bob > poseA.bob, 'body rises as legs pass, dips at footfall');
  ok(Math.abs(passing.lanternSwing) > 0.1, 'lantern trails the stride with lag');
  const idle = keeperPose({ phase: 0, amp: 0, time: 1.2 });
  ok(Math.abs(idle.breath) > 0.1 && Math.abs(idle.legSwing) < 0.01,
    'idle keeper breathes with still legs');
  const reduced = keeperPose({ phase: 0.25, amp: 1, time: 0, reduce: true });
  ok(reduced.bob < poseA.bob * 0.45 && Math.abs(reduced.sway) < Math.abs(poseA.sway),
    'reduced motion weakens bob and sway');

  // Plank dip spring dips then rebounds back to rest.
  const dip = createSpring(0);
  impulseSpring(dip, 2.6);
  let maxDip = 0;
  for (let t = 0; t < 1.2; t += 1 / 60) {
    advanceSpring(dip, 1 / 60);
    maxDip = Math.max(maxDip, dip.value);
  }
  ok(maxDip > 0.08, `plank dips under a boot (${maxDip.toFixed(3)})`);
  eq(dip.value, 0, 'plank dip springs back to rest');
}

// 17. Maze structure: every harbour is a real corridor maze (dense walls,
// dead ends, no orphan floors, beacons reachable), and the screenshot
// route planner stages shards-done + beacon-lit + door-open states.
{
  const countBits = (n) => { let c = 0; while (n) { c += n & 1; n >>= 1; } return c; };
  PARSED_LEVELS.forEach((level, i) => {
    let walls = 0, floors = 0, dead = 0;
    for (let y = 0; y < level.h; y++) for (let x = 0; x < level.w; x++) {
      const c = level.tiles[y][x];
      if (c === '#') walls++;
      if ('.pfgG'.includes(c)) {
        floors++;
        let n = 0;
        for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
          const t = level.tiles[y + dy]?.[x + dx];
          if (t && '.pfgG'.includes(t)) n++;
        }
        if (n === 1) dead++;
      }
    }
    ok(walls / (level.w * level.h) >= 0.34,
      `level ${i + 1} wall density reads as a maze (${(walls / (level.w * level.h)).toFixed(2)})`);
    ok(dead >= 4, `level ${i + 1} has dead-end alcoves (${dead})`);
    // Static connectivity: no orphan corridor tiles.
    const reach = new Set([level.start.join(',')]);
    const queue = [level.start];
    while (queue.length) {
      const [x, y] = queue.pop();
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const nx = x + dx, ny = y + dy, t = level.tiles[ny]?.[nx];
        if (t && '.pfgG'.includes(t) && !reach.has(nx + ',' + ny)) {
          reach.add(nx + ',' + ny); queue.push([nx, ny]);
        }
      }
    }
    eq(reach.size, floors, `level ${i + 1} every corridor tile reachable`);
    // Beast patrol stays on corridor floor, stepping tile to tile.
    if (level.beast) {
      level.beast.path.forEach(([x, y], j) => {
        ok('.pfgG'.includes(level.tiles[y][x]), `level ${i + 1} beast path tile ${j} on floor`);
        if (j > 0) {
          const [px, py] = level.beast.path[j - 1];
          eq(Math.abs(x - px) + Math.abs(y - py), 1, `level ${i + 1} beast path step ${j} adjacent`);
        }
      });
    }
    // Screenshot staging route: real replay, shards done, beacon lit, not won.
    const route = planRoute(level, { minBeacons: 1 });
    ok(route !== null, `level ${i + 1} planRoute finds a staging route`);
    if (route) {
      let s = newGame(level);
      for (const action of route) { const r = step(s, action); ok(r !== null, `level ${i + 1} plan action legal`); if (!r) break; s = r.state; }
      ok(shardsDone(s), `level ${i + 1} staged state has all shards (door open)`);
      ok(countBits(s.beaconMask) >= 1, `level ${i + 1} staged state has a beacon lit`);
      ok(!s.won, `level ${i + 1} staged state has not won yet`);
      ok(s.explored.size >= floors * 0.45,
        `level ${i + 1} staged minimap substantially filled (${s.explored.size}/${floors})`);
    }
  });
  // Endless harbours are rock mazes too, not open water.
  for (const seed of [7, 42, 2026]) {
    const lv = generateEndless(seed);
    let walls = 0;
    for (const row of lv.tiles) for (const c of row) if (c === '#') walls++;
    ok(walls / (lv.w * lv.h) >= 0.3, `endless seed ${seed} wall density (${(walls / (lv.w * lv.h)).toFixed(2)})`);
    ok(planRoute(lv, { minBeacons: 1 }) !== null, `endless seed ${seed} staging route exists`);
  }
  void ACTION_NAMES; void beastCycle;
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
