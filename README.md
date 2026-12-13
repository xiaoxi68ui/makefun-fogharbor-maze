# FOGHARBOR — turn the beam, raise the road

**124 mazes · 31 floors · 10 acts + endless · 9 keeper tools · 24 relics · 372 stars**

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
- The long climb adds **brass keys and locked doors**, paired **moon-gate
  portals**, sliding **drift stones**, one-way **currents**, **cracked
  piers** that fall behind you, collectible **light motes** and tight
  **tide-trial** clocks.

Collect every **lens shard ◆** to unlock the lighthouse door, light the
harbour **beacons ✦** for the third star, and reach the exit. The minimap
fills in as you explore; every run is step-counted against a BFS-computed
optimal route and raced against a generous **tide clock** (par time from
the optimal route) — in the final 10% the harbour turns urgent: pulsing
edges, a ticking heartbeat in the music, and fog closing in at zero.

## Content

- **124 campaign mazes on 31 floors in 10 acts** (31 floors × 4 harbours,
  wall-dense corridors, dead-end alcoves, mechanism choke points). Acts
  I–II teach beam, planks, gates, fog, beast and twin lights; Act III adds
  brass keys, Act IV moon gates, Act V drift stones and cracked piers,
  Act VI light-mote collection, Act VII tide trials, Act VIII a beast on
  every pier, Act IX anti-phase twin beams, and Act X combines every
  system on the longest harbours. Optimal routes run 16–77 steps and
  late-floor averages are far longer than early ones. The harbour atlas
  charts all 124 harbours as ticks grouped by floor, selects any of the
  31 floors, and shows its four harbours as large real map thumbnails.
- **Endless seeded harbours**: type any seed (same seed, same fog).
  Corridors are carved through rock with keys, portals, currents, cracked
  piers, drift stones and motes by seed, then verified solvable by the
  same state-space solver that powers the hint button.
- **Three stars** per level: finish, finish near-optimally, light all
  beacons without being caught. The settlement card prints the exact
  deduction (`BEACONS 0/2 \u2192 \u22121\u2605 · MOTES 3/5`), so the rating always
  explains itself; collecting every mote pays a collector bonus.
- **9 keeper tools** (physical, on the board): **Chalk Route** (C),
  **Beam Preview** (B), **Beast Intent** (V), **Tide Anchor** (T — hold
  the beam), **Fog Lantern** (F — nearby planks stay up), **Echo Whistle**
  (E — beast misses a step), **Prism Lens** (Q — beam turns back),
  **Stillwater Bell** (G — beast and drift stones freeze) and **Moon
  Hook** (J — grapple to the nearest beacon). **24 relics** are earned
  across the full campaign and apply real effects: extra tool charges, a
  longer tide clock and score bonuses. **Route Math** prints three big
  figures — door distance, wait cost, beast distance in tiles — with
  score and dead-end odds as quieter secondary figures, plus a forecast
  line, so every decision is arithmetic readable at thumbnail size.
- Undo, restart, BFS hint arrow, pause, reduce-motion toggle, and a fully
  procedural WebAudio score: layered pad chords, bass, pentatonic plucks,
  waves and a distant lighthouse bell, plus synthesized SFX for steps,
  planks, gates, shards, beacons, the beast, victory and timeout.
  Music and SFX mute independently; no audio files, no external assets.
- Keyboard (arrows/WASD, Space to wait, Z undo, R restart, H hint, C chalk, B preview, V intent, T anchor, F lantern, E whistle, Q prism, G bell, J hook),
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
| `game/src/logic.js` | Rules, 124 levels on 31 floors in 10 acts, 9 tools, 24 relics, keys/portals/drift stones/currents/cracked piers/motes/trials, score/dead-end accounting, state-space A*/BFS solver, seeded generator (shared by browser + tests) |
| `game/src/render.js` | Isometric canvas renderer |
| `game/src/anim.js` | Walk springs and gait posing: velocity-preserving steps, footfalls, lantern/hat/coat secondary motion (shared by browser + tests) |
| `game/src/main.js` | Screens, input, animation, progress, screenshot staging (`?shot=cover\|map\|reward\|settle\|crossed\|urgent\|endless`) |
| `game/src/audio.js` | Procedural WebAudio sounds |
| `tests/run.mjs` | Automated tests (11,440): every one of 124 levels solver-verified and replayed to a win, every floor 4/4 completable, campaign scale (124 mazes/31 floors/10 acts/9 tools/24 relics), each new mechanic and tool triggered, relic unlocks/mods, score/dead-end accounting, maze-structure checks, screenshot staging, all-English scan, 60-seed generator sweep |
| `main.ts` | make.fun entry program: copies `game/` + `screenshots/` to the output dir, writes `dossier.json` |
| `vendor/makefun-game.ts` | Official kit library, unchanged |

## Run it

```sh
python3 -m http.server --directory game 8080   # then open http://localhost:8080
node tests/run.mjs                             # automated tests
mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts   # build the dossier
```

MIT licensed — see `LICENSE`.
