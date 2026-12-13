# FOGHARBOR — turn the beam, raise the road

**12 handcrafted mazes + endless · 3 keeper tools · 36 stars**

[![bounty](https://make.fun/badge/best-maze-game-20261212-1200.svg)](https://make.fun/bounty/best-maze-game-20261212-1200)
[![rank](https://make.fun/badge/best-maze-game-20261212-1200/xiaoxi68ui/makefun-fogharbor-maze/rank.svg)](https://make.fun/bounty/best-maze-game-20261212-1200)
[![reward](https://make.fun/badge/best-maze-game-20261212-1200/xiaoxi68ui/makefun-fogharbor-maze/reward.svg)](https://make.fun/bounty/best-maze-game-20261212-1200)

Entry for the make.fun bounty **“Make the best maze game”**:
<https://make.fun/bounty/best-maze-game-20261212-1200>

## The idea

You are the lighthouse keeper crossing a foggy harbour at night — a true
stone corridor maze of walls, dead ends and choke points, and the maze
moves when you do. **Every step you take (or every turn you wait)
rotates the lighthouse beam by 45°.**

- **Floating planks** rise into a road only while the beam lights them;
  in the fog they sink and are water.
- **Fog planks** are invisible until the beam touches them.
- **Tide gates** alternate with the beam: teal gates open on even beam
  angles, amber gates on odd — never both.
- A **fog beast** patrols some piers, one tile per your step. Caught means
  waking back at the start.
- Late harbours add a **second lighthouse** whose beam sweeps in anti-phase.

Collect every **lens shard ◆** to unlock the lighthouse door, light the
harbour **beacons ✦** for the third star, and reach the exit. The minimap
fills in as you explore; every run is step-counted against a BFS-computed
optimal route and raced against a generous **tide clock** (par time from
the optimal route) — in the final 10% the harbour turns urgent: pulsing
edges, a ticking heartbeat in the music, and fog closing in at zero.

## Content

- **12 handcrafted maze harbours** (wall-dense corridors, dead-end
  alcoves for shards and beacons, mechanism choke points) that teach one
  mechanism at a time: beam & planks → causeway → tide gates → fog road →
  beacons → fog beast → twin lighthouses → everything at once. Optimal
  routes run 16–33 steps; a three-pill coach strip teaches the goal on
  level 1 (move → planks → shards → exit).
- **Endless seeded harbours**: type any seed (same seed, same fog).
  Corridors are carved through rock, then verified solvable by the same
  state-space BFS that powers the hint button, with an optimal length
  worth playing.
- **Three stars** per level: finish, finish near-optimally, light all
  beacons without being caught. The settlement card prints the exact
  deduction (`BEACONS 0/2 \u2192 \u22121\u2605`), so the rating always explains itself.
- **3 keeper tools** (physical, on the board): **Chalk Route** (C, 3 charges —
  a numbered gold line of the next 8 optimal steps), **Beam Preview** (B —
  ghost beam at the next angle, RISES/SINKS rings on planks), **Beast
  Intent** (V — red arrow + footprints for the beast's next tile). The
  **Route Math** panel keeps three big figures — door distance, wait
  cost and beast distance — plus a forecast line (which gate opens next,
  where the beast stands after waiting, route total), so every decision
  is arithmetic you can read at thumbnail size. One merged board pill by
  the keeper carries the over-best delta and chalk waits; a dashed arrow
  shows the next beam direction without repeating its label. The level
  menu shows a real, environment-coloured map thumbnail and one mechanism
  word per harbour, with the current harbour ringed in gold; settlement
  names the next unlock beside an enlarged endless-harbour scene.
- Undo, restart, BFS hint arrow, pause, reduce-motion toggle, and a fully
  procedural WebAudio score: layered pad chords, bass, pentatonic plucks,
  waves and a distant lighthouse bell, plus synthesized SFX for steps,
  planks, gates, shards, beacons, the beast, victory and timeout.
  Music and SFX mute independently; no audio files, no external assets.
- Keyboard (arrows/WASD, Space to wait, Z undo, R restart, H hint, C chalk, B preview, V intent),
  mouse (click a tile), and touch (swipe / tap) all play.

## How it is built

Plain static files, no build step, no network requests, no libraries.
Everything is drawn procedurally on one canvas: isometric 2.5D harbour with
layered water, coursed stone maze walls, stone piers, rising planks, striped lighthouses with
volumetric light cones, fog that thins in the beam, rain, gulls, a boat,
and a lantern-carrying keeper. All art, code, names and sounds are original
to this entry; there are no external assets.

| File | What |
| --- | --- |
| `game/index.html` | Page shell: HUD, menus, win/pause overlays |
| `game/src/logic.js` | Rules, 12 levels, state-space BFS solver, seeded generator (shared by browser + tests) |
| `game/src/render.js` | Isometric canvas renderer |
| `game/src/anim.js` | Walk springs and gait posing: velocity-preserving steps, footfalls, lantern/hat/coat secondary motion (shared by browser + tests) |
| `game/src/main.js` | Screens, input, animation, progress, screenshot staging (`?shot=cover\|map\|reward\|settle\|crossed\|urgent\|endless`) |
| `game/src/audio.js` | Procedural WebAudio sounds |
| `tests/run.mjs` | Automated tests (1,589): every level BFS-solved and replayed, maze-structure checks (wall density, dead ends, connectivity), screenshot-route staging, keeper tools, decision accounting, star-deduction labels, forecast line, focal-discipline and menu-thumbnail contracts, all-English scan, 60-seed generator sweep |
| `main.ts` | make.fun entry program: copies `game/` + `screenshots/` to the output dir, writes `dossier.json` |
| `vendor/makefun-game.ts` | Official kit library, unchanged |

## Run it

```sh
python3 -m http.server --directory game 8080   # then open http://localhost:8080
node tests/run.mjs                             # automated tests
mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts   # build the dossier
```

MIT licensed — see `LICENSE`.
