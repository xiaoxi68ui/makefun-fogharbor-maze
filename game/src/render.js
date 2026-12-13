// Fog Harbor Lighthouse: Tidal Maze — isometric 2.5D canvas renderer.
// Everything is drawn procedurally: layered water, stone piers, floating
// planks that rise in the beam, striped lighthouses with volumetric light
// cones, fog that thins where the beam passes, rain, gulls and mist.
import { isLit, beastAt, CURRENT_DIRS, moverCells, keysHeld } from './logic.js';
import { keeperPose, clamp } from './anim.js';

const TW = 72; // base tile diamond width
// Tile height: flatter on desktop (bigger board in a wide frame), taller
// on phones, where the board is width-limited and a flat diamond leaves
// a band of empty water between the maze and the tool row. fitTransform
// sets this per frame; tileAt reads the same value, so picking matches.
let TH = 30;

// Where the EXIT pill sits. Below the door normally, above it when the
// door is low in the frame or an actor (keeper/beast feet at [x, y])
// would be covered by the pill — on the cover staging the beast stands
// exactly where the below-door pill lands, hiding the second actor.
export function exitLabelPlacement({ cx, cy, w, s, H, actors = [] }) {
  const belowY = cy + 8 * s, aboveY = cy - 52 * s;
  const overlapsAt = (labelX, labelY) => actors.filter(([ax, ay]) =>
    ax + 32 * s > labelX - w / 2 && ax - 32 * s < labelX + w / 2 &&
    ay - 74 * s < labelY + 28 * s && ay + 24 * s > labelY);
  const low = cy + 40 * s > H - 100;
  // An actor under the below-door pill lifts it above the door even if
  // a tall keeper's hat then brushes it: feet and tile stay readable.
  const above = low || overlapsAt(cx, belowY).length > 0;
  const labelY = above ? aboveY : belowY;
  // The lifted pill can still sit on the beast's face (cover staging:
  // beast two tiles west of the door). Slide it away from any actor it
  // covers, just far enough to clear him; the leader tick still names
  // the door. Clamped by the caller to the frame.
  let labelX = cx;
  for (const [ax] of overlapsAt(labelX, labelY)) {
    labelX = ax <= labelX ? ax + 32 * s + w / 2 + 4 * s : ax - 32 * s - w / 2 - 4 * s;
  }
  return { labelX, labelY, above };
}

function hash(x, y, salt = 0) {
  let h = (x * 374761393 + y * 668265263 + salt * 974634211) >>> 0;
  h = (h ^ (h >> 13)) >>> 0;
  h = Math.imul(h, 1274126177) >>> 0;
  return ((h ^ (h >> 16)) >>> 0) / 4294967296;
}
const lerp = (a, b, t) => a + (b - a) * t;
const clamp01 = (v) => Math.max(0, Math.min(1, v));

export function createRenderer(canvas) {
  const ctx = canvas.getContext('2d');
  let W = 0, H = 0, dpr = 1;
  let view = null; // last draw view, for picking
  let transform = { scale: 1, ox: 0, oy: 0 };

  function resize() {
    dpr = Math.min(2, window.devicePixelRatio || 1);
    W = canvas.clientWidth; H = canvas.clientHeight;
    canvas.width = Math.round(W * dpr);
    canvas.height = Math.round(H * dpr);
  }

  // Iso projection: grid (x east, y south) -> screen.
  function proj(x, y, z = 0) {
    const s = transform.scale;
    return [
      transform.ox + (x - y) * (TW / 2) * s,
      transform.oy + (x + y) * (TH / 2) * s - z * s,
    ];
  }

  function fitTransform(level) {
    // Big harbour: the board is the picture. Flatter tiles (TH 30), a
    // slightly shorter tower and tight HUD/tip reserves let the diamond
    // span ~82-87% of a 1280px frame instead of ~70%, with the tower
    // finial, exit label, minimap and tip bar all still in frame.
    const narrow = W < 640; // HUD wraps to two rows on phones
    TH = narrow ? 38 : 30; // taller diamonds fill the phone frame
    const isoW = (level.w + level.h) * (TW / 2);
    const headroom = 128; // lighthouse tower + roof + finial above tile (0,0)
    const isoH = (level.w + level.h - 2) * (TH / 2) + headroom + 18;
    const topReserve = narrow ? 104 : 16; // board up: sky is not the subject
    const bottomReserve = narrow ? 302 : -14; // phones: tools + Route Math own the bottom band
    const availH = Math.max(200, H - topReserve - bottomReserve);
    const zoom = view?.focus?.zoom || (narrow ? 0.99 : 1.055);
    const scale = Math.min((W * 1.02) / isoW, availH / isoH) * zoom;
    transform.scale = scale;
    // Centre the diamond: grid centre projects to ((w-h)/2*TW/2, (w+h)/2*TH/2).
    transform.ox = W / 2 - ((level.w - level.h) / 2) * (TW / 2) * scale;
    transform.oy = topReserve + headroom * scale + Math.max(0, (availH - isoH * scale) / 2);
    if (view?.focus) {
      // Close-up staging: put the focus tile at 56% x 54% of frame.
      const [fx, fy] = proj(view.focus.x, view.focus.y, 18);
      transform.ox += W * (view.focus.fx ?? 0.56) - fx;
      transform.oy += H * (view.focus.fy ?? 0.54) - fy;
    }
  }

  function diamond(cx, cy, s, shrink = 0) {
    const hw = (TW / 2 - shrink) * s, hh = (TH / 2 - shrink / 2) * s;
    ctx.beginPath();
    ctx.moveTo(cx, cy - hh);
    ctx.lineTo(cx + hw, cy);
    ctx.lineTo(cx, cy + hh);
    ctx.lineTo(cx - hw, cy);
    ctx.closePath();
  }

  // A raised iso block: top diamond plus two side faces.
  function block(x, y, zTop, depth, top, left, right, shrink = 0) {
    const s = transform.scale;
    const [cx, cy] = proj(x, y, zTop);
    const hw = (TW / 2 - shrink) * s, hh = (TH / 2 - shrink / 2) * s;
    const d = depth * s;
    ctx.fillStyle = left;
    ctx.beginPath();
    ctx.moveTo(cx - hw, cy); ctx.lineTo(cx, cy + hh);
    ctx.lineTo(cx, cy + hh + d); ctx.lineTo(cx - hw, cy + d);
    ctx.closePath(); ctx.fill();
    ctx.fillStyle = right;
    ctx.beginPath();
    ctx.moveTo(cx + hw, cy); ctx.lineTo(cx, cy + hh);
    ctx.lineTo(cx, cy + hh + d); ctx.lineTo(cx + hw, cy + d);
    ctx.closePath(); ctx.fill();
    ctx.fillStyle = top;
    diamond(cx, cy, s, shrink); ctx.fill();
    return [cx, cy];
  }

  function shade(hex, f) {
    const n = parseInt(hex.slice(1), 16);
    const r = Math.min(255, ((n >> 16) & 255) * f) | 0;
    const g = Math.min(255, ((n >> 8) & 255) * f) | 0;
    const b = Math.min(255, (n & 255) * f) | 0;
    return `rgb(${r},${g},${b})`;
  }

  // --- Scene pieces --------------------------------------------------------

  function drawSky(t, reduce) {
    const grad = ctx.createLinearGradient(0, 0, 0, H);
    grad.addColorStop(0, '#081826');
    grad.addColorStop(0.45, '#0d2a3d');
    grad.addColorStop(1, '#10394d');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, W, H);
    // Stars
    ctx.fillStyle = 'rgba(220,235,255,0.7)';
    for (let i = 0; i < 70; i++) {
      const sx = hash(i, 7) * W, sy = hash(i, 13) * H * 0.4;
      const tw = reduce ? 0.6 : 0.35 + 0.35 * Math.sin(t * 1.7 + i);
      ctx.globalAlpha = tw;
      ctx.fillRect(sx, sy, 1.6, 1.6);
    }
    ctx.globalAlpha = 1;
    // Moon with halo. At 0.86 it hid behind the Route Math panel in
    // every framed shot; 0.645 puts it in the open sky band instead.
    const mx = W * 0.645, my = H * 0.10;
    const halo = ctx.createRadialGradient(mx, my, 4, mx, my, 90);
    halo.addColorStop(0, 'rgba(240,246,255,0.16)');
    halo.addColorStop(1, 'rgba(240,246,255,0)');
    ctx.fillStyle = halo;
    ctx.fillRect(mx - 90, my - 90, 180, 180);
    ctx.fillStyle = 'rgba(220,232,242,0.55)';
    ctx.beginPath(); ctx.arc(mx, my, 15, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = 'rgba(180,195,210,0.5)';
    ctx.beginPath(); ctx.arc(mx - 7, my - 4, 4, 0, Math.PI * 2); ctx.fill();
    ctx.beginPath(); ctx.arc(mx + 6, my + 7, 3, 0, Math.PI * 2); ctx.fill();
    // Harbour town silhouette fills the sky band: rooftops + lit windows.
    ctx.fillStyle = 'rgba(7,24,36,0.85)';
    for (let i = 0; i < 26; i++) {
      const bx = (W / 26) * i + hash(i, 51) * 18, bw = 26 + hash(i, 52) * 40;
      const bh = 30 + hash(i, 53) * 62, by = H * 0.345; // skyline sits low; board owns the frame
      ctx.fillRect(bx, by - bh, bw, bh);
      ctx.beginPath(); ctx.moveTo(bx - 3, by - bh); ctx.lineTo(bx + bw / 2, by - bh - 13); ctx.lineTo(bx + bw + 3, by - bh); ctx.closePath(); ctx.fill();
      for (let wy = 0; wy < 4; wy++) for (let wx = 0; wx < 3; wx++) {
        if (hash(i * 7 + wx, wy + 60) > 0.45) {
          ctx.fillStyle = 'rgba(255,205,120,0.48)';
          ctx.fillRect(bx + 5 + wx * (bw / 3), by - bh + 8 + wy * 16, 4, 5);
          ctx.fillStyle = 'rgba(7,24,36,0.85)';
        }
      }
    }
    // Lantern strings sagging across the top corners.
    for (const [x0, x1, sag] of [[-20, W * 0.42, 46], [W * 0.58, W + 20, 52]]) {
      ctx.strokeStyle = 'rgba(180,210,230,0.35)'; ctx.lineWidth = 1.2;
      ctx.beginPath(); ctx.moveTo(x0, 58);
      ctx.quadraticCurveTo((x0 + x1) / 2, 58 + sag * 2, x1, 58); ctx.stroke();
      for (let i = 1; i < 9; i++) {
        const f = i / 9, lx = x0 + (x1 - x0) * f;
        const ly = 58 + sag * 2 * 2 * f * (1 - f) + 7;
        const sway = reduce ? 0 : Math.sin(t * 1.3 + i * 1.7) * 2;
        ctx.fillStyle = i % 2 ? 'rgba(201,154,85,0.40)' : 'rgba(176,106,88,0.36)';
        ctx.beginPath(); ctx.ellipse(lx + sway, ly, 5, 7, 0, 0, Math.PI * 2); ctx.fill();
        ctx.fillStyle = 'rgba(255,220,160,0.28)';
        ctx.beginPath(); ctx.ellipse(lx + sway, ly, 2.2, 3.4, 0, 0, Math.PI * 2); ctx.fill();
      }
    }
    // Harbour landmarks: a dock crane and clock tower break the roofline
    // so the sky band has named places, not repeated boxes.
    ctx.fillStyle = 'rgba(6,20,32,0.92)';
    const craneX = W * 0.70, craneBase = H * 0.345;
    ctx.fillRect(craneX, craneBase - 118, 7, 118);
    ctx.fillRect(craneX - 8, craneBase - 124, 96, 7);
    ctx.fillRect(craneX + 78, craneBase - 118, 3, 44);
    ctx.fillRect(craneX + 68, craneBase - 74, 22, 15); // hanging crate
    ctx.strokeStyle = 'rgba(6,20,32,0.92)'; ctx.lineWidth = 3;
    ctx.beginPath(); ctx.moveTo(craneX + 3, craneBase - 118); ctx.lineTo(craneX + 84, craneBase - 124); ctx.stroke();
    const clockX = W * 0.16, clockBase = H * 0.345;
    ctx.fillRect(clockX, clockBase - 104, 30, 104);
    ctx.beginPath(); ctx.moveTo(clockX - 4, clockBase - 104); ctx.lineTo(clockX + 15, clockBase - 132);
    ctx.lineTo(clockX + 34, clockBase - 104); ctx.closePath(); ctx.fill();
    ctx.fillStyle = 'rgba(255,217,138,0.85)';
    ctx.beginPath(); ctx.arc(clockX + 15, clockBase - 88, 8, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = 'rgba(20,32,40,0.9)'; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(clockX + 15, clockBase - 88); ctx.lineTo(clockX + 15, clockBase - 94);
    ctx.moveTo(clockX + 15, clockBase - 88); ctx.lineTo(clockX + 20, clockBase - 86); ctx.stroke();
    // Cloud bands + a gull flock: the sky band is weather, not void.
    for (let i = 0; i < 5; i++) {
      const cy2 = H * (0.05 + i * 0.055), cw = W * (0.22 + hash(i, 201) * 0.2);
      const cx2 = ((hash(i, 203) * 1.2 + (reduce ? 0 : t * 0.004 * (i + 1))) % 1.2 - 0.1) * W;
      ctx.fillStyle = `rgba(150,185,210,${0.05 + i * 0.012})`;
      for (const [ox, oy, rr] of [[0, 0, 1], [-0.32, 4, 0.7], [0.3, 5, 0.75], [0.05, -6, 0.6]]) {
        ctx.beginPath();
        ctx.ellipse(cx2 + ox * cw, cy2 + oy, cw * 0.5 * rr, 11 * rr + 5, 0, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    ctx.strokeStyle = 'rgba(215,232,245,0.55)'; ctx.lineWidth = 1.6; ctx.lineCap = 'round';
    for (let i = 0; i < 7; i++) {
      const gx = W * (0.30 + i * 0.045) + (reduce ? 0 : Math.sin(t * 0.7 + i) * 6);
      const gy = H * (0.10 + (i % 3) * 0.028) + (reduce ? 0 : Math.sin(t * 2.2 + i * 1.9) * 2.5);
      const flap = reduce ? 3 : 3 + Math.sin(t * 6 + i * 2.4) * 2.4;
      ctx.beginPath();
      ctx.moveTo(gx - 7, gy + flap); ctx.quadraticCurveTo(gx - 2, gy - 2, gx, gy);
      ctx.quadraticCurveTo(gx + 2, gy - 2, gx + 7, gy + flap);
      ctx.stroke();
    }
    // Distant sister lighthouse on the far headland, beam sweeping the
    // sky band so the top of frame has a named place, not empty night.
    const farX = W * 0.545, farBase = H * 0.345;
    ctx.fillStyle = 'rgba(8,26,38,0.9)';
    ctx.beginPath();
    ctx.moveTo(farX - 46, farBase); ctx.lineTo(farX - 14, farBase - 26);
    ctx.lineTo(farX + 20, farBase - 26); ctx.lineTo(farX + 52, farBase);
    ctx.closePath(); ctx.fill();
    ctx.fillStyle = 'rgba(216,222,226,0.78)';
    ctx.beginPath();
    ctx.moveTo(farX - 7, farBase - 24); ctx.lineTo(farX + 7, farBase - 24);
    ctx.lineTo(farX + 4.6, farBase - 74); ctx.lineTo(farX - 4.6, farBase - 74);
    ctx.closePath(); ctx.fill();
    ctx.fillStyle = 'rgba(150,62,48,0.85)';
    ctx.fillRect(farX - 6.2, farBase - 52, 12.4, 9);
    ctx.fillRect(farX - 5.2, farBase - 70, 10.4, 7);
    ctx.fillStyle = 'rgba(10,30,44,0.95)';
    ctx.fillRect(farX - 5, farBase - 82, 10, 9);
    ctx.fillStyle = 'rgba(255,217,138,0.95)';
    ctx.beginPath(); ctx.arc(farX, farBase - 77.5, 3.2, 0, Math.PI * 2); ctx.fill();
    ctx.save(); ctx.globalCompositeOperation = 'lighter';
    const sweep = reduce ? -0.5 : Math.sin(t * 0.35) * 0.55 - 0.15;
    const beamGrad = ctx.createLinearGradient(farX, farBase - 78, farX + Math.cos(sweep) * W * 0.30, farBase - 78 + Math.sin(sweep) * W * 0.30);
    beamGrad.addColorStop(0, 'rgba(255,217,138,0.20)');
    beamGrad.addColorStop(1, 'rgba(255,217,138,0)');
    ctx.fillStyle = beamGrad;
    ctx.beginPath();
    ctx.moveTo(farX, farBase - 78);
    ctx.lineTo(farX + Math.cos(sweep - 0.07) * W * 0.30, farBase - 78 + Math.sin(sweep - 0.07) * W * 0.30);
    ctx.lineTo(farX + Math.cos(sweep + 0.07) * W * 0.30, farBase - 78 + Math.sin(sweep + 0.07) * W * 0.30);
    ctx.closePath(); ctx.fill();
    ctx.restore();
    // Distant headlands
    ctx.fillStyle = 'rgba(10,32,46,0.55)';
    ctx.beginPath();
    ctx.moveTo(0, H * 0.34);
    for (let i = 0; i <= 10; i++) {
      ctx.lineTo((W / 10) * i, H * (0.30 + 0.05 * Math.sin(i * 1.9 + 2)));
    }
    ctx.lineTo(W, H * 0.42); ctx.lineTo(0, H * 0.42);
    ctx.closePath(); ctx.fill();
  }

  function drawWater(t, reduce) {
    const s = transform.scale;
    // Moon/beam reflections: broken vertical shimmer on the harbour plane,
    // so open water reads as water, not a dark void under the board.
    ctx.save(); ctx.globalCompositeOperation = 'lighter';
    for (let i = 0; i < 46; i++) {
      const gx = hash(i, 131) * (view.level.w + 8) - 4;
      const gy = hash(i, 137) * (view.level.h + 8) - 4;
      const [px, py] = proj(gx, gy, -14);
      if (px < -30 || px > W + 30 || py < H * 0.36 || py > H + 16) continue;
      const wob = reduce ? 0 : Math.sin(t * 1.4 + i * 2.1) * 3 * s;
      const len = (10 + hash(i, 139) * 26) * s;
      ctx.strokeStyle = `rgba(150,205,230,${0.05 + hash(i, 141) * 0.10})`;
      ctx.lineWidth = (1.6 + hash(i, 143) * 2.2) * s; ctx.lineCap = 'round';
      ctx.beginPath(); ctx.moveTo(px + wob, py); ctx.lineTo(px + wob + len * 0.22, py + len * 0.30); ctx.stroke();
    }
    ctx.restore();
    // Broken reflection columns under the lamp and the open exit door:
    // vertical shimmer that ties the light sources to the water.
    ctx.save(); ctx.globalCompositeOperation = 'lighter'; ctx.lineCap = 'round';
    const columns = [[view.level.light, '255,217,138', 0.16]];
    if (view.state.shardMask === (1 << view.level.shards.length) - 1)
      columns.push([view.level.exit, '90,255,190', 0.20]);
    if (view.level.light2) columns.push([view.level.light2, '159,232,216', 0.10]);
    for (const [[gx, gy], rgb, alpha] of columns) {
      const [px, py] = proj(gx, gy, -14);
      for (let i = 0; i < 16; i++) {
        const f = i / 16;
        const wob = reduce ? 0 : Math.sin(t * 1.9 + i * 1.7 + gx) * (2 + f * 7) * s;
        const len = (7 + hash(i, gx * 3 + gy) * 15) * s * (0.5 + f);
        ctx.strokeStyle = `rgba(${rgb},${(alpha * (1 - f * 0.8)).toFixed(3)})`;
        ctx.lineWidth = (1.6 + f * 2.2) * s;
        const yy = py + 8 * s + f * 118 * s;
        if (yy > H + 10) break;
        ctx.beginPath(); ctx.moveTo(px + wob - len / 2, yy);
        ctx.quadraticCurveTo(px + wob, yy + 2 * s, px + wob + len / 2, yy); ctx.stroke();
      }
    }
    ctx.restore();
    // Wave dashes scattered over the harbour plane, denser near the board.
    ctx.lineWidth = Math.max(1, 1.4 * s);
    for (let i = 0; i < 130; i++) {
      const gx = hash(i, 31) * (view.level.w + 6) - 3;
      const gy = hash(i, 47) * (view.level.h + 6) - 3;
      const [px, py] = proj(gx, gy, -14);
      if (px < -40 || px > W + 40 || py < H * 0.3 || py > H + 20) continue;
      const drift = reduce ? 0 : Math.sin(t * 0.9 + i * 1.7) * 5 * s;
      const len = (7 + hash(i, 3) * 13) * s;
      ctx.strokeStyle = `rgba(140,200,225,${0.10 + hash(i, 5) * 0.16})`;
      ctx.beginPath();
      ctx.moveTo(px + drift - len / 2, py);
      ctx.quadraticCurveTo(px + drift, py - 2.4 * s, px + drift + len / 2, py);
      ctx.stroke();
    }
  }

  function drawTile(x, y, t) {
    const { level, state, raise, gateOpen } = view;
    const s = transform.scale;
    const c = level.tiles[y][x];
    const lanternLit = state.lanternTurns > 0 &&
      Math.abs(x - state.x) + Math.abs(y - state.y) <= 2;
    const lit = isLit(level, x, y, state.a) || lanternLit;
    const fogA = lit ? 0.04 : 0.34;
    const key = x + ',' + y;
    if (c === '~') {
      // Sparse ripple rings, so open water stays calm.
      if (hash(x, y, 149) > 0.90) {
        // Channel buoy: muted rust cap, white band, ripple collar.
        const [bx, by] = proj(x, y, -12);
        const bobB = view.reduce ? 0 : Math.sin(t * 1.8 + x * 2.3 + y) * 1.8 * s;
        ctx.strokeStyle = 'rgba(170,215,238,0.30)'; ctx.lineWidth = 1.4 * s;
        ctx.beginPath(); ctx.ellipse(bx, by + 4 * s, 15 * s, 6 * s, 0, 0, Math.PI * 2); ctx.stroke();
        ctx.fillStyle = '#8a5a4c';
        ctx.beginPath(); ctx.moveTo(bx - 7 * s, by + 3 * s + bobB); ctx.lineTo(bx + 7 * s, by + 3 * s + bobB);
        ctx.lineTo(bx + 3.4 * s, by - 9 * s + bobB); ctx.lineTo(bx - 3.4 * s, by - 9 * s + bobB);
        ctx.closePath(); ctx.fill();
        ctx.fillStyle = 'rgba(235,242,248,0.75)';
        ctx.fillRect(bx - 5.2 * s, by - 3.4 * s + bobB, 10.4 * s, 2.6 * s);
        ctx.fillStyle = 'rgba(255,205,130,0.55)';
        ctx.beginPath(); ctx.arc(bx, by - 12 * s + bobB, 2.2 * s, 0, Math.PI * 2); ctx.fill();
        return;
      }
      if (hash(x, y, 55) > 0.52) {
        const [cx, cy] = proj(x, y, -13);
        ctx.strokeStyle = 'rgba(150,205,230,0.13)';
        ctx.lineWidth = 1.1 * s;
        ctx.beginPath();
        ctx.ellipse(cx, cy, TW * 0.26 * s, TH * 0.26 * s, 0, 0, Math.PI * 2);
        ctx.stroke();
      }
      return;
    }
    if (c === '#') {
      // Two kinds of rock: maze walls (touching a corridor) are tall,
      // coursed stone with a cap, so the harbour reads as a maze at a
      // glance; outer rocks stay craggy harbour silhouette with foam
      // collars and wind-bent pines.
      let touchesPath = false, touchesWater = false;
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const n = level.tiles[y + dy]?.[x + dx];
        if (n && '.pfgGLlkoODx><^v'.includes(n)) touchesPath = true;
        if (n === '~') touchesWater = true;
      }
      if (touchesPath) {
        const hgt = 30 + hash(x, y, 9) * 7;
        // Environment tint: twin-beam harbours run cooler teal, beast
        // harbours warmer slate — the 124 mazes are not one grey re-skin.
        // Four harbour families with genuinely different hues: twin-beam
        // teal, beast warm slate, fog moss-green, plain harbour blue —
        // plus a name-hash pick so neighbours never share a palette.
        const families = [
          ['#315f68', '#2a535c', '#386a73'], // twin-beam slate teal, desaturated
          ['#5d5a63', '#524f58', '#67636d'], // beast grey slate, no pink
          ['#46584e', '#3d4e44', '#506257'], // fog moss grey
          ['#38566b', '#304b5e', '#405f74'], // harbour blue grey
        ];
        const fam = level.light2 ? 0 : level.beast ? 1
          : /Fog|Channel/.test(level.name) ? 2
          : [...level.name].reduce((a, ch) => a + ch.charCodeAt(0), 0) % 2 ? 3 : 2;
        const env = families[fam];
        // District tone in 2x2 blocks (like the floor): a field of
        // walls reads as harbour districts, not repeated grey boxes.
        const tone = env[Math.floor(hash(x >> 1, y >> 1, 5) * 3) % 3];
        const base = lit ? tone : shade(tone, 0.94);
        const [cx, cy] = block(x, y, hgt, hgt + 12, shade(base, 1.52), shade(base, 0.78), shade(base, 1.0), 1.5);
        // Stone courses + staggered joints on both side faces.
        ctx.strokeStyle = 'rgba(10,20,28,0.62)';
        ctx.lineWidth = 1.1 * s;
        const hw = (TW / 2 - 1.5) * s, hh = (TH / 2 - 0.75) * s;
        for (const f of [0.34, 0.67]) {
          const dy = (hgt + 12) * f * s;
          ctx.beginPath();
          ctx.moveTo(cx - hw, cy + dy); ctx.lineTo(cx, cy + hh + dy); ctx.lineTo(cx + hw, cy + dy);
          ctx.stroke();
        }
        for (let i = -2; i <= 2; i++) {
          if (i === 0) continue;
          const jx = cx + i * hw * 0.42;
          const jy = cy + hh * (1 - Math.abs(i) * 0.42);
          ctx.beginPath();
          ctx.moveTo(jx, jy + (hgt + 12) * 0.34 * s);
          ctx.lineTo(jx, jy + (hgt + 12) * 0.67 * s);
          ctx.stroke();
        }
        // Material variation: each cap is four worn slabs, not one flat
        // diamond — quadrant tones, chipped corners, salt stains.
        for (let q = 0; q < 4; q++) {
          const qx = cx + (q % 2 ? 1 : -1) * hw * 0.26, qy = cy + (q < 2 ? -1 : 1) * hh * 0.26;
          ctx.fillStyle = q % 2 ? 'rgba(255,244,214,0.07)' : 'rgba(8,18,26,0.10)';
          ctx.beginPath(); ctx.ellipse(qx, qy, hw * 0.30, hh * 0.34, 0, 0, Math.PI * 2); ctx.fill();
        }
        if (hash(x, y, 151) > 0.66) { // salt tide-mark on the face
          ctx.fillStyle = 'rgba(225,238,246,0.16)';
          ctx.fillRect(cx - hw * 0.7, cy + hh + (hgt + 12) * 0.72 * s, hw * 1.4, 3.2 * s);
        }
        if (hash(x, y, 157) > 0.84) { // rope coil left on the cap
          ctx.strokeStyle = 'rgba(196,164,110,0.9)'; ctx.lineWidth = 2.4 * s;
          for (const rr of [8, 5.4, 2.8]) {
            ctx.beginPath(); ctx.ellipse(cx, cy - 2 * s, rr * s, rr * 0.48 * s, 0, 0, Math.PI * 2); ctx.stroke();
          }
        } else if (hash(x, y, 163) > 0.88) { // fish crate on the cap
          ctx.fillStyle = '#6e5439'; ctx.fillRect(cx - 11 * s, cy - 13 * s, 22 * s, 12 * s);
          ctx.fillStyle = '#8a6844'; ctx.fillRect(cx - 11 * s, cy - 13 * s, 22 * s, 4 * s);
          ctx.strokeStyle = 'rgba(40,26,14,0.7)'; ctx.lineWidth = 1.2 * s;
          ctx.strokeRect(cx - 11 * s, cy - 13 * s, 22 * s, 12 * s);
          ctx.beginPath(); ctx.moveTo(cx - 11 * s, cy - 7 * s); ctx.lineTo(cx + 11 * s, cy - 7 * s); ctx.stroke();
        } else if (hash(x, y, 167) > 0.90) { // salt barrel on the cap
          ctx.fillStyle = '#7a5c3d';
          ctx.beginPath(); ctx.ellipse(cx, cy - 4 * s, 9 * s, 11 * s, 0, 0, Math.PI * 2); ctx.fill();
          ctx.strokeStyle = 'rgba(40,26,14,0.75)'; ctx.lineWidth = 1.6 * s;
          for (const by2 of [-10, -4, 2]) {
            ctx.beginPath(); ctx.ellipse(cx, cy + by2 * s, 9 * s, 3.4 * s, 0, 0, Math.PI); ctx.stroke();
          }
          ctx.fillStyle = 'rgba(235,242,248,0.8)';
          ctx.beginPath(); ctx.ellipse(cx, cy - 14 * s, 6.5 * s, 2.6 * s, 0, 0, Math.PI * 2); ctx.fill();
        }
        // Cap bevel: inset sheen diamond + front lip shadow, so the top
        // reads as a cut slab with thickness, not a flat clay diamond.
        ctx.fillStyle = lit ? 'rgba(255,244,214,0.10)' : 'rgba(210,232,246,0.06)';
        diamond(cx, cy - 1.5 * s, s, 7); ctx.fill();
        ctx.strokeStyle = 'rgba(8,18,26,0.42)'; ctx.lineWidth = 1.6 * s;
        ctx.beginPath(); ctx.moveTo(cx - hw, cy); ctx.lineTo(cx, cy + hh); ctx.lineTo(cx + hw, cy); ctx.stroke();
        // Cap slab seams: cross joints so tops read as cut stone, not clay.
        ctx.strokeStyle = 'rgba(8,18,26,0.5)'; ctx.lineWidth = 1.2 * s;
        ctx.beginPath();
        ctx.moveTo(cx - hw * 0.55, cy - hh * 0.45); ctx.lineTo(cx + hw * 0.55, cy + hh * 0.45);
        ctx.moveTo(cx + hw * 0.55, cy - hh * 0.45); ctx.lineTo(cx - hw * 0.55, cy + hh * 0.45);
        ctx.stroke();
        // Cap stones: a lighter rim diamond + moss in the joints.
        ctx.strokeStyle = lit ? 'rgba(255,240,205,0.34)' : 'rgba(200,228,245,0.26)';
        ctx.lineWidth = 2.1 * s;
        diamond(cx, cy, s, 2.5); ctx.stroke();
        // Bright top-left arris + a weather crack down one face.
        ctx.strokeStyle = 'rgba(235,246,252,0.48)'; ctx.lineWidth = 1.4 * s;
        ctx.beginPath(); ctx.moveTo(cx - hw, cy); ctx.lineTo(cx, cy - hh); ctx.stroke();
        if (hash(x, y, 66) > 0.45) {
          ctx.strokeStyle = 'rgba(10,20,28,0.55)'; ctx.lineWidth = 1.2 * s;
          const kx = cx + (hash(x, y, 67) - 0.5) * hw;
          ctx.beginPath(); ctx.moveTo(kx, cy + hh * 0.4);
          ctx.lineTo(kx + 4 * s, cy + hh + (hgt * 0.3) * s);
          ctx.lineTo(kx - 2 * s, cy + hh + (hgt * 0.62) * s); ctx.stroke();
        }
        if (hash(x, y, 21) > 0.5) {
          ctx.fillStyle = lit ? 'rgba(110,160,110,0.75)' : 'rgba(70,110,80,0.7)';
          for (let i = 0; i < 3; i++) {
            const gx = cx + (hash(x, y, 30 + i) - 0.5) * TW * 0.5 * s;
            const gy = cy + (hash(x, y, 40 + i) - 0.5) * TH * 0.4 * s;
            ctx.beginPath(); ctx.ellipse(gx, gy, 4.6 * s, 2.2 * s, 0, 0, Math.PI * 2); ctx.fill();
          }
        }
        // Moss drips running down the face from the cap joints.
        ctx.strokeStyle = lit ? 'rgba(96,150,96,0.55)' : 'rgba(70,115,80,0.5)';
        ctx.lineWidth = 2.4 * s;
        for (let i = 0; i < 3; i++) {
          if (hash(x, y, 100 + i) < 0.45) continue;
          const mx2 = cx + (hash(x, y, 104 + i) - 0.5) * hw * 1.5;
          const my2 = cy + hh * (1 - Math.abs(mx2 - cx) / hw) + 2 * s;
          ctx.beginPath(); ctx.moveTo(mx2, my2);
          ctx.quadraticCurveTo(mx2 + 2 * s, my2 + hgt * 0.3 * s, mx2 - 1 * s, my2 + hgt * (0.45 + hash(x, y, 108 + i) * 0.3) * s);
          ctx.stroke();
        }
        // Brick speckle, moss drips and rare warm window slits.
        for (let i = 0; i < 11; i++) {
          const sx = cx + (hash(x, y, 80 + i) - 0.5) * TW * 0.72 * s;
          const sy = cy + hash(x, y, 90 + i) * (hgt + 8) * s;
          ctx.fillStyle = i % 3 ? 'rgba(230,242,250,0.10)' : 'rgba(90,140,95,0.28)';
          ctx.fillRect(sx, sy, 3.4 * s, 1.7 * s);
        }
        if (hash(x, y, 71) > 0.80) {
          const wx = cx + (hash(x, y, 72) - 0.5) * TW * 0.42 * s;
          const wy = cy + (hgt * 0.38) * s;
          ctx.save(); ctx.globalCompositeOperation = 'lighter';
          const wg = ctx.createRadialGradient(wx, wy, 1, wx, wy, 15 * s);
          wg.addColorStop(0, 'rgba(255,190,90,0.34)'); wg.addColorStop(1, 'rgba(255,190,90,0)');
          ctx.fillStyle = wg; ctx.fillRect(wx - 15 * s, wy - 15 * s, 30 * s, 30 * s); ctx.restore();
          ctx.fillStyle = '#d9b878'; ctx.fillRect(wx - 2.2 * s, wy - 4.5 * s, 4.4 * s, 9 * s);
          ctx.strokeStyle = 'rgba(20,32,40,0.8)'; ctx.lineWidth = 1 * s;
          ctx.strokeRect(wx - 2.2 * s, wy - 4.5 * s, 4.4 * s, 9 * s);
        }
        // A harbour lantern post on a few wall corners, warm against stone.
        if (hash(x, y, 63) > 0.92) {
          ctx.fillStyle = '#2e3c44';
          ctx.fillRect(cx - 1.6 * s, cy - 17 * s, 3.2 * s, 17 * s);
          ctx.save();
          ctx.globalCompositeOperation = 'lighter';
          const g = ctx.createRadialGradient(cx, cy - 20 * s, 1, cx, cy - 20 * s, 20 * s);
          g.addColorStop(0, 'rgba(255,205,110,0.48)');
          g.addColorStop(1, 'rgba(255,205,110,0)');
          ctx.fillStyle = g;
          ctx.fillRect(cx - 20 * s, cy - 40 * s, 40 * s, 40 * s);
          ctx.restore();
          ctx.fillStyle = '#e8d5a8';
          ctx.fillRect(cx - 3 * s, cy - 23 * s, 6 * s, 6.5 * s);
          ctx.strokeStyle = '#2e3c44';
          ctx.lineWidth = 1.3 * s;
          ctx.strokeRect(cx - 3.8 * s, cy - 24 * s, 7.6 * s, 8.5 * s);
        }
        return;
      }
      const hgt = 9 + hash(x, y, 9) * 27;
      // Outer rocks vary per tile (slate / moss / warm granite) so a
      // field of them never reads as repeated grey boxes.
      const rockKind = hash(x, y, 171);
      const base = lit
        ? (rockKind > 0.66 ? '#5d6658' : rockKind > 0.33 ? '#4d5d66' : '#66594a')
        : (rockKind > 0.66 ? '#37473e' : rockKind > 0.33 ? '#2f404b' : '#40382e');
      const [cx, cy] = block(x, y, hgt, hgt + 14, shade(base, 1.18 + hash(x, y, 173) * 0.22), shade(base, 0.72), shade(base, 0.92), 3);
      // Cap seams + moss flecks on outer rocks too: cut stone, not clay.
      ctx.strokeStyle = 'rgba(8,18,26,0.45)'; ctx.lineWidth = 1.2 * s;
      ctx.beginPath();
      ctx.moveTo(cx - TW * 0.28 * s, cy - TH * 0.22 * s); ctx.lineTo(cx + TW * 0.28 * s, cy + TH * 0.22 * s);
      ctx.moveTo(cx + TW * 0.28 * s, cy - TH * 0.22 * s); ctx.lineTo(cx - TW * 0.28 * s, cy + TH * 0.22 * s);
      ctx.stroke();
      if (hash(x, y, 177) > 0.42) {
        ctx.fillStyle = lit ? 'rgba(110,160,110,0.65)' : 'rgba(70,110,80,0.6)';
        for (let i = 0; i < 3; i++) {
          const gx = cx + (hash(x, y, 180 + i) - 0.5) * TW * 0.5 * s;
          const gy = cy + (hash(x, y, 186 + i) - 0.5) * TH * 0.4 * s;
          ctx.beginPath(); ctx.ellipse(gx, gy, 4.2 * s, 2 * s, 0, 0, Math.PI * 2); ctx.fill();
        }
      }
      if (touchesWater) {
        ctx.strokeStyle = 'rgba(190,225,242,0.28)';
        ctx.lineWidth = 1.5 * s;
        ctx.beginPath();
        ctx.ellipse(cx, cy + (hgt + 12) * s, TW * 0.44 * s, TH * 0.40 * s, 0, 0.15 * Math.PI, 0.85 * Math.PI);
        ctx.stroke();
      }
      if (hash(x, y, 31) > 0.74) {
        ctx.fillStyle = '#3a2c1c';
        ctx.fillRect(cx - 1.8 * s, cy - 12 * s, 3.6 * s, 12 * s);
        ctx.fillStyle = lit ? '#2e5d4c' : '#1f4238';
        for (let i = 0; i < 3; i++) {
          const wdt = (15 - i * 3.6) * s, yy = cy - (10 + i * 8) * s;
          ctx.beginPath();
          ctx.moveTo(cx - wdt / 2, yy); ctx.lineTo(cx + wdt / 2, yy); ctx.lineTo(cx + 2 * s, yy - 11 * s);
          ctx.closePath(); ctx.fill();
        }
      }
      ctx.fillStyle = 'rgba(255,255,255,0.10)';
      ctx.beginPath();
      ctx.moveTo(cx, cy - 8 * s); ctx.lineTo(cx + 12 * s, cy + 3 * s); ctx.lineTo(cx - 4 * s, cy + 5 * s);
      ctx.closePath(); ctx.fill();
      if (hash(x, y, 21) > 0.55) {
        ctx.strokeStyle = lit ? '#5f8a6a' : '#3d5c48';
        ctx.lineWidth = 1.6 * s;
        for (let i = -1; i <= 1; i++) {
          ctx.beginPath();
          ctx.moveTo(cx + i * 5 * s, cy - 2 * s);
          ctx.quadraticCurveTo(cx + i * 7 * s, cy - 11 * s, cx + i * 9 * s, cy - 14 * s);
          ctx.stroke();
        }
      }
      return;
    }
    if (c === '.' || c === 'k' || c === 'o' || c === 'O' || c === 'D' || c === 'x' || Object.hasOwn(CURRENT_DIRS, c)) {
      const warm = lit ? 1.18 : 0.82;
      // District tones in 2x2 blocks, not a uniform checkerboard: the
      // harbour floor breaks into worn stone districts (warm, slate,
      // moss, sand) so a wide pier field has places, not repeats.
      const district = ['#b3a58d', '#9aa08d', '#a89a7e', '#8f9aa0'][
        Math.floor(hash(x >> 1, y >> 1, 181) * 4) % 4];
      const top = shade(district, warm * ((x + y) % 2 ? 1.03 : 0.94)
        * (0.95 + hash(x, y, 4) * 0.10));
      const [cx, cy] = block(x, y, 10, 24, top, shade('#3c4a52', warm), shade('#4c5c64', warm), 1);
      // Stone seams + wet sheen in the beam.
      ctx.strokeStyle = 'rgba(20,32,40,0.35)';
      ctx.lineWidth = 1 * s;
      ctx.beginPath();
      ctx.moveTo(cx - TW * 0.25 * s, cy - TH * 0.25 * s);
      ctx.lineTo(cx + TW * 0.25 * s, cy + TH * 0.25 * s);
      ctx.moveTo(cx + TW * 0.25 * s, cy - TH * 0.25 * s);
      ctx.lineTo(cx - TW * 0.25 * s, cy + TH * 0.25 * s);
      ctx.stroke();
      if (lit) {
        ctx.fillStyle = 'rgba(255,217,138,0.13)';
        diamond(cx, cy, s, 1); ctx.fill();
      }
      if (hash(x, y, 167) > 0.78) { // rain puddle catching the beam
        ctx.fillStyle = lit ? 'rgba(255,217,138,0.30)' : 'rgba(150,195,225,0.20)';
        ctx.beginPath();
        ctx.ellipse(cx + (hash(x, y, 169) - 0.5) * 18 * s, cy + 2 * s, 13 * s, 5 * s, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = 'rgba(255,255,255,0.35)';
        ctx.beginPath(); ctx.ellipse(cx - 4 * s, cy, 5 * s, 1.8 * s, 0, 0, Math.PI * 2); ctx.fill();
      }
      if (c === '.') {
        // Painted harbour markings + iron drains on a few floor tiles:
        // muted wayfinding paint, never a second saturated focal.
        const mark = hash(x, y, 191);
        if (mark > 0.86) {
          ctx.strokeStyle = lit ? 'rgba(120,190,180,0.55)' : 'rgba(90,150,145,0.42)';
          ctx.lineWidth = 3 * s; ctx.lineCap = 'round';
          ctx.beginPath();
          ctx.moveTo(cx - TW * 0.30 * s, cy + TH * 0.10 * s);
          ctx.lineTo(cx + TW * 0.30 * s, cy - TH * 0.10 * s);
          ctx.stroke();
        } else if (mark > 0.76) {
          ctx.fillStyle = 'rgba(28,38,44,0.72)';
          ctx.beginPath(); ctx.ellipse(cx, cy + 2 * s, 10 * s, 4.6 * s, 0, 0, Math.PI * 2); ctx.fill();
          ctx.strokeStyle = 'rgba(190,215,230,0.38)'; ctx.lineWidth = 1.2 * s;
          for (const gx of [-6, -2, 2, 6]) {
            ctx.beginPath(); ctx.moveTo(cx + gx * s, cy - 1.5 * s);
            ctx.lineTo(cx + gx * s, cy + 5.5 * s); ctx.stroke();
          }
        }
        drawPierDecor(x, y, cx, cy, lit, t);
      } else drawMechanicTile(x, y, c, cx, cy, lit, t);
    } else if (c === 'p' || c === 'f') {
      const r = raise.get(key) ?? (lit ? 1 : 0);
      if (c === 'f' && r < 0.04) {
        // Fog plank fully hidden: only a suspicious ripple + fog puff.
        const [cx, cy] = proj(x, y, -12);
        ctx.strokeStyle = 'rgba(190,215,235,0.28)';
        ctx.lineWidth = 1.4 * s;
        ctx.beginPath();
        ctx.ellipse(cx, cy, TW * 0.34 * s, TH * 0.34 * s, 0, 0, Math.PI * 2);
        ctx.stroke();
        return;
      }
      const bob = view.reduce ? 0 : Math.sin(t * 1.6 + (x + y) * 1.3) * 1.6;
      // A boot landing dips the plank; the spring in main.js rebounds it.
      const dip = view.plankDip?.get(key)?.value ?? 0;
      const z = lerp(-9, 7, r) + bob * r - dip * 2.6;
      const wood = c === 'f' ? '#7d6a52' : '#8a6844';
      const warm = lit ? 1.22 : 0.8;
      const [cx, cy] = block(x, y, z, 7, shade(wood, warm), shade('#5d4630', warm), shade('#6e5439', warm), 4);
      // Plank slats + rope lashings.
      ctx.strokeStyle = 'rgba(40,26,14,0.55)';
      ctx.lineWidth = 1.3 * s;
      for (const f of [-0.22, 0, 0.22]) {
        ctx.beginPath();
        ctx.moveTo(cx - TW * 0.36 * s, cy + f * TH * s);
        ctx.lineTo(cx + TW * 0.36 * s, cy + f * TH * s + TH * 0.36 * s * 0);
        ctx.stroke();
      }
      ctx.strokeStyle = 'rgba(52,34,18,0.45)'; ctx.lineWidth = 1 * s;
      for (let gi = 0; gi < 3; gi++) { // wood grain following the slats
        const gy = cy + (gi - 1) * TH * 0.16 * s;
        ctx.beginPath(); ctx.moveTo(cx - TW * 0.32 * s, gy);
        ctx.quadraticCurveTo(cx, gy + (hash(x, y, 171 + gi) - 0.5) * 5 * s, cx + TW * 0.32 * s, gy);
        ctx.stroke();
      }
      ctx.fillStyle = 'rgba(255,240,200,0.85)';
      for (const f of [-0.3, 0.3]) {
        ctx.beginPath(); ctx.arc(cx + f * TW * s, cy, 1.8 * s, 0, Math.PI * 2); ctx.fill();
      }
      if (lit && r > 0.6) {
        ctx.fillStyle = 'rgba(255,217,138,0.16)';
        diamond(cx, cy, s, 4); ctx.fill();
      }
      // Waterline foam when half-sunk.
      if (r > 0.05 && r < 0.95) {
        ctx.strokeStyle = 'rgba(200,230,245,0.5)';
        ctx.lineWidth = 1.6 * s;
        ctx.beginPath();
        ctx.ellipse(cx, cy + 9 * s, TW * 0.42 * s, TH * 0.42 * s, 0, 0, Math.PI * 2);
        ctx.stroke();
      }
    } else if (c === 'g' || c === 'G') {
      const open = gateOpen.get(key) ?? ((c === 'g') === (state.a % 2 === 0) ? 1 : 0);
      const accent = c === 'g' ? '#4d8f83' : '#a8895a';
      const [cx, cy] = block(x, y, 4, 18, shade('#54626a', lit ? 1.15 : 0.85), '#36444c', '#43535c', 2);
      // Two posts + sluice bars that sink when open.
      const postH = 34 * s;
      for (const side of [-1, 1]) {
        const px = cx + side * TW * 0.34 * s;
        ctx.fillStyle = '#4a3a28';
        ctx.fillRect(px - 3 * s, cy - postH, 6 * s, postH + 4 * s);
        ctx.fillStyle = accent;
        ctx.beginPath(); ctx.arc(px, cy - postH - 3 * s, 4.2 * s, 0, Math.PI * 2); ctx.fill();
        if (open > 0.5) {
          const g = ctx.createRadialGradient(px, cy - postH - 3 * s, 1, px, cy - postH - 3 * s, 16 * s);
          g.addColorStop(0, accent + 'aa'); g.addColorStop(1, accent + '00');
          ctx.fillStyle = g;
          ctx.fillRect(px - 16 * s, cy - postH - 19 * s, 32 * s, 32 * s);
        }
      }
      // Crossbeam joining the posts, with a hanging sign disc.
      ctx.fillStyle = '#4a3a28';
      ctx.fillRect(cx - TW * 0.40 * s, cy - postH - 9 * s, TW * 0.80 * s, 6 * s);
      ctx.fillStyle = accent;
      ctx.beginPath(); ctx.arc(cx, cy - postH - 6 * s, 4.6 * s, 0, Math.PI * 2); ctx.fill();
      const barTop = cy - postH + (1 - open) * 6 * s;
      const barH = (postH - 8 * s) * (1 - open * 0.92);
      ctx.fillStyle = shade(accent, 0.78);
      for (let i = 0; i < 4; i++) {
        const bx = cx + (i - 1.5) * TW * 0.17 * s;
        ctx.fillRect(bx - 3.1 * s, barTop, 6.2 * s, Math.max(0, barH));
      }
      if (barH > 6 * s) {
        ctx.fillStyle = 'rgba(8,26,39,0.35)';
        ctx.fillRect(cx - TW * 0.30 * s, barTop + barH * 0.45, TW * 0.60 * s, 3.4 * s);
      }
      ctx.fillStyle = 'rgba(235,242,248,0.55)';
      ctx.font = `700 ${10 * s}px system-ui, sans-serif`;
      ctx.textAlign = 'center';
      ctx.fillText(open > 0.5 ? 'OPEN' : state.anchored ? 'OPENS IN 2' : 'OPENS IN 1', cx, cy + 16 * s);
      // Progress ring on the sign disc: arc = how open the sluice is.
      ctx.strokeStyle = accent; ctx.lineWidth = 2.6 * s;
      ctx.beginPath();
      ctx.arc(cx, cy - postH - 6 * s, 8 * s, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * Math.max(0.04, open));
      ctx.stroke();
    }
    // Fog veil over unlit tiles (thins in the beam).
    if (fogA > 0.05 && c !== '~') {
      const [cx, cy] = proj(x, y, c === 'p' || c === 'f' || c === 'g' || c === 'G' ? 8 : 11);
      ctx.fillStyle = `rgba(168,190,208,${fogA * 0.55})`;
      diamond(cx, cy, s, 0); ctx.fill();
    }
  }


  // Long-campaign systems, drawn as physical harbour objects with muted
  // materials: brass key, iron locked door, moon-gate rings, current
  // chevrons and cracked stone. EXIT green stays the saturated focal.
  function drawMechanicTile(x, y, c, cx, cy, lit, t) {
    const { level, state } = view;
    const s = transform.scale;
    const bob = view.reduce ? 0 : Math.sin(t * 2.1 + x * 1.4 + y) * 2.2 * s;
    if (c === 'k') {
      const i = level.keys.findIndex(([kx, ky]) => kx === x && ky === y);
      const taken = i >= 0 && (state.keyMask & (1 << i));
      ctx.save(); ctx.globalAlpha = taken ? 0.22 : 1;
      ctx.strokeStyle = '#c9a45c'; ctx.fillStyle = '#c9a45c'; ctx.lineWidth = 3 * s;
      ctx.beginPath(); ctx.arc(cx - 7 * s, cy - 18 * s + bob, 6 * s, 0, Math.PI * 2); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(cx - 2 * s, cy - 14 * s + bob);
      ctx.lineTo(cx + 13 * s, cy - 2 * s + bob); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(cx + 8 * s, cy - 6 * s + bob); ctx.lineTo(cx + 8 * s, cy + 1 * s + bob);
      ctx.moveTo(cx + 13 * s, cy - 2 * s + bob); ctx.lineTo(cx + 13 * s, cy + 5 * s + bob); ctx.stroke();
      ctx.restore();
    } else if (c === 'D') {
      const i = level.doorIndex.get(x + ',' + y) ?? -1;
      const open = i >= 0 && (state.openedMask & (1 << i));
      const sink = open ? 24 * s : 0;
      for (const side of [-1, 1]) {
        ctx.fillStyle = '#3d4a52';
        ctx.fillRect(cx + side * 20 * s - 4 * s, cy - 42 * s, 8 * s, 44 * s);
        ctx.fillStyle = '#8a94a0';
        ctx.beginPath(); ctx.arc(cx + side * 20 * s, cy - 45 * s, 5 * s, 0, Math.PI * 2); ctx.fill();
      }
      ctx.fillStyle = '#4a3a28'; ctx.fillRect(cx - 24 * s, cy - 48 * s, 48 * s, 7 * s);
      ctx.save(); ctx.beginPath(); ctx.rect(cx - 20 * s, cy - 44 * s, 40 * s, 46 * s); ctx.clip();
      const grad = ctx.createLinearGradient(cx - 18 * s, cy, cx + 18 * s, cy);
      grad.addColorStop(0, '#4c4238'); grad.addColorStop(0.5, '#6b5b48'); grad.addColorStop(1, '#453a30');
      ctx.fillStyle = grad; ctx.fillRect(cx - 18 * s, cy - 42 * s + sink, 36 * s, 44 * s);
      ctx.strokeStyle = 'rgba(20,16,12,0.65)'; ctx.lineWidth = 1.6 * s;
      for (const fx of [-9, 0, 9]) {
        ctx.beginPath(); ctx.moveTo(cx + fx * s, cy - 42 * s + sink);
        ctx.lineTo(cx + fx * s, cy + 2 * s + sink); ctx.stroke();
      }
      ctx.fillStyle = 'rgba(30,36,42,0.9)';
      ctx.fillRect(cx - 18 * s, cy - 30 * s + sink, 36 * s, 4 * s);
      ctx.fillRect(cx - 18 * s, cy - 12 * s + sink, 36 * s, 4 * s);
      ctx.restore();
      if (!open) {
        ctx.fillStyle = '#c9a45c';
        ctx.beginPath(); ctx.arc(cx, cy - 20 * s, 5 * s, 0, Math.PI * 2); ctx.fill();
        ctx.fillRect(cx - 1.8 * s, cy - 20 * s, 3.6 * s, 8 * s);
        ctx.fillStyle = 'rgba(235,242,248,0.62)';
        ctx.font = `800 ${9 * s}px system-ui, sans-serif`; ctx.textAlign = 'center';
        ctx.fillText(keysHeld(state) > 0 ? 'KEY READY' : 'LOCKED', cx, cy + 15 * s);
      }
    } else if (c === 'o' || c === 'O') {
      const spin = view.reduce ? 0.4 : t * 0.9 + (c === 'o' ? 0 : Math.PI);
      ctx.save(); ctx.globalCompositeOperation = 'lighter';
      const glow = ctx.createRadialGradient(cx, cy - 18 * s, 1, cx, cy - 18 * s, 30 * s);
      glow.addColorStop(0, 'rgba(190,205,235,0.34)'); glow.addColorStop(1, 'rgba(190,205,235,0)');
      ctx.fillStyle = glow; ctx.fillRect(cx - 30 * s, cy - 48 * s, 60 * s, 60 * s); ctx.restore();
      ctx.strokeStyle = 'rgba(205,218,240,0.88)'; ctx.lineWidth = 3.2 * s;
      ctx.beginPath(); ctx.ellipse(cx, cy - 24 * s, 19 * s, 27 * s, 0, 0, Math.PI * 2); ctx.stroke();
      ctx.strokeStyle = 'rgba(150,170,205,0.65)'; ctx.lineWidth = 2 * s;
      for (let i = 0; i < 3; i++) {
        const a = spin + i * Math.PI * 2 / 3;
        ctx.beginPath();
        ctx.arc(cx + Math.cos(a) * 19 * s, cy - 24 * s + Math.sin(a) * 27 * s, 3.2 * s, 0, Math.PI * 2);
        ctx.stroke();
      }
      ctx.fillStyle = '#dfe8f5'; ctx.font = `900 ${17 * s}px system-ui, sans-serif`;
      ctx.textAlign = 'center'; ctx.fillText('☾', cx, cy - 18 * s);
    } else if (Object.hasOwn(CURRENT_DIRS, c)) {
      const [dx, dy] = CURRENT_DIRS[c];
      const vx = (dx - dy) * 0.72, vy = (dx + dy) * 0.36;
      const flow = view.reduce ? 0 : (t * 0.55 + hash(x, y, 12)) % 1;
      ctx.strokeStyle = lit ? 'rgba(190,225,245,0.82)' : 'rgba(150,195,225,0.58)';
      ctx.lineWidth = 2.6 * s; ctx.lineCap = 'round';
      for (let i = 0; i < 3; i++) {
        const f = ((flow + i / 3) % 1) - 0.5;
        const px = cx + vx * f * 44 * s, py = cy + vy * f * 44 * s;
        const pxn = -vy, pyn = vx;
        ctx.beginPath();
        ctx.moveTo(px - vx * 7 * s - pxn * 6 * s, py - vy * 7 * s - pyn * 6 * s);
        ctx.lineTo(px + vx * 7 * s, py + vy * 7 * s);
        ctx.lineTo(px - vx * 7 * s + pxn * 6 * s, py - vy * 7 * s + pyn * 6 * s);
        ctx.stroke();
      }
    } else if (c === 'x') {
      const i = level.crackedIndex.get(x + ',' + y) ?? -1;
      const broken = i >= 0 && (state.crackedMask & (1 << i));
      if (broken) {
        ctx.fillStyle = 'rgba(10,38,56,0.92)'; diamond(cx, cy, s, 3); ctx.fill();
        ctx.strokeStyle = 'rgba(190,225,242,0.42)'; ctx.lineWidth = 1.6 * s;
        ctx.beginPath(); ctx.ellipse(cx, cy + 2 * s, 20 * s, 8 * s, 0, 0, Math.PI * 2); ctx.stroke();
        ctx.fillStyle = '#6d6252';
        for (const [ox, oy] of [[-14, 2], [10, -3], [16, 5]]) {
          ctx.beginPath(); ctx.ellipse(cx + ox * s, cy + oy * s, 6 * s, 3 * s, 0.4, 0, Math.PI * 2); ctx.fill();
        }
      } else {
        ctx.strokeStyle = 'rgba(28,24,20,0.82)'; ctx.lineWidth = 1.8 * s;
        const cracks = [[-20,0,-6,-3,4,1,20,-2],[-4,-8,0,-2,-3,5,2,9],[8,-7,5,-1,11,4]];
        for (const pts of cracks) {
          ctx.beginPath(); ctx.moveTo(cx + pts[0] * s, cy + pts[1] * s);
          for (let j = 2; j < pts.length; j += 2) ctx.lineTo(cx + pts[j] * s, cy + pts[j + 1] * s);
          ctx.stroke();
        }
      }
    }
    void lit;
  }

  function drawMotes(t) {
    const { level, state } = view;
    const s = transform.scale;
    (level.motes || []).forEach(([x, y], i) => {
      if (state.moteMask & (1 << i)) return;
      const bob = view.reduce ? 0 : Math.sin(t * 2.6 + i * 1.7) * 3 * s;
      const [cx, cy] = proj(x, y, 24);
      ctx.save(); ctx.globalCompositeOperation = 'lighter';
      const glow = ctx.createRadialGradient(cx, cy + bob, 1, cx, cy + bob, 17 * s);
      glow.addColorStop(0, 'rgba(255,226,160,0.72)'); glow.addColorStop(1, 'rgba(255,226,160,0)');
      ctx.fillStyle = glow; ctx.fillRect(cx - 17 * s, cy - 17 * s + bob, 34 * s, 34 * s); ctx.restore();
      ctx.fillStyle = '#ffe9b0';
      ctx.beginPath(); ctx.arc(cx, cy + bob, 3.4 * s, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = 'rgba(255,233,176,0.55)'; ctx.lineWidth = 1.4 * s;
      ctx.beginPath(); ctx.ellipse(cx, cy + 13 * s, 11 * s, 4.5 * s, 0, 0, Math.PI * 2); ctx.stroke();
    });
  }

  function drawMovers(t) {
    const { level, state } = view;
    if (!(level.movers || []).length || state.won) return;
    const s = transform.scale;
    level.movers.forEach((mover, i) => {
      // Track rails on both cells.
      for (const [tx, ty] of mover.path) {
        const [cx, cy] = proj(tx, ty, 11);
        ctx.strokeStyle = 'rgba(52,64,72,0.85)'; ctx.lineWidth = 2.4 * s;
        ctx.beginPath(); ctx.moveTo(cx - 18 * s, cy + 5 * s); ctx.lineTo(cx + 18 * s, cy + 5 * s); ctx.stroke();
        ctx.fillStyle = '#5d4a34';
        for (const ox of [-14, -5, 5, 14]) ctx.fillRect(cx + ox * s - 2 * s, cy + 2 * s, 4 * s, 6 * s);
      }
      const pos = view.moverPos?.[i] || moverCells(level, state.moverPhase || 0)[i];
      const grind = view.reduce ? 0 : Math.sin(t * 7 + i * 2) * 0.5 * s;
      const [cx, cy] = block(pos[0], pos[1], 30, 34, '#77828c', '#46525c', '#59666f', 7);
      ctx.strokeStyle = 'rgba(18,28,36,0.62)'; ctx.lineWidth = 1.4 * s;
      ctx.beginPath(); ctx.moveTo(cx - 20 * s, cy + 12 * s + grind); ctx.lineTo(cx + 20 * s, cy + 12 * s + grind); ctx.stroke();
      ctx.fillStyle = 'rgba(52,64,72,0.95)';
      ctx.fillRect(cx - 21 * s, cy + 20 * s, 42 * s, 5 * s);
      ctx.fillStyle = '#c9a45c';
      for (const ox of [-15, 0, 15]) { ctx.beginPath(); ctx.arc(cx + ox * s, cy + 22.5 * s, 2 * s, 0, Math.PI * 2); ctx.fill(); }
      ctx.fillStyle = 'rgba(235,242,248,0.55)';
      ctx.font = `800 ${8.5 * s}px system-ui, sans-serif`; ctx.textAlign = 'center';
      ctx.fillText(state.freezeTurns > 0 ? 'FROZEN' : 'DRIFT', cx, cy - 8 * s);
    });
  }

  function drawPierDecor(x, y, cx, cy, lit, t) {
    const { level, state } = view;
    const s = transform.scale;
    const special = (x === level.start[0] && y === level.start[1]) ||
      (x === level.exit[0] && y === level.exit[1]) ||
      level.shards.some(([sx, sy]) => sx === x && sy === y) ||
      level.beacons.some(([bx, by]) => bx === x && by === y);
    if (special) return;
    const h = hash(x, y, 77);
    const ox = (hash(x, y, 78) - 0.5) * TW * 0.4 * s;
    const oy = (hash(x, y, 79) - 0.5) * TH * 0.3 * s;
    if (h > 0.79) {
      // Crate with cross brace.
      const w = 17 * s, hh = 15 * s;
      ctx.fillStyle = shade('#7a5c3a', lit ? 1.15 : 0.8);
      ctx.fillRect(cx + ox - w / 2, cy + oy - hh, w, hh);
      ctx.strokeStyle = 'rgba(40,26,14,0.7)';
      ctx.lineWidth = 1.4 * s;
      ctx.strokeRect(cx + ox - w / 2, cy + oy - hh, w, hh);
      ctx.beginPath();
      ctx.moveTo(cx + ox - w / 2, cy + oy - hh); ctx.lineTo(cx + ox + w / 2, cy + oy);
      ctx.moveTo(cx + ox + w / 2, cy + oy - hh); ctx.lineTo(cx + ox - w / 2, cy + oy);
      ctx.stroke();
    } else if (h > 0.64) {
      // Barrel with iron bands.
      const w = 13 * s, hh = 17 * s;
      ctx.fillStyle = shade('#6e5136', lit ? 1.15 : 0.8);
      ctx.beginPath();
      ctx.ellipse(cx + ox, cy + oy - hh, w / 2, w / 4, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillRect(cx + ox - w / 2, cy + oy - hh, w, hh);
      ctx.fillStyle = 'rgba(30,40,48,0.8)';
      ctx.fillRect(cx + ox - w / 2, cy + oy - hh * 0.72, w, 2.4 * s);
      ctx.fillRect(cx + ox - w / 2, cy + oy - hh * 0.28, w, 2.4 * s);
    } else if (h > 0.50) {
      // Mooring bollard.
      ctx.fillStyle = '#2e3c44';
      ctx.fillRect(cx + ox - 3.4 * s, cy + oy - 11 * s, 6.8 * s, 11 * s);
      ctx.beginPath();
      ctx.ellipse(cx + ox, cy + oy - 11 * s, 5 * s, 2.6 * s, 0, 0, Math.PI * 2);
      ctx.fill();
    }
    void state; void t;
  }

  function drawBeam(light, angleFloat, color) {
    const { level } = view;
    const s = transform.scale;
    const lampZ = 112;
    const [lx, ly] = proj(light[0], light[1], lampZ);
    const theta = angleFloat * Math.PI / 4;
    const range = level.range;
    // Wedge endpoints in grid space, projected (iso squash does the rest).
    const pts = [];
    const steps = 14;
    for (let i = 0; i <= steps; i++) {
      const a = theta - level.cone + (2 * level.cone * i) / steps;
      pts.push(proj(light[0] + Math.cos(a) * range, light[1] + Math.sin(a) * range, 6));
    }
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    const grad = ctx.createRadialGradient(lx, ly, 6, lx, ly, range * TW * 0.62 * s);
    grad.addColorStop(0, color + '55');
    grad.addColorStop(0.55, color + '2a');
    grad.addColorStop(1, color + '00');
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.moveTo(lx, ly);
    for (const [px, py] of pts) ctx.lineTo(px, py);
    ctx.closePath();
    ctx.fill();
    // Bright core along the centre line.
    const [ex, ey] = proj(light[0] + Math.cos(theta) * range, light[1] + Math.sin(theta) * range, 6);
    const core = ctx.createLinearGradient(lx, ly, ex, ey);
    core.addColorStop(0, color + '66');
    core.addColorStop(1, color + '00');
    ctx.strokeStyle = core;
    ctx.lineWidth = 13 * s;
    ctx.lineCap = 'round';
    ctx.beginPath(); ctx.moveTo(lx, ly); ctx.lineTo(ex, ey); ctx.stroke();
    // Lamp glow.
    const glow = ctx.createRadialGradient(lx, ly, 1, lx, ly, 46 * s);
    glow.addColorStop(0, 'rgba(255,240,200,0.95)');
    glow.addColorStop(0.35, color + '88');
    glow.addColorStop(1, color + '00');
    ctx.fillStyle = glow;
    ctx.fillRect(lx - 46 * s, ly - 46 * s, 92 * s, 92 * s);
    ctx.restore();
  }

  function drawLighthouse(light, main, t) {
    const s = transform.scale;
    const [cx, baseY] = proj(light[0], light[1], 14);
    const towerH = (main ? 88 : 78) * s;
    const baseW = 30 * s, topW = 19 * s;
    // Rocky plinth.
    block(light[0], light[1], 14, 26, '#55646c', '#39474f', '#46565f', 2);
    // Tapered striped tower (clipped trapezoid, bands follow the taper).
    const bands = 5;
    for (let i = 0; i < bands; i++) {
      const f0 = i / bands, f1 = (i + 1) / bands;
      const y0 = baseY - towerH * f0, y1 = baseY - towerH * f1;
      const w0 = lerp(baseW, topW, f0), w1 = lerp(baseW, topW, f1);
      ctx.fillStyle = i % 2 === 0
        ? (main ? '#e8e2d4' : '#dfe9e4')
        : (main ? '#9a4a3c' : '#3d6e66');
      ctx.beginPath();
      ctx.moveTo(cx - w0 / 2, y0); ctx.lineTo(cx + w0 / 2, y0);
      ctx.lineTo(cx + w1 / 2, y1); ctx.lineTo(cx - w1 / 2, y1);
      ctx.closePath(); ctx.fill();
      // Cylindrical shading: dark edge, bright spine.
      ctx.fillStyle = 'rgba(10,25,35,0.28)';
      ctx.beginPath();
      ctx.moveTo(cx + w0 * 0.18, y0); ctx.lineTo(cx + w0 / 2, y0);
      ctx.lineTo(cx + w1 / 2, y1); ctx.lineTo(cx + w1 * 0.18, y1);
      ctx.closePath(); ctx.fill();
      ctx.fillStyle = 'rgba(255,255,255,0.20)';
      ctx.beginPath();
      ctx.moveTo(cx - w0 * 0.30, y0); ctx.lineTo(cx - w0 * 0.08, y0);
      ctx.lineTo(cx - w1 * 0.08, y1); ctx.lineTo(cx - w1 * 0.30, y1);
      ctx.closePath(); ctx.fill();
    }
    // Windows up the tower, warmly lit.
    ctx.fillStyle = '#ffd98a';
    for (const f of [0.28, 0.55, 0.8]) {
      const wy = baseY - towerH * f;
      ctx.fillRect(cx - 2.6 * s, wy - 4 * s, 5.2 * s, 8 * s);
    }
    // Gallery + lamp room + roof.
    const gy = baseY - towerH;
    ctx.fillStyle = '#2e3c44';
    ctx.fillRect(cx - topW * 0.72, gy - 5 * s, topW * 1.44, 5 * s);
    ctx.strokeStyle = 'rgba(220,235,245,0.8)';
    ctx.lineWidth = 1.2 * s;
    for (let i = -3; i <= 3; i++) {
      ctx.beginPath();
      ctx.moveTo(cx + i * topW * 0.2, gy - 5 * s);
      ctx.lineTo(cx + i * topW * 0.2, gy - 13 * s);
      ctx.stroke();
    }
    const lampY = gy - 13 * s;
    const flicker = view.reduce ? 1 : 0.92 + 0.08 * Math.sin(t * 9 + (main ? 0 : 2));
    ctx.fillStyle = `rgba(255,224,150,${flicker})`;
    ctx.fillRect(cx - topW * 0.34, lampY - 15 * s, topW * 0.68, 15 * s);
    ctx.strokeStyle = '#2e3c44';
    ctx.lineWidth = 2 * s;
    ctx.strokeRect(cx - topW * 0.34, lampY - 15 * s, topW * 0.68, 15 * s);
    ctx.beginPath();
    ctx.moveTo(cx, lampY - 15 * s); ctx.lineTo(cx, lampY);
    ctx.stroke();
    ctx.fillStyle = main ? '#7d4034' : '#335c55';
    ctx.beginPath();
    ctx.moveTo(cx - topW * 0.55, lampY - 15 * s);
    ctx.lineTo(cx + topW * 0.55, lampY - 15 * s);
    ctx.lineTo(cx, lampY - 31 * s);
    ctx.closePath(); ctx.fill();
    ctx.fillStyle = '#ffd98a';
    ctx.beginPath(); ctx.arc(cx, lampY - 33 * s, 2.6 * s, 0, Math.PI * 2); ctx.fill();
  }

  function drawExit(t) {
    const { level, state } = view;
    const s = transform.scale;
    const [ex, ey] = level.exit;
    const unlocked = state.shardMask === (1 << level.shards.length) - 1;
    const [cx, cy] = proj(ex, ey, 10);
    // Light pillar when the door is open.
    if (unlocked) {
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      const pulse = view.reduce ? 0.62 : 0.55 + 0.16 * Math.sin(t * 2.6);
      const grad = ctx.createLinearGradient(cx, cy - 120 * s, cx, cy);
      grad.addColorStop(0, 'rgba(60,255,170,0)');
      grad.addColorStop(1, `rgba(60,255,170,${pulse + 0.38})`);
      ctx.fillStyle = grad;
      ctx.fillRect(cx - 31 * s, cy - 205 * s, 62 * s, 205 * s);
      ctx.fillStyle = `rgba(190,255,225,${pulse * 0.55})`;
      ctx.fillRect(cx - 11 * s, cy - 205 * s, 22 * s, 205 * s);
      ctx.restore();
    }
    if (unlocked && !view.reduce) {
      // Rising motes in the light pillar: the open door advertises itself.
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      for (let i = 0; i < 14; i++) {
        const ph = (t * 0.16 + hash(i, 91)) % 1;
        const px = cx + (hash(i, 92) - 0.5) * 30 * s + Math.sin(t * 1.7 + i * 2.3) * 3 * s;
        const py = cy - ph * 140 * s;
        ctx.globalAlpha = Math.sin(ph * Math.PI) * 0.9;
        ctx.fillStyle = i % 3 ? '#ffd98a' : '#7de8ff';
        ctx.beginPath(); ctx.arc(px, py, (1.4 + hash(i, 93) * 1.8) * s, 0, Math.PI * 2); ctx.fill();
      }
      ctx.restore();
    }
    // Stone arch + door.
    const w = 37 * s, h = 55 * s;
    ctx.fillStyle = '#5d6d75';
    ctx.beginPath();
    ctx.moveTo(cx - w / 2, cy);
    ctx.lineTo(cx - w / 2, cy - h * 0.62);
    ctx.quadraticCurveTo(cx, cy - h * 1.12, cx + w / 2, cy - h * 0.62);
    ctx.lineTo(cx + w / 2, cy);
    ctx.closePath(); ctx.fill();
    ctx.fillStyle = unlocked ? '#3dffb0' : '#3a2c1c';
    ctx.beginPath();
    ctx.moveTo(cx - w * 0.32, cy);
    ctx.lineTo(cx - w * 0.32, cy - h * 0.58);
    ctx.quadraticCurveTo(cx, cy - h * 0.92, cx + w * 0.32, cy - h * 0.58);
    ctx.lineTo(cx + w * 0.32, cy);
    ctx.closePath(); ctx.fill();
    if (!unlocked) {
      ctx.strokeStyle = 'rgba(255,217,138,0.8)';
      ctx.lineWidth = 1.6 * s;
      ctx.beginPath(); ctx.arc(cx, cy - h * 0.42, 4.6 * s, 0, Math.PI * 2); ctx.stroke();
      ctx.fillStyle = '#ffd98a';
      ctx.fillRect(cx - 1.2 * s, cy - h * 0.42, 2.4 * s, 6 * s);
    }
    // Shard pips above the arch: filled = collected.
    level.shards.forEach((_, i) => {
      const px = cx + (i - (level.shards.length - 1) / 2) * 13 * s;
      const py = cy - h * 1.16;
      ctx.save();
      ctx.translate(px, py);
      ctx.rotate(Math.PI / 4);
      ctx.fillStyle = (state.shardMask & (1 << i)) ? '#7de8ff' : 'rgba(160,190,210,0.35)';
      ctx.fillRect(-3.6 * s, -3.6 * s, 7.2 * s, 7.2 * s);
      ctx.restore();
    });
    void unlocked; // label drawn in drawExitLabel, above the towers
  }

  // Exit label with a dark pill, drawn after towers/actors so the second
  // lighthouse can never occlude it — the goal must always read clearly.
  function drawExitLabel() {
    if (view.state.won || view.noExitLabel) return; // settlement/split: no exit tag
    const { level, state } = view;
    const s = transform.scale;
    const unlocked = state.shardMask === (1 << level.shards.length) - 1;
    const [doorX, cy] = proj(level.exit[0], level.exit[1], 10);
    const text = unlocked ? 'EXIT — OPEN' : 'LOCKED — NEED SHARDS';
    ctx.font = `900 ${19 * s}px system-ui, sans-serif`;
    const w = ctx.measureText(text).width + 22 * s;
    // Keep the whole pill in frame even when the door hugs an edge.
    const cx = Math.max(w / 2 + 6, Math.min(W - w / 2 - 6, doorX));
    ctx.fillStyle = unlocked ? 'rgba(6,120,70,0.95)' : 'rgba(8,26,39,0.88)';
    ctx.strokeStyle = unlocked ? 'rgba(120,255,190,0.8)' : 'rgba(255,217,138,0.75)';
    ctx.lineWidth = 1.2 * s;
    // Below the door normally; above it when the door sits low in the
    // frame or the keeper/beast stands where the pill would land.
    const actors = [view.keeperPos, view.beastPos].filter(Boolean)
      .map(([ax, ay]) => proj(ax, ay, 10));
    const placed = exitLabelPlacement({ cx, cy, w, s, H, actors });
    const { labelY, above } = placed;
    const labelX = Math.max(w / 2 + 6, Math.min(W - w / 2 - 6, placed.labelX));
    ctx.beginPath();
    ctx.roundRect(labelX - w / 2, labelY, w, 28 * s, 12 * s);
    ctx.fill(); ctx.stroke();
    if (above) { // leader tick down to the door it names
      ctx.beginPath();
      ctx.moveTo(doorX - 6 * s, labelY + 27 * s);
      ctx.lineTo(doorX + 6 * s, labelY + 27 * s);
      ctx.lineTo(doorX, labelY + 38 * s);
      ctx.closePath(); ctx.fill();
    }
    ctx.fillStyle = unlocked ? '#b8ffd8' : '#ffe2a0';
    ctx.textAlign = 'center';
    ctx.fillText(text, labelX, labelY + 20 * s);
  }

  function drawShard(x, y, t, collected) {
    if (collected) return;
    const s = transform.scale;
    const bob = view.reduce ? 0 : Math.sin(t * 2.2 + x * 1.7 + y) * 3.4;
    const [cx, cy] = proj(x, y, 30 + bob);
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    const glow = ctx.createRadialGradient(cx, cy, 1, cx, cy, 26 * s);
    glow.addColorStop(0, 'rgba(125,232,255,0.75)');
    glow.addColorStop(1, 'rgba(125,232,255,0)');
    ctx.fillStyle = glow;
    ctx.fillRect(cx - 26 * s, cy - 26 * s, 52 * s, 52 * s);
    ctx.restore();
    // Rotating crystal: two triangles, width oscillates like a spin.
    const spin = view.reduce ? 0.8 : Math.abs(Math.cos(t * 1.9 + x + y)) * 0.75 + 0.25;
    const w = 9 * s * spin, h = 15 * s;
    ctx.fillStyle = '#aef1ff';
    ctx.beginPath();
    ctx.moveTo(cx, cy - h); ctx.lineTo(cx + w, cy); ctx.lineTo(cx, cy + h * 0.72); ctx.lineTo(cx - w, cy);
    ctx.closePath(); ctx.fill();
    ctx.fillStyle = '#3fb9dd';
    ctx.beginPath();
    ctx.moveTo(cx, cy - h); ctx.lineTo(cx + w, cy); ctx.lineTo(cx, cy + h * 0.72);
    ctx.closePath(); ctx.fill();
    // Ground ring so it reads as a goal.
    const [gx, gy] = proj(x, y, 11);
    ctx.strokeStyle = 'rgba(125,232,255,0.65)';
    ctx.lineWidth = 1.8 * s;
    ctx.beginPath();
    ctx.ellipse(gx, gy, TW * 0.26 * s, TH * 0.26 * s, 0, 0, Math.PI * 2);
    ctx.stroke();
  }

  function drawBeacon(x, y, t, lit) {
    const s = transform.scale * 1.35; // reward close-up: beacon is the physical prize
    const [cx, cy] = proj(x, y, 10);
    ctx.fillStyle = '#4a3a28';
    ctx.fillRect(cx - 2.6 * s, cy - 30 * s, 5.2 * s, 30 * s);
    ctx.fillStyle = '#2e3c44';
    ctx.fillRect(cx - 7 * s, cy - 42 * s, 14 * s, 13 * s);
    const flicker = view.reduce ? 1 : 0.9 + 0.1 * Math.sin(t * 7 + x * 3 + y);
    ctx.fillStyle = lit ? `rgba(255,190,80,${flicker})` : 'rgba(120,140,155,0.55)';
    ctx.fillRect(cx - 4.6 * s, cy - 39.6 * s, 9.2 * s, 8.2 * s);
    if (lit) {
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      const glow = ctx.createRadialGradient(cx, cy - 35 * s, 1, cx, cy - 35 * s, 34 * s);
      glow.addColorStop(0, 'rgba(255,190,80,0.55)');
      glow.addColorStop(1, 'rgba(255,190,80,0)');
      ctx.fillStyle = glow;
      ctx.fillRect(cx - 34 * s, cy - 69 * s, 68 * s, 68 * s);
      ctx.restore();
    }
    ctx.fillStyle = '#22313b';
    ctx.beginPath();
    ctx.moveTo(cx - 9 * s, cy - 42 * s); ctx.lineTo(cx + 9 * s, cy - 42 * s); ctx.lineTo(cx, cy - 50 * s);
    ctx.closePath(); ctx.fill();
    if (lit) {
      // Warm pool on the stones + a star mark, so a lit beacon reads
      // from across the harbour (and in a screenshot thumbnail).
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      const pool = ctx.createRadialGradient(cx, cy, 2, cx, cy, 40 * s);
      pool.addColorStop(0, 'rgba(255,190,80,0.34)');
      pool.addColorStop(1, 'rgba(255,190,80,0)');
      ctx.fillStyle = pool;
      ctx.beginPath(); ctx.ellipse(cx, cy, 40 * s, 18 * s, 0, 0, Math.PI * 2); ctx.fill();
      ctx.restore();
      ctx.fillStyle = '#ffbe50';
      ctx.font = `800 ${13 * s}px system-ui, sans-serif`;
      ctx.textAlign = 'center';
      ctx.fillText('✦', cx, cy - 54 * s);
    }
  }

  function drawKeeper(t) {
    const { keeperPos, keeperMotion, gaitAmp } = view;
    const s = transform.scale * 2.25; // keeper reads at ~18% of frame height, thumbnail-findable
    // Feet follow the surface: a raised plank (minus its footfall dip)
    // sits lower than the stone pier.
    const tileX = Math.round(keeperPos[0]), tileY = Math.round(keeperPos[1]);
    const tile = view.level.tiles[tileY]?.[tileX];
    let groundZ = 10;
    if (tile === 'p' || tile === 'f') {
      const r = view.raise.get(tileX + ',' + tileY) ?? 1;
      const dip = view.plankDip?.get(tileX + ',' + tileY)?.value ?? 0;
      groundZ = lerp(-9, 7, r) - dip * 2.6;
    }
    const [cx, groundY] = proj(keeperPos[0], keeperPos[1], groundZ);
    const face = keeperMotion ? keeperMotion.face : 1;
    const faceSign = face >= 0 ? 1 : -1;
    const leanAccel = keeperMotion
      ? clamp((keeperMotion.accelX - keeperMotion.accelY) * 0.00032, -0.04, 0.04)
      : 0;
    const pose = keeperPose({
      phase: keeperMotion ? keeperMotion.phase : 0,
      amp: gaitAmp ?? 0, time: t, reduce: view.reduce, face, leanAccel,
    });
    const bob = pose.bob * s;
    // Shadow tightens as the body rises between footfalls.
    ctx.fillStyle = `rgba(4,16,24,${pose.shadowAlpha.toFixed(3)})`;
    ctx.beginPath();
    ctx.ellipse(cx, groundY + 2 * s, 13 * s * pose.shadowScale, 5.4 * s * pose.shadowScale, 0, 0, Math.PI * 2);
    ctx.fill();
    // Lantern pool of light, trailing the swing a little.
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    const poolX = cx + (faceSign * 6 + pose.lanternSwing * 3.2) * s;
    const pool = ctx.createRadialGradient(poolX, groundY, 2, poolX, groundY, 52 * s);
    pool.addColorStop(0, 'rgba(255,205,110,0.22)');
    pool.addColorStop(1, 'rgba(255,205,110,0)');
    ctx.fillStyle = pool;
    ctx.fillRect(poolX - 52 * s, groundY - 26 * s, 104 * s, 52 * s);
    ctx.restore();

    // Rim-light halo so the keeper pops from dark walls at thumbnail size.
    ctx.save(); ctx.globalCompositeOperation = 'lighter';
    const rim = ctx.createRadialGradient(cx, groundY - 24 * s, 2, cx, groundY - 24 * s, 34 * s);
    rim.addColorStop(0, 'rgba(255,233,190,0.22)'); rim.addColorStop(0.72, 'rgba(255,205,110,0.07)');
    rim.addColorStop(1, 'rgba(255,205,110,0)');
    ctx.fillStyle = rim; ctx.fillRect(cx - 34 * s, groundY - 58 * s, 68 * s, 68 * s); ctx.restore();
    ctx.save();
    ctx.translate(cx + pose.hipShift * s, groundY - bob);
    ctx.rotate(pose.sway + pose.lean * faceSign);
    ctx.scale(pose.widthScale, 1);

    // Legs: hip -> knee -> boot. The planted boot stays on the ground
    // (local y = bob cancels the body rise); the swinging boot lifts and
    // reaches, toe pointed, then plants ahead.
    const drawLeg = (side, swing, lift, color) => {
      const hipX = side * 3.1 * s, hipY = -14.5 * s;
      const footX = (swing * 7.4 + side * 1.1) * s;
      const footY = bob - lift * 4.8 * s;
      const kneeX = (hipX + footX) / 2 + (faceSign * 2.1 + swing * 0.8) * s;
      const kneeY = (hipY + footY) / 2 - lift * 1.7 * s;
      ctx.strokeStyle = color;
      ctx.lineWidth = 4.5 * s;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.beginPath();
      ctx.moveTo(hipX, hipY);
      ctx.lineTo(kneeX, kneeY);
      ctx.lineTo(footX, footY - 1.4 * s);
      ctx.stroke();
      // Boot, toe tipping down as the leg swings through.
      ctx.save();
      ctx.translate(footX + faceSign * 1.7 * s, footY - 1.1 * s);
      ctx.rotate(faceSign * lift * 0.38);
      ctx.fillStyle = '#1d2830';
      ctx.beginPath();
      ctx.ellipse(0, 0, 4.7 * s, 2.2 * s, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    };
    drawLeg(-1, -pose.legSwing, pose.legLiftB, '#1b262e'); // far leg
    drawLeg(1, pose.legSwing, pose.legLiftA, '#2a3944'); // near leg

    // Scarf tail streaming behind, lagging the stride.
    ctx.strokeStyle = '#7d4a44';
    ctx.lineWidth = 3.6 * s;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(-faceSign * 2.6 * s, -34.5 * s);
    ctx.quadraticCurveTo(
      -faceSign * (8 + pose.amp * 2.5) * s, (-32 + pose.scarfLag * 2.2) * s,
      -faceSign * (12.5 + pose.amp * 3.5) * s, (-27.5 + pose.scarfLag * 3.6) * s,
    );
    ctx.stroke();
    ctx.strokeStyle = 'rgba(255,220,180,0.55)'; ctx.lineWidth = 1.1 * s;
    ctx.beginPath();
    ctx.moveTo(-faceSign * 7.5 * s, (-30.5 + pose.scarfLag * 1.8) * s);
    ctx.lineTo(-faceSign * 8.6 * s, (-27.8 + pose.scarfLag * 2.4 + (pose.scarfFlutter || 0)) * s);
    ctx.stroke();

    // Oilskin coat: shoulders steady, hem swinging with a lag.
    const hemSway = pose.coatLag * 2.3 * s;
    const hemY = (-15.2 + Math.abs(pose.coatLag) * 0.7) * s; // short enough to show the stride
    ctx.save();
    ctx.rotate(pose.shoulderTwist || 0);
    const coatGrad = ctx.createLinearGradient(-9 * s, -36 * s, 9 * s, -14 * s);
    coatGrad.addColorStop(0, '#c08d4e'); coatGrad.addColorStop(0.55, '#a87c46');
    coatGrad.addColorStop(1, '#7d5a30');
    ctx.fillStyle = coatGrad;
    ctx.beginPath();
    ctx.moveTo(-6.2 * s, -31 * s);
    ctx.lineTo(6.2 * s, -31 * s);
    ctx.quadraticCurveTo(8.8 * s, -21 * s, 8.6 * s + hemSway, hemY);
    ctx.quadraticCurveTo(0, hemY + 2.2 * s, -8.6 * s + hemSway, hemY);
    ctx.quadraticCurveTo(-8.8 * s, -21 * s, -6.2 * s, -31 * s);
    ctx.closePath(); ctx.fill();
    ctx.strokeStyle = 'rgba(240,228,200,0.9)'; ctx.lineWidth = 1.8 * s; ctx.stroke();
    ctx.fillStyle = 'rgba(90,50,10,0.45)';
    ctx.fillRect(-7.6 * s, -20 * s, 15.2 * s, 3.4 * s);
    ctx.fillStyle = '#5d4630';
    ctx.fillRect(faceSign * 1.2 * s, -19.6 * s, 3 * s, 2.6 * s); // belt buckle
    if (keysHeld(view.state) > 0) {
      // Brass key swinging at the belt: carried keys are visible state.
      const kx = -faceSign * 7.5 * s, ky = -17.5 * s;
      ctx.strokeStyle = '#c9a45c'; ctx.lineWidth = 1.5 * s;
      ctx.beginPath(); ctx.arc(kx, ky, 2.6 * s, 0, Math.PI * 2); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(kx + 1.8 * s, ky + 1.8 * s);
      ctx.lineTo(kx + 5.5 * s, ky + 5.5 * s); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(kx + 4 * s, ky + 4 * s); ctx.lineTo(kx + 4 * s, ky + 6.5 * s); ctx.stroke();
    }
    ctx.fillStyle = '#8a6538';
    ctx.beginPath();
    ctx.moveTo(-6.2 * s, -31 * s); ctx.lineTo(6.2 * s, -31 * s);
    ctx.lineTo(3.4 * s, -36 * s); ctx.lineTo(-3.4 * s, -36 * s);
    ctx.closePath(); ctx.fill();
    // Brass buttons, stitched pocket, wet hem sheen.
    ctx.fillStyle = '#e8c87a';
    for (const by of [-28.5, -25.5, -22.5]) {
      ctx.beginPath(); ctx.arc(faceSign * 0.8 * s, by * s, 0.85 * s, 0, Math.PI * 2); ctx.fill();
    }
    ctx.strokeStyle = 'rgba(70,45,18,0.75)'; ctx.lineWidth = 1 * s;
    ctx.strokeRect(-faceSign * 6.4 * s - 2.2 * s, -18.6 * s, 4.4 * s, 3.2 * s);
    ctx.strokeStyle = 'rgba(255,240,205,0.5)';
    ctx.beginPath(); ctx.moveTo(-8 * s + hemSway, hemY - 0.6 * s);
    ctx.quadraticCurveTo(0, hemY + 1.4 * s, 8 * s + hemSway, hemY - 0.6 * s); ctx.stroke();
    ctx.restore();
    // Scarf wrap at the throat.
    ctx.fillStyle = '#8a5049';
    ctx.beginPath();
    ctx.ellipse(0, -34.8 * s, 5.2 * s, 2.4 * s, 0, 0, Math.PI * 2);
    ctx.fill();

    // Far arm counter-swings against the near leg.
    ctx.strokeStyle = '#8a6538';
    ctx.lineWidth = 4.3 * s;
    const farHandX = (-faceSign * 8.6 + pose.armSwing * 5.2) * s;
    const farHandY = (-16.5 + Math.abs(pose.armSwing) * 1.6) * s;
    ctx.beginPath();
    ctx.moveTo(-faceSign * 5.4 * s, -30 * s);
    ctx.quadraticCurveTo(-faceSign * 8.4 * s, -23 * s, farHandX, farHandY);
    ctx.stroke();
    ctx.fillStyle = '#e8b98d';
    ctx.beginPath(); ctx.arc(farHandX, farHandY, 2.1 * s, 0, Math.PI * 2); ctx.fill();

    // Lantern arm reaches forward; the lantern pendulums from the hand.
    const handX = (faceSign * 12.4 + pose.lanternSwing * 2.2) * s;
    const handY = (-20.5 + pose.lanternBob * 0.45) * s;
    ctx.strokeStyle = '#96703e';
    ctx.lineWidth = 4.4 * s;
    ctx.beginPath();
    ctx.moveTo(faceSign * 5.4 * s, -30 * s);
    ctx.quadraticCurveTo(faceSign * 9.6 * s, (-25 + pose.lanternBob * 0.3) * s, handX, handY);
    ctx.stroke();
    const swingAngle = pose.lanternSwing * 0.4;
    const lx = handX + Math.sin(swingAngle) * 7.5 * s;
    const ly = handY + Math.cos(swingAngle) * 7.5 * s;
    ctx.strokeStyle = '#2e3c44';
    ctx.lineWidth = 1.5 * s;
    ctx.beginPath(); ctx.moveTo(handX, handY); ctx.lineTo(lx, ly - 5.6 * s); ctx.stroke();
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    const glow = ctx.createRadialGradient(lx, ly, 1, lx, ly, 30 * s);
    glow.addColorStop(0, 'rgba(255,220,150,0.40)'); // EXIT green stays the sole saturated focal
    glow.addColorStop(1, 'rgba(255,190,80,0)');
    ctx.fillStyle = glow;
    ctx.fillRect(lx - 30 * s, ly - 30 * s, 60 * s, 60 * s);
    ctx.restore();
    ctx.save();
    ctx.translate(lx, ly);
    ctx.rotate(swingAngle * 0.75);
    ctx.fillStyle = '#ffe2a0';
    ctx.fillRect(-3.4 * s, -4.4 * s, 6.8 * s, 8.8 * s);
    const flame = view.reduce ? 1 : 0.85 + 0.3 * Math.sin(t * 11 + Math.sin(t * 5.3) * 2);
    ctx.fillStyle = '#fff6d8';
    ctx.beginPath();
    ctx.ellipse(Math.sin(t * 7) * 0.5 * s, 0.6 * s, 1.5 * s, 2.6 * s * flame, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = 'rgba(255,150,60,0.85)';
    ctx.beginPath(); ctx.ellipse(0, 2.2 * s, 1.9 * s, 1.3 * s, 0, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = '#2e3c44';
    ctx.lineWidth = 1.6 * s;
    ctx.strokeRect(-4.2 * s, -5.4 * s, 8.4 * s, 10.8 * s);
    ctx.beginPath(); ctx.arc(0, -5.4 * s, 3 * s, Math.PI, 0); ctx.stroke();
    ctx.restore();

    // Head, beard and sou'wester, all trailing the stride a beat behind.
    const headY = (-40 + pose.breath * 0.5 + (pose.headLag || 0) * 0.55) * s;
    ctx.fillStyle = '#e8b98d';
    ctx.beginPath(); ctx.arc(0, headY, 6.4 * s, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#d8d3c8';
    ctx.beginPath();
    ctx.moveTo(-5 * s, headY + 3 * s);
    ctx.lineTo(5 * s, headY + 3 * s);
    ctx.lineTo(pose.beardLag * 1.8 * s, headY + 10.5 * s);
    ctx.closePath(); ctx.fill();
    const blink = (!view.reduce && (t % 4.3) > 4.16) ? 0.15 : 1;
    ctx.fillStyle = '#22313b';
    ctx.beginPath();
    ctx.ellipse(face * 2.6 * s, headY - 1 * s, 1.1 * s, 1.1 * s * blink, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = 'rgba(34,49,59,0.8)'; ctx.lineWidth = 1.1 * s; ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(face * 1.4 * s, headY - 3 * s); ctx.lineTo(face * 3.6 * s, headY - 3.4 * s);
    ctx.stroke(); // weathered brow
    ctx.fillStyle = 'rgba(220,140,110,0.45)';
    ctx.beginPath(); ctx.arc(face * 4.4 * s, headY + 1.6 * s, 1.7 * s, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#d99a76';
    ctx.beginPath(); ctx.arc(face * 6 * s, headY + 0.6 * s, 1.3 * s, 0, Math.PI * 2); ctx.fill();
    ctx.save();
    ctx.translate(0, headY - 5.4 * s);
    ctx.rotate(pose.hatTilt);
    ctx.fillStyle = '#37505e';
    ctx.beginPath();
    ctx.ellipse(0, 0, 9.6 * s, 3.2 * s, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.arc(0, 0, 6 * s, Math.PI, 0);
    ctx.fill();
    ctx.fillStyle = '#8a5049';
    ctx.fillRect(-6 * s, -1.6 * s, 12 * s, 1.7 * s); // hat band
    ctx.restore();
    ctx.restore();
  }
  function drawBeast(t) {
    const { beastPos, beastMotion } = view;
    if (!beastPos) return;
    const s = transform.scale * 1.74; // deep-red guard, unmistakable at thumbnail size
    const [cx, groundY] = proj(beastPos[0], beastPos[1], 10);
    // The beast rides the same spring as the keeper: it surges, glides
    // and settles, stretching along its travel and trailing smoke behind.
    const vx = beastMotion ? beastMotion.vx : 0;
    const vy = beastMotion ? beastMotion.vy : 0;
    const speed = Math.hypot(vx, vy);
    const surge = view.reduce ? 0 : clamp(speed / 3, 0, 1);
    const screenVx = (vx - vy) * 0.5, screenVy = (vx + vy) * 0.25;
    const trailX = -screenVx * 7 * s, trailY = -screenVy * 7 * s;
    const phase = beastMotion ? beastMotion.phase : 0;
    const hover = view.reduce ? 6 * s
      : (6 + Math.sin(t * 2.4 + phase * 2.2) * 2.2 + surge * 1.6) * s;
    ctx.fillStyle = `rgba(4,12,20,${(0.5 - surge * 0.1).toFixed(3)})`;
    ctx.beginPath();
    ctx.ellipse(cx, groundY + 2 * s, (15 - surge * 2) * s, (6 - surge) * s, 0, 0, Math.PI * 2);
    ctx.fill();
    // Smoky body: overlapping translucent blobs with trailing wisps.
    for (let i = 0; i < 11; i++) {
      const a = (i / 7) * Math.PI * 2 + (view.reduce ? 0 : t * 0.7);
      const lag = i / 7;
      const bx = cx + Math.cos(a) * (8 + surge * 2.5) * s + trailX * lag;
      const by = groundY - hover - 15 * s + Math.sin(a * 2 + phase * 3) * (3 + surge * 1.6) * s + trailY * lag;
      const r = (13 - i * 0.9) * s;
      const g = ctx.createRadialGradient(bx, by, 1, bx, by, r);
      g.addColorStop(0, 'rgba(26,38,52,0.88)');
      g.addColorStop(1, 'rgba(26,38,52,0)');
      ctx.fillStyle = g;
      ctx.fillRect(bx - r, by - r, r * 2, r * 2);
    }
    // Fog ribbons trailing behind + curved claws under the body.
    ctx.strokeStyle = 'rgba(168,200,224,0.34)'; ctx.lineCap = 'round';
    for (let i = 0; i < 4; i++) {
      ctx.lineWidth = (3.6 - i * 0.6) * s;
      ctx.beginPath();
      const ry = groundY - hover - (7 + i * 6) * s;
      ctx.moveTo(cx + trailX * 0.4, ry);
      ctx.quadraticCurveTo(cx + trailX * 1.5, ry + Math.sin(t * 2 + i) * 4 * s,
        cx + trailX * 2.6 - 12 * s, ry + 5 * s);
      ctx.stroke();
    }
    ctx.strokeStyle = 'rgba(210,224,236,0.62)'; ctx.lineWidth = 2.0 * s;
    for (const side of [-1, 1]) for (let i = 0; i < 3; i++) {
      const clawX = cx + side * (7 + i * 3.4) * s;
      const clawY = groundY - hover - 3 * s;
      ctx.beginPath(); ctx.moveTo(clawX, clawY);
      ctx.quadraticCurveTo(clawX + side * 3 * s, clawY + 5 * s, clawX + side * 6.5 * s, clawY + 6.5 * s);
      ctx.stroke();
    }
    ctx.strokeStyle = 'rgba(190,130,110,0.20)'; ctx.lineWidth = 2 * s;
    ctx.beginPath(); ctx.ellipse(cx, groundY - hover - 16 * s, 17 * s, 15 * s, 0, Math.PI * 1.08, Math.PI * 1.92); ctx.stroke();
    // Horns + glowing eyes + teeth.
    ctx.strokeStyle = 'rgba(175,198,218,0.60)';
    ctx.lineWidth = 2.6 * s;
    ctx.lineCap = 'round';
    for (const side of [-1, 1]) {
      ctx.beginPath();
      ctx.moveTo(cx + side * 7 * s, groundY - hover - 26 * s);
      ctx.quadraticCurveTo(cx + side * 14 * s, groundY - hover - 34 * s, cx + side * 11 * s, groundY - hover - 40 * s);
      ctx.stroke();
    }
    const blink = (!view.reduce && (t % 3.7) > 3.55) ? 0.15 : 1;
    const lookX = clamp(screenVx * 2.4, -2.4, 2.4) * s;
    const lookY = clamp(screenVy * 2.4, -1.4, 1.4) * s;
    // Solid core so the silhouette reads, jaw dropping as it surges.
    // Eyes are painted AFTER the core below: painted before it, the
    // opaque core ellipse swallowed them and the face read eyeless.
    const core = ctx.createRadialGradient(cx, groundY - hover - 16 * s, 2, cx, groundY - hover - 16 * s, 17 * s);
    core.addColorStop(0, 'rgba(52,22,26,0.98)'); core.addColorStop(0.78, 'rgba(42,18,24,0.96)'); core.addColorStop(1, 'rgba(42,18,24,0)');
    ctx.fillStyle = core;
    ctx.beginPath(); ctx.ellipse(cx, groundY - hover - 16 * s, 17 * s, 15 * s, 0, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = 'rgba(235,220,205,0.55)'; ctx.lineWidth = 1.6 * s;
    ctx.beginPath(); ctx.ellipse(cx, groundY - hover - 16 * s, 16.4 * s, 14.4 * s, 0, Math.PI * 1.05, Math.PI * 1.95); ctx.stroke();
    ctx.fillStyle = 'rgba(120,150,175,0.35)';
    ctx.beginPath(); ctx.ellipse(cx, groundY - hover - 7 * s, 10 * s, 5 * s, 0, 0, Math.PI * 2); ctx.fill();
    const jaw = (2 + surge * 3.4 + (view.reduce ? 0 : Math.max(0, Math.sin(t * 3.1)) * 1.6)) * s;
    ctx.fillStyle = 'rgba(16,26,38,0.9)';
    ctx.beginPath();
    ctx.ellipse(cx, groundY - hover - 9 * s + jaw * 0.4, 8.5 * s, jaw, 0, 0, Math.PI);
    ctx.fill();
    // Glowing eyes on top of the core, tracking its travel.
    ctx.fillStyle = '#e0785a';
    for (const side of [-1, 1]) {
      ctx.beginPath();
      ctx.ellipse(cx + side * 5.4 * s + lookX, groundY - hover - 19 * s + lookY, 2.5 * s, 2.5 * s * blink, 0, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.strokeStyle = 'rgba(200,225,245,0.75)'; ctx.lineWidth = 1.8 * s; ctx.lineCap = 'round';
    for (const side of [-1, 1]) {
      ctx.beginPath();
      ctx.moveTo(cx + side * 2.6 * s, groundY - hover - 23.5 * s);
      ctx.lineTo(cx + side * 8.4 * s, groundY - hover - 21.5 * s);
      ctx.stroke(); // angry brow
    }
    if (!view.reduce) {
      ctx.fillStyle = 'rgba(168,200,224,0.30)';
      for (const side of [-1, 1]) {
        const puff = (t * 0.9 + (side > 0 ? 0.5 : 0)) % 1;
        ctx.beginPath();
        ctx.arc(cx + side * (4 + puff * 7) * s, groundY - hover - (13 - puff * 5) * s,
          (1.6 + puff * 3.2) * s, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    ctx.save(); ctx.globalCompositeOperation = 'lighter';
    ctx.fillStyle = 'rgba(210,140,120,0.12)';
    for (const side of [-1, 1]) {
      ctx.beginPath();
      ctx.arc(cx + side * 5.4 * s + lookX, groundY - hover - 19 * s + lookY, 5.5 * s, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
    ctx.fillStyle = 'rgba(225,236,245,0.72)';
    for (let i = -2; i <= 2; i++) {
      const tx = cx + i * 3.6 * s, ty = groundY - hover - 11 * s;
      ctx.beginPath();
      ctx.moveTo(tx - 1.6 * s, ty); ctx.lineTo(tx + 1.6 * s, ty); ctx.lineTo(tx, ty + 4.4 * s);
      ctx.closePath(); ctx.fill();
    }
  }

  function drawBoat(t) {
    const { level } = view;
    const s = transform.scale;
    // Park the boat on the first open water tile near the south edge.
    let spot = null;
    for (let y = level.h - 1; y >= 0 && !spot; y--) {
      for (let x = 2; x < level.w - 1; x++) {
        if (level.tiles[y][x] === '~' && level.tiles[y][x + 1] === '~') { spot = [x + 0.5, y]; break; }
      }
    }
    if (!spot) return;
    const bob = view.reduce ? 0 : Math.sin(t * 1.3) * 2.2;
    const [cx, cy] = proj(spot[0], spot[1], -10 + bob);
    ctx.fillStyle = 'rgba(6,20,30,0.4)';
    ctx.beginPath(); ctx.ellipse(cx, cy + 8 * s, 30 * s, 7 * s, 0, 0, Math.PI * 2); ctx.fill();
    // Hull.
    ctx.fillStyle = '#6e4a2f';
    ctx.beginPath();
    ctx.moveTo(cx - 30 * s, cy - 6 * s);
    ctx.lineTo(cx + 30 * s, cy - 6 * s);
    ctx.lineTo(cx + 20 * s, cy + 7 * s);
    ctx.lineTo(cx - 20 * s, cy + 7 * s);
    ctx.closePath(); ctx.fill();
    ctx.fillStyle = '#8a5f3c';
    ctx.fillRect(cx - 30 * s, cy - 9 * s, 60 * s, 4 * s);
    // Mast, furled sail, stern lantern, crates.
    ctx.strokeStyle = '#4a3a28';
    ctx.lineWidth = 2.6 * s;
    ctx.beginPath(); ctx.moveTo(cx - 4 * s, cy - 8 * s); ctx.lineTo(cx - 4 * s, cy - 44 * s); ctx.stroke();
    ctx.fillStyle = '#d9d2c0';
    ctx.beginPath();
    ctx.moveTo(cx - 4 * s, cy - 43 * s);
    ctx.lineTo(cx + 15 * s, cy - 12 * s);
    ctx.lineTo(cx - 4 * s, cy - 12 * s);
    ctx.closePath(); ctx.fill();
    ctx.fillStyle = 'rgba(120,105,80,0.5)';
    ctx.beginPath();
    ctx.moveTo(cx - 4 * s, cy - 43 * s);
    ctx.lineTo(cx + 6 * s, cy - 12 * s);
    ctx.lineTo(cx - 4 * s, cy - 12 * s);
    ctx.closePath(); ctx.fill();
    ctx.fillStyle = '#7a5c3a';
    ctx.fillRect(cx - 24 * s, cy - 16 * s, 12 * s, 9 * s);
    const flicker = view.reduce ? 1 : 0.88 + 0.12 * Math.sin(t * 6.3);
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    const glow = ctx.createRadialGradient(cx + 26 * s, cy - 16 * s, 1, cx + 26 * s, cy - 16 * s, 22 * s);
    glow.addColorStop(0, `rgba(255,205,110,${0.8 * flicker})`);
    glow.addColorStop(1, 'rgba(255,205,110,0)');
    ctx.fillStyle = glow;
    ctx.fillRect(cx + 4 * s, cy - 38 * s, 44 * s, 44 * s);
    ctx.restore();
    ctx.fillStyle = '#ffe2a0';
    ctx.fillRect(cx + 23.6 * s, cy - 19 * s, 4.8 * s, 6 * s);
  }

  function drawAtmosphere(t) {
    if (view.reduce) return;
    // Drifting mist banks.
    for (let i = 0; i < 12; i++) {
      const speed = 6 + hash(i, 3) * 10;
      const mx = ((hash(i, 11) * (W + 420) + t * speed) % (W + 420)) - 210;
      const my = H * (0.34 + hash(i, 17) * 0.58);
      const r = 90 + hash(i, 23) * 130;
      const g = ctx.createRadialGradient(mx, my, 4, mx, my, r);
      g.addColorStop(0, 'rgba(175,200,220,0.10)');
      g.addColorStop(1, 'rgba(175,200,220,0)');
      ctx.fillStyle = g;
      ctx.save();
      ctx.translate(mx, my); ctx.scale(1, 0.36); ctx.translate(-mx, -my);
      ctx.fillRect(mx - r, my - r, r * 2, r * 2);
      ctx.restore();
    }
    // Rain streaks, slanted by harbour wind.
    ctx.strokeStyle = 'rgba(190,220,240,0.30)';
    ctx.lineWidth = 1.1;
    ctx.beginPath();
    for (let i = 0; i < 80; i++) {
      const rx = (hash(i, 41) * W + t * 130) % W;
      const ry = (hash(i, 43) * H + t * 460) % H;
      ctx.moveTo(rx, ry);
      ctx.lineTo(rx - 3.5, ry + 11);
    }
    ctx.stroke();
    // Gulls wheeling near the lighthouse.
    ctx.strokeStyle = 'rgba(230,242,250,0.75)';
    ctx.lineWidth = 1.8;
    for (let i = 0; i < 4; i++) {
      const a = t * (0.24 + i * 0.05) + i * 1.9;
      const gx = W * 0.30 + Math.cos(a) * (90 + i * 34);
      const gy = H * 0.20 + Math.sin(a * 1.3) * 26 + i * 12;
      const flap = Math.sin(t * 7 + i * 2.1) * 5;
      ctx.beginPath();
      ctx.moveTo(gx - 9, gy + flap);
      ctx.quadraticCurveTo(gx - 3, gy - 3, gx, gy);
      ctx.quadraticCurveTo(gx + 3, gy - 3, gx + 9, gy + flap);
      ctx.stroke();
    }
  }

  function drawParticles() {
    const s = transform.scale;
    for (const p of view.particles) {
      const alpha = clamp01(p.life / p.maxLife);
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      ctx.globalAlpha = alpha;
      ctx.fillStyle = p.color;
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.r * s * (0.6 + alpha * 0.6), 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
    // Expanding rings (collect / win).
    for (const r of view.rings) {
      const f = 1 - r.life / r.maxLife;
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      ctx.strokeStyle = r.color;
      ctx.globalAlpha = (1 - f) * 0.9;
      ctx.lineWidth = 3 * s;
      ctx.beginPath();
      ctx.ellipse(r.x, r.y, (8 + f * 46) * s, (4 + f * 23) * s, 0, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }
  }

  function drawMinimap() {
    const { level, state } = view;
    if (state.won || W < 640 || view.shot) return; // settlement / phone / screenshots: no chart
    const cell = Math.max(4, Math.min(6, 78 / Math.max(level.w, level.h)));
    const mw = level.w * cell, mh = level.h * cell;
    const mx = W - mw - 14, my = 76;
    ctx.fillStyle = 'rgba(7,22,33,0.38)';
    ctx.strokeStyle = 'rgba(160,200,225,0.18)';
    ctx.lineWidth = 1;
    const r = 8;
    ctx.beginPath();
    ctx.roundRect(mx - 7, my - 20, mw + 14, mh + 28, r);
    ctx.fill(); ctx.stroke();
    ctx.fillStyle = 'rgba(200,222,238,0.4)';
    ctx.font = '700 9px system-ui, sans-serif';
    ctx.textAlign = 'left';
    ctx.fillText('CHART', mx - 2, my - 8);
    for (let y = 0; y < level.h; y++) for (let x = 0; x < level.w; x++) {
      const explored = state.explored.has(x + ',' + y);
      const c = level.tiles[y][x];
      let fill = 'rgba(90,120,140,0.16)';
      if (explored) {
        fill = { '.': '#7d8f96', p: '#a97c4c', f: '#8d7a5e', g: '#2dd4bf', G: '#f5a623', '#': '#42525c', '~': '#17455e', L: '#e8e2d4', l: '#9fd8ce', k: '#c9a45c', D: '#6b5b48', o: '#cdd9f0', O: '#cdd9f0', x: '#8a7a66', '>': '#7fb6d9', '<': '#7fb6d9', '^': '#7fb6d9', v: '#7fb6d9' }[c] || '#7d8f96';
      }
      ctx.fillStyle = fill;
      ctx.fillRect(mx + x * cell + 0.5, my + y * cell + 0.5, cell - 1, cell - 1);
    }
    if (view.chalkPoints) {
      ctx.strokeStyle = 'rgba(232,217,168,0.85)'; ctx.lineWidth = 1.8; ctx.beginPath();
      view.chalkPoints.forEach(([x, y], i) => {
        const px = mx + (x + 0.5) * cell, py = my + (y + 0.5) * cell;
        if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
      });
      ctx.stroke();
    }
    // Exit, shards, keeper.
    ctx.fillStyle = '#ffd98a';
    ctx.fillRect(mx + level.exit[0] * cell + 1, my + level.exit[1] * cell + 1, cell - 2, cell - 2);
    level.shards.forEach(([x, y], i) => {
      if (state.shardMask & (1 << i)) return;
      ctx.fillStyle = '#7de8ff';
      ctx.beginPath();
      ctx.arc(mx + (x + 0.5) * cell, my + (y + 0.5) * cell, cell * 0.3, 0, Math.PI * 2);
      ctx.fill();
    });
    (level.motes || []).forEach(([x, y], i) => {
      if (state.moteMask & (1 << i)) return;
      ctx.fillStyle = '#ffe9b0';
      ctx.beginPath(); ctx.arc(mx + (x + 0.5) * cell, my + (y + 0.5) * cell, cell * 0.22, 0, Math.PI * 2); ctx.fill();
    });
    moverCells(level, state.moverPhase || 0).forEach(([x, y]) => {
      ctx.fillStyle = '#aeb9c2'; ctx.fillRect(mx + x * cell + 1, my + y * cell + 1, cell - 2, cell - 2);
    });
    const beast = beastAt(level, state.steps);
    if (beast) {
      ctx.fillStyle = '#c96a58';
      ctx.beginPath();
      ctx.arc(mx + (beast[0] + 0.5) * cell, my + (beast[1] + 0.5) * cell, cell * 0.32, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.fillStyle = '#ffffff';
    ctx.strokeStyle = '#c9862f';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(mx + (state.x + 0.5) * cell, my + (state.y + 0.5) * cell, cell * 0.38, 0, Math.PI * 2);
    ctx.fill(); ctx.stroke();
  }


  // Chalk Route: the gold line chalked on the stones (physical tool).
  function drawChalkRoute(t) {
    if (!view.chalkPoints || view.chalkPoints.length < 2) return;
    const s = transform.scale;
    // Collapse wait steps (same tile repeated) so numbering starts at 1
    // on the first real move; waits are shown as one WAIT pill instead.
    let waits = 0;
    const tiles = [];
    const seen = new Set();
    for (const pt of view.chalkPoints) {
      const key = pt[0] + ',' + pt[1];
      // Wait steps and pacing back-and-forth collapse into the WAIT pill,
      // so visible numbering runs 1, 2, 3... along the real road.
      if (seen.has(key)) waits++;
      else { seen.add(key); tiles.push(pt); }
    }
    const pts = tiles.map(([x, y]) => proj(x, y, 13));
    ctx.save();
    ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    ctx.strokeStyle = 'rgba(70,52,30,0.42)'; ctx.lineWidth = 7 * s;
    ctx.beginPath(); pts.forEach(([x, y], i) => i ? ctx.lineTo(x, y + 2 * s) : ctx.moveTo(x, y + 2 * s)); ctx.stroke();
    const grad = ctx.createLinearGradient(pts[0][0], pts[0][1], pts.at(-1)[0], pts.at(-1)[1]);
    grad.addColorStop(0, '#a89a7c'); grad.addColorStop(1, '#877a5e');
    ctx.strokeStyle = grad; ctx.lineWidth = 2.4 * s;
    ctx.setLineDash(view.reduce ? [] : [14 * s, 7 * s]);
    ctx.lineDashOffset = view.reduce ? 0 : -t * 46 * s;
    ctx.beginPath(); pts.forEach(([x, y], i) => i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)); ctx.stroke();
    ctx.setLineDash([]);
    view._chalkWaits = waits;
    if (waits > 0 && !view.decision) {
      const [wx, wy] = pts[0];
      ctx.font = `900 ${10 * s}px system-ui, sans-serif`; ctx.textAlign = 'center';
      const label = waits > 1 ? `WAIT ×${waits}` : 'WAIT';
      const w2 = ctx.measureText(label).width + 14 * s;
      ctx.fillStyle = 'rgba(8,26,39,0.88)';
      ctx.beginPath(); ctx.roundRect(wx - w2 / 2, wy - 34 * s, w2, 17 * s, 8 * s); ctx.fill();
      ctx.fillStyle = '#d8c690'; ctx.fillText(label, wx, wy - 21.5 * s);
    }
    pts.forEach(([x, y], i) => {
      if (!i || i > 3) return; // number only the next three steps; the rest is a faint road
      ctx.fillStyle = 'rgba(168,154,124,0.58)'; ctx.strokeStyle = 'rgba(90,76,52,0.8)'; ctx.lineWidth = 1.2 * s;
      ctx.beginPath(); ctx.arc(x, y, 6.6 * s, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
      ctx.fillStyle = '#3a2c18'; ctx.font = `900 ${9 * s}px system-ui, sans-serif`;
      ctx.textAlign = 'center'; ctx.fillText(String(i), x, y + 3.5 * s);
    });
    ctx.restore();
  }

  // Beam Preview: ghost wedge at the NEXT angle + rings on planks that
  // will rise, crosses on planks that will sink. Cause -> effect, shown.
  function drawBeamPreview(t) {
    if (!view.previewOn || view.state.won) return;
    const { level, state } = view;
    const s = transform.scale;
    const nextA = state.anchored ? state.a : (state.a + 1) % 8; // anchor holds the beam
    const [lx, ly] = proj(level.light[0], level.light[1], 96);
    const ang = nextA * Math.PI / 4;
    let vx = Math.cos(ang) - Math.sin(ang), vy = (Math.cos(ang) + Math.sin(ang)) / 2;
    const m = Math.hypot(vx, vy) || 1; vx /= m; vy /= m;
    const base = Math.atan2(vy, vx), R = Math.max(W, H) * 0.48;
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.fillStyle = 'rgba(125,232,255,0.05)';
    ctx.strokeStyle = 'rgba(125,232,255,0.26)'; ctx.lineWidth = 1.3;
    ctx.setLineDash([7, 7]);
    ctx.beginPath(); ctx.moveTo(lx, ly);
    ctx.arc(lx, ly, R, base - 0.40, base + 0.40); ctx.closePath();
    ctx.fill(); ctx.stroke(); ctx.setLineDash([]);
    ctx.restore();
    for (let y = 0; y < level.h; y++) for (let x = 0; x < level.w; x++) {
      const c = level.tiles[y][x];
      if (c !== 'p' && c !== 'f') continue;
      const nearKeeper = Math.abs(x - state.x) + Math.abs(y - state.y) <= 2;
      const now = isLit(level, x, y, state.a) || (state.lanternTurns > 0 && nearKeeper);
      const next = isLit(level, x, y, nextA) || (state.lanternTurns > 1 && nearKeeper);
      if (now === next) continue;
      const [cx, cy] = proj(x, y, 16);
      const pulse = view.reduce ? 1 : 1 + 0.14 * Math.sin(t * 5);
      ctx.strokeStyle = next ? 'rgba(120,220,180,0.8)' : 'rgba(205,120,100,0.85)';
      ctx.lineWidth = 2.2 * s;
      ctx.beginPath(); ctx.ellipse(cx, cy, 24 * s * pulse, 11 * s * pulse, 0, 0, Math.PI * 2); ctx.stroke();
      ctx.fillStyle = next ? '#a8e6c8' : '#e0a08e';
      ctx.font = `800 ${12.5 * s}px system-ui, sans-serif`; ctx.textAlign = 'center'; ctx.lineWidth = 3 * s; ctx.strokeStyle = 'rgba(4,16,24,0.85)'; ctx.strokeText(next ? '▲ RISES' : '▼ SINKS', cx, cy - 30 * s);
      ctx.fillText(next ? '▲ RISES' : '▼ SINKS', cx, cy - 30 * s);
    }
  }

  // Beast Intent: saturated red guard + arrow to its next tile.
  function drawBeastIntent(t) {
    if (!view.intentOn || !view.beastNext || !view.beastPos || view.state.won) return;
    const s = transform.scale;
    const [nx, ny] = view.beastNext;
    const [cx, cy] = proj(nx, ny, 12);
    const pulse = view.reduce ? 1 : 1 + 0.16 * Math.sin(t * 6);
    ctx.save();
    ctx.strokeStyle = 'rgba(150,96,82,0.62)'; ctx.lineWidth = 2.2 * s;
    ctx.beginPath(); ctx.ellipse(cx, cy, 27 * s * pulse, 13 * s * pulse, 0, 0, Math.PI * 2); ctx.stroke();
    ctx.fillStyle = 'rgba(140,20,8,0.16)';
    ctx.beginPath(); ctx.ellipse(cx, cy, 27 * s * pulse, 13 * s * pulse, 0, 0, Math.PI * 2); ctx.fill();
    // Red footprints trailing the patrol: where it has been, where it goes.
    if (view.level.beast) {
      const path = view.level.beast.path;
      path.forEach(([fx, fy], i) => {
        const [px, py] = proj(fx, fy, 11);
        ctx.fillStyle = `rgba(190,110,90,${0.10 + 0.06 * (i % 2)})`;
        ctx.beginPath(); ctx.ellipse(px - 4 * s, py, 4.4 * s, 2.2 * s, 0.6, 0, Math.PI * 2); ctx.fill();
        ctx.beginPath(); ctx.ellipse(px + 4 * s, py + 3 * s, 4.4 * s, 2.2 * s, 0.6, 0, Math.PI * 2); ctx.fill();
      });
    }
    const [bx, by] = proj(view.beastPos[0], view.beastPos[1], 34);
    ctx.strokeStyle = 'rgba(150,96,82,0.66)'; ctx.lineWidth = 2.4 * s; ctx.lineCap = 'round';
    ctx.beginPath(); ctx.moveTo(bx, by); ctx.lineTo(cx, cy - 14 * s); ctx.stroke();
    const a = Math.atan2(cy - 14 * s - by, cx - bx);
    ctx.fillStyle = 'rgba(150,96,82,0.72)'; ctx.beginPath();
    ctx.moveTo(cx, cy - 14 * s);
    ctx.lineTo(cx - Math.cos(a - 0.5) * 15 * s, cy - 14 * s - Math.sin(a - 0.5) * 15 * s);
    ctx.lineTo(cx - Math.cos(a + 0.5) * 15 * s, cy - 14 * s - Math.sin(a + 0.5) * 15 * s);
    ctx.closePath(); ctx.fill();
    // No text pill here: Route Math already prints the after-wait figure;
    // the dashed ring + arrow alone mark the landing tile.
    ctx.restore();
  }

  function drawHintArrow(t) {
    if (!view.hintDir) return;
    const s = transform.scale;
    const { keeperPos, hintDir } = view;
    const [cx, cy] = proj(keeperPos[0] + hintDir[0] * 0.85, keeperPos[1] + hintDir[1] * 0.85, 26);
    const bounce = view.reduce ? 0 : Math.sin(t * 5) * 3 * s;
    ctx.save();
    ctx.translate(cx, cy + bounce);
    // Screen-space direction of the grid step.
    const [tx, ty] = proj(keeperPos[0] + hintDir[0], keeperPos[1] + hintDir[1], 26);
    const [fx, fy] = proj(keeperPos[0], keeperPos[1], 26);
    ctx.rotate(Math.atan2(ty - fy, tx - fx));
    ctx.fillStyle = '#7de8ff';
    ctx.strokeStyle = 'rgba(6,30,44,0.8)';
    ctx.lineWidth = 1.6 * s;
    ctx.beginPath();
    ctx.moveTo(13 * s, 0); ctx.lineTo(-7 * s, -8 * s); ctx.lineTo(-3 * s, 0); ctx.lineTo(-7 * s, 8 * s);
    ctx.closePath(); ctx.fill(); ctx.stroke();
    ctx.restore();
    if (hintDir[0] === 0 && hintDir[1] === 0) {
      ctx.fillStyle = '#7de8ff';
      ctx.font = `700 ${13 * s}px system-ui, sans-serif`;
      ctx.textAlign = 'center';
      ctx.fillText('WAIT', cx, cy - 16 * s + bounce);
    }
  }


  // Decision forecast painted on the board itself: where the beam turns
  // next, where the beast lands if you wait, and how far over the best
  // route you already are. Muted white on dark — EXIT green stays focal.
  function drawForecastOnBoard() {
    const d = view.decision;
    if (!d || view.state.won || view.split) return;
    const s = transform.scale;
    const names = ['E', 'SE', 'S', 'SW', 'W', 'NW', 'N', 'NE'];
    const pill = (cx, cy, text) => {
      ctx.font = `800 ${11.5 * s}px system-ui, sans-serif`;
      const w = ctx.measureText(text).width + 16 * s;
      ctx.fillStyle = 'rgba(6,20,32,0.82)';
      ctx.beginPath(); ctx.roundRect(cx - w / 2, cy - 10 * s, w, 20 * s, 9 * s); ctx.fill();
      ctx.fillStyle = '#e8f4fb'; ctx.textAlign = 'center';
      ctx.fillText(text, cx, cy + 4 * s);
    };
    // Next beam direction: dashed white arrow out of the lamp.
    const [lx, ly] = proj(view.level.light[0], view.level.light[1], 112);
    const ang = d.beamNext * Math.PI / 4;
    let vx = Math.cos(ang) - Math.sin(ang), vy = (Math.cos(ang) + Math.sin(ang)) / 2;
    const m = Math.hypot(vx, vy) || 1; vx /= m; vy /= m;
    const ex = lx + vx * 96 * s, ey = ly + vy * 96 * s;
    ctx.save();
    ctx.strokeStyle = 'rgba(235,246,252,0.48)'; ctx.lineWidth = 2.0 * s;
    ctx.setLineDash([8 * s, 6 * s]); ctx.lineCap = 'round';
    ctx.beginPath(); ctx.moveTo(lx + vx * 26 * s, ly + vy * 26 * s); ctx.lineTo(ex, ey); ctx.stroke();
    ctx.setLineDash([]);
    const ha = Math.atan2(vy, vx);
    ctx.fillStyle = 'rgba(235,246,252,0.62)';
    ctx.beginPath();
    ctx.moveTo(ex + vx * 12 * s, ey + vy * 12 * s);
    ctx.lineTo(ex - Math.cos(ha - 0.45) * 13 * s, ey - Math.sin(ha - 0.45) * 13 * s);
    ctx.lineTo(ex - Math.cos(ha + 0.45) * 13 * s, ey - Math.sin(ha + 0.45) * 13 * s);
    ctx.closePath(); ctx.fill();
    ctx.restore();
    void names; void ex; void ey;
    // One merged board pill by the keeper: over-best delta + chalk waits.
    // (Next-beam direction is the dashed arrow + Route Math forecast line;
    // printing it again on the board was duplicate text competing with EXIT.)
    if (!view.shot && W >= 640 && d.overBest !== null && d.overBest !== undefined) { // cover/phone declutter: no duplicate pill
      const [kx, ky] = proj(view.keeperPos[0], view.keeperPos[1], 86);
      const waitPart = view._chalkWaits > 0
        ? ` \u00b7 ${view._chalkWaits} WAIT${view._chalkWaits > 1 ? 'S' : ''} AHEAD ON ROUTE` : '';
      pill(kx - 170 * s, ky - 30 * s, (d.overBest > 0 ? `SO FAR: +${d.overBest} STEPS VS BEST` : 'SO FAR: ON BEST PACE') + waitPart);
    }
    // Beast landing tile after a wait: dashed outer ring (intent arrow
    // already points there; this marks the exact tile it will occupy).
    if (view.beastNext && view.intentOn) {
      const [bx, by] = proj(view.beastNext[0], view.beastNext[1], 12);
      ctx.save();
      ctx.strokeStyle = 'rgba(235,246,252,0.65)'; ctx.lineWidth = 1.8 * s;
      ctx.setLineDash([6 * s, 5 * s]);
      ctx.beginPath(); ctx.ellipse(bx, by, 34 * s, 16 * s, 0, 0, Math.PI * 2); ctx.stroke();
      ctx.restore();
    }
  }


  // Split-screen change proof: outline every tile that flips next step and
  // label one representative of each kind, so NOW vs NEXT STEP reads in a
  // glance instead of a spot-the-difference puzzle. White outlines and dark
  // pills only — the green EXIT pillar stays the single saturated focal.
  function splitDiffItems(v) {
    const { level, state } = v;
    const nextA = v.split.nextA;
    const items = [];
    for (let y = 0; y < level.h; y++) for (let x = 0; x < level.w; x++) {
      const c = level.tiles[y][x];
      if (c === 'p' || c === 'f') {
        const nearKeeper = Math.abs(x - state.x) + Math.abs(y - state.y) <= 2;
      const now = isLit(level, x, y, state.a) || (state.lanternTurns > 0 && nearKeeper);
      const next = isLit(level, x, y, nextA) || (state.lanternTurns > 1 && nearKeeper);
        if (now !== next) items.push({ x, y, kind: next ? 'RISES' : 'SINKS', arrow: next ? '\u25b2' : '\u25bc' });
      } else if ((c === 'g' || c === 'G') && nextA % 2 !== state.a % 2) {
        // Anchored beam: gates do not flip, so outline nothing.
        const openNext = (c === 'g') === (nextA % 2 === 0);
        items.push({ x, y, kind: openNext ? 'GATE OPENS' : 'GATE SHUTS', arrow: openNext ? '\u25b2' : '\u25bc' });
      }
    }
    return items;
  }
  function drawSplitDiff(v, labelled) {
    const s = transform.scale;
    const items = splitDiffItems(v);
    const seenKind = new Set();
    // Label the representative closest to the split focus, one per kind.
    const fx = v.focus?.x ?? v.level.w / 2, fy = v.focus?.y ?? v.level.h / 2;
    // Prefer a representative in the middle band of the frame: the
    // nearest flipping tile can sit at the very top, forcing its pill
    // into a long diagonal arrow across the whole right half.
    const repScore = (it) => {
      const [, py] = proj(it.x, it.y, 18);
      const band = py < H * 0.30 ? (H * 0.30 - py) / 14 : py > H * 0.78 ? (py - H * 0.78) / 14 : 0;
      return Math.abs(it.x - fx) + Math.abs(it.y - fy) + band;
    };
    const reps = [...items].sort((a, b) => repScore(a) - repScore(b));
    const labelSet = new Set();
    for (const it of reps) {
      if (it.kind !== 'RISES') continue; // outlines prove sinks/gates
      if (!seenKind.has(it.kind)) { seenKind.add(it.kind); labelSet.add(it); }
    }
    for (const it of items) {
      const [cx, cy] = proj(it.x, it.y, 18);
      ctx.save();
      ctx.strokeStyle = 'rgba(255,255,255,0.92)'; ctx.lineWidth = 2.6 * s;
      diamond(cx, cy, s, 3); ctx.stroke();
      ctx.strokeStyle = 'rgba(6,20,32,0.55)'; ctx.lineWidth = 1.1 * s;
      diamond(cx, cy, s, 0.5); ctx.stroke();
      if (labelled && labelSet.has(it)) {
        const text = `${it.arrow} ${it.kind}`;
        ctx.font = `900 ${22 * s}px system-ui, sans-serif`;
        const w = ctx.measureText(text).width + 20 * s;
        // Pills hug their tile: no long diagonal arrows crossing the scene.
        const ly = Math.max(72, Math.min(cy - 34 * s, cy - (it.kind.startsWith('GATE') ? 6 : 50) * s));
        const lx = Math.max(W / 2 + w / 2 + 8, Math.min(W - 304 - w / 2, cx - (it.kind === 'RISES' ? 0 : 86 * s)) /* clear of Route Math + keeper */);
        ctx.fillStyle = 'rgba(6,20,32,0.92)';
        ctx.beginPath(); ctx.roundRect(lx - w / 2, ly - 16 * s, w, 32 * s, 16 * s); ctx.fill();
        ctx.strokeStyle = 'rgba(255,255,255,0.75)'; ctx.lineWidth = 1.2 * s; ctx.stroke();
        ctx.fillStyle = '#ffffff'; ctx.textAlign = 'center';
        ctx.fillText(text, lx, ly + 7 * s);
        // Arrow from pill down to the flipping tile.
        ctx.strokeStyle = 'rgba(255,255,255,0.95)'; ctx.lineWidth = 3.2 * s; ctx.lineCap = 'round';
        ctx.beginPath(); ctx.moveTo(lx, ly + 17 * s); ctx.lineTo(cx, cy - 14 * s); ctx.stroke();
        ctx.fillStyle = '#ffffff';
        ctx.beginPath();
        ctx.moveTo(cx, cy - 8 * s); ctx.lineTo(cx - 5 * s, cy - 17 * s); ctx.lineTo(cx + 5 * s, cy - 17 * s);
        ctx.closePath(); ctx.fill();
      }
      ctx.restore();
    }
  }


  // Expansion systems proved in-scene on the split frame: two labelled
  // objects (key door, moon gate, drift stone, motes) with arrows, so
  // depth is shown on the board, not only listed in the atlas.
  function drawMechanicProof(v) {
    const s = transform.scale;
    const { level, state } = v;
    const fx = v.focus?.x ?? level.w / 2, fy = v.focus?.y ?? level.h / 2;
    const motesGot = (level.motes || []).filter((_, i) => state.moteMask & (1 << i)).length;
    const candidates = [];
    if (level.doors?.length) candidates.push({ at: level.doors[0],
      text: state.openedMask ? '\u269f KEY DOOR \u00b7 OPENED' : '\u269f KEY DOOR \u00b7 LOCKED' });
    if (level.portals?.length === 2) {
      const near = [...level.portals].sort((a, b) =>
        (Math.abs(a[0] - fx) + Math.abs(a[1] - fy)) - (Math.abs(b[0] - fx) + Math.abs(b[1] - fy)))[0];
      candidates.push({ at: near, text: '\u263e MOON GATE = TELEPORT' });
    }
    const moverAt = level.movers?.length ? moverCells(level, state.moverPhase || 0)[0] : null;
    if (moverAt) candidates.push({ at: moverAt,
      text: '\u25a6 DRIFT STONE SLIDES' });
    if (level.motes?.length) {
      const left = level.motes.filter((_, i) => !(state.moteMask & (1 << i)));
      if (left.length) candidates.push({ at: left[0],
        text: `\u2727 LIGHT MOTES ${motesGot}/${level.motes.length} COLLECTED` });
    }
    candidates.sort((a, b) =>
      (Math.abs(a.at[0] - fx) + Math.abs(a.at[1] - fy)) - (Math.abs(b.at[0] - fx) + Math.abs(b.at[1] - fy)));
    // Left object gets the left pill: ordering by screen x (not by
    // focus distance) keeps the two leader arrows from crossing.
    const chosen = candidates.slice(0, 2)
      .sort((a, b) => proj(a.at[0], a.at[1], 30)[0] - proj(b.at[0], b.at[1], 30)[0]);
    chosen.forEach((c, ci) => {
      const [cx, cy] = proj(c.at[0], c.at[1], 30);
      // Gold proof ring: the named object itself, not just its label.
      // Kept tight and low so it never swallows the door's LOCKED tag.
      ctx.save(); ctx.strokeStyle = 'rgba(255,217,138,0.95)'; ctx.lineWidth = 3 * s;
      ctx.beginPath(); ctx.ellipse(cx, cy + 22 * s, 29 * s, 13 * s, 0, 0, Math.PI * 2); ctx.stroke();
      ctx.restore();
      ctx.font = `900 ${17 * s}px system-ui, sans-serif`;
      const w = ctx.measureText(c.text).width + 22 * s;
      // Pills sit just above their object, staggered apart, so arrows
      // stay short and never rake across the whole right half.
      // Stagger sideways as well as up: two centred pills over two
      // neighbouring objects made their arrows cross like scissors.
      // Left object, higher pill; right object, lower pill — with lx
      // tracking cx, the leader arrows stay near-vertical and parallel
      // instead of crossing like scissors over the keeper.
      const lx = Math.max(W / 2 + w / 2 + 8, Math.min(W - 304 - w / 2, cx + (ci ? 52 : -52) * s));
      const ly = Math.max(70, cy - (ci ? 84 : 132) * s);
      ctx.fillStyle = 'rgba(6,20,32,0.92)';
      ctx.beginPath(); ctx.roundRect(lx - w / 2, ly - 15 * s, w, 30 * s, 15 * s); ctx.fill();
      ctx.strokeStyle = 'rgba(255,217,138,0.85)'; ctx.lineWidth = 1.4 * s; ctx.stroke();
      ctx.fillStyle = '#ffe9a8'; ctx.textAlign = 'center';
      ctx.fillText(c.text, lx, ly + 6 * s);
      ctx.strokeStyle = 'rgba(255,217,138,0.9)'; ctx.lineWidth = 2 * s; ctx.lineCap = 'round';
      ctx.beginPath(); ctx.moveTo(lx, ly + 13 * s); ctx.lineTo(cx, cy - 12 * s); ctx.stroke();
      ctx.fillStyle = '#ffe9a8';
      ctx.beginPath();
      ctx.moveTo(cx, cy - 6 * s); ctx.lineTo(cx - 5 * s, cy - 15 * s); ctx.lineTo(cx + 5 * s, cy - 15 * s);
      ctx.closePath(); ctx.fill();
    });
  }

  // --- Main draw -------------------------------------------------------------
  // view: {level, state, time, beamFloat, keeperPos, keeperMotion, gaitAmp,
  //        beastPos, beastMotion, raise:Map, gateOpen:Map, plankDip:Map,
  //        particles, rings, hintDir, reduce, shake:[x,y], urgent}
  function drawScene(v) {
    view = v;
    const t = v.time;
    fitTransform(v.level);
    ctx.save();
    if (v.shake) ctx.translate(v.shake[0], v.shake[1]);
    drawSky(t, v.reduce);
    drawWater(t, v.reduce);
    drawBoat(t);
    // Tiles in painter order; entities slot into the same ordering by
    // drawing tall things after their tile row band.
    const { level, state } = v;
    const order = [];
    for (let y = 0; y < level.h; y++) for (let x = 0; x < level.w; x++) order.push([x + y, x, y]);
    order.sort((a, b) => a[0] - b[0]);
    for (const [, x, y] of order) drawTile(x, y, t);
    // Beam wash over the board, then the towers and actors above it.
    drawBeam(level.light, v.beamFloat, v.urgent ? '#ffb08a' : '#ffd98a');
    if (level.light2) drawBeam(level.light2, v.beamFloat + 4, '#9fe8d8');
    drawExit(t);
    if (!state.won) level.beacons.forEach(([x, y], i) => drawBeacon(x, y, t, !!(state.beaconMask & (1 << i))));
    level.shards.forEach(([x, y], i) => drawShard(x, y, t, !!(state.shardMask & (1 << i))));
    if (!state.won) { drawMotes(t); drawMovers(t); }
    drawLighthouse(level.light, true, t);
    if (level.light2 && !state.won) drawLighthouse(level.light2, false, t);
    if (!state.won) drawBeast(t); // settlement right side: keeper + exit only
    drawKeeper(t);
    drawBeamPreview(t);
    drawChalkRoute(t);
    drawBeastIntent(t);
    drawForecastOnBoard();
    drawExitLabel();
    drawHintArrow(t);
    drawParticles();
    drawAtmosphere(t);
    if (state.won) {
      // Dawn breaking over the settled harbour: warm wash from the exit
      // side, so the right-hand scene reads as morning, not leftover night.
      ctx.save(); ctx.globalCompositeOperation = 'lighter';
      const s = transform.scale;
      const [ex2, ey2] = proj(level.exit[0], level.exit[1], 30);
      const dawn = ctx.createRadialGradient(ex2, ey2 - 60 * s, 10, ex2, ey2 - 60 * s, W * 0.55);
      dawn.addColorStop(0, 'rgba(255,205,130,0.20)');
      dawn.addColorStop(0.55, 'rgba(255,190,120,0.07)');
      dawn.addColorStop(1, 'rgba(255,190,120,0)');
      ctx.fillStyle = dawn; ctx.fillRect(0, 0, W, H);
      ctx.restore();
    }
    ctx.restore();
  }

  function draw(v) {
    const t = v.time; // urgent pulse below needs the same clock as drawScene
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    if (v.split) {
      // Before/after: same board, same camera, one step apart. Left is
      // now, right is next turn (beam +45, planks sink, gates swap,
      // beast on its landing tile).
      const names = ['E', 'SE', 'S', 'SW', 'W', 'NW', 'N', 'NE'];
      const focus = v.focus || { x: v.level.w / 2, y: v.level.h / 2, zoom: 1.4 };
      ctx.save();
      ctx.beginPath(); ctx.rect(0, 0, W / 2, H); ctx.clip();
      drawScene({ ...v, split: null, decision: null, noExitLabel: true, focus: { ...focus, fx: 0.25, fy: focus.fy ?? 0.50 } });
      drawSplitDiff(v, false); // left: outlines only, compare against right
      ctx.restore();
      ctx.save();
      ctx.beginPath(); ctx.rect(W / 2, 0, W / 2, H); ctx.clip();
      // The right half is one real step later: drift stones slide to
      // their next cells (unless frozen or the keeper blocks the
      // landing), lantern/freeze counters tick down with the turn.
      const frozenNext = v.state.freezeTurns > 0;
      const nextPhase = frozenNext ? (v.state.moverPhase || 0) : ((v.state.moverPhase || 0) ^ 1);
      const nextMovers = moverCells(v.level, nextPhase);
      const moverHeld = nextMovers.some(([mx, my]) => mx === v.state.x && my === v.state.y);
      drawScene({
        ...v, split: null, decision: null, noExitLabel: true, focus: { ...focus, fx: 0.75, fy: focus.fy ?? 0.50 },
        state: { ...v.state, a: v.split.nextA, steps: v.state.steps + 1,
          moverPhase: moverHeld ? (v.state.moverPhase || 0) : nextPhase,
          lanternTurns: Math.max(0, (v.state.lanternTurns || 0) - 1),
          freezeTurns: Math.max(0, (v.state.freezeTurns || 0) - 1) },
        beamFloat: v.beamFloat + (v.split.nextA === v.state.a ? 0 : 1), // anchored: beam holds
        raise: v.split.raise, gateOpen: v.split.gateOpen,
        beastPos: v.beastNext || v.beastPos, beastMotion: null,
        moverPos: moverHeld ? v.moverPos : nextMovers.map((c) => [...c]),
        moverMotions: [],
        chalkPoints: null, previewOn: false, intentOn: false,
      });
      drawSplitDiff(v, true); // right: RISES / SINKS / GATE OPENS labelled
      drawMechanicProof(v); // key door / moon gate proved in-scene
      ctx.restore();
      view = v;
      // Divider + time labels (white on dark; EXIT green stays focal).
      ctx.fillStyle = 'rgba(235,246,252,0.85)';
      ctx.fillRect(W / 2 - 1.5, 0, 3, H);
      const label = (cx, text) => {
        ctx.font = '900 18px system-ui, sans-serif';
        const w = ctx.measureText(text).width + 28;
        ctx.fillStyle = 'rgba(6,20,32,0.88)';
        ctx.beginPath(); ctx.roundRect(cx - w / 2, 16, w, 34, 17); ctx.fill();
        ctx.fillStyle = '#ffffff'; ctx.textAlign = 'center';
        ctx.fillText(text, cx, 38);
      };
      label(W * 0.25, `NOW \u00b7 BEAM ${names[v.state.a]}`);
      label(W * 0.655, `NEXT \u00b7 BEAM ${names[v.split.nextA]}`); // clear of Route Math panel
      ctx.font = '900 13px system-ui, sans-serif';
      const mid = '+1 STEP';
      const mw = ctx.measureText(mid).width + 22;
      ctx.fillStyle = 'rgba(6,20,32,0.92)';
      ctx.beginPath(); ctx.roundRect(W / 2 - mw / 2, H / 2 - 16, mw, 32, 16); ctx.fill();
      ctx.fillStyle = '#ffffff'; ctx.textAlign = 'center';
      ctx.fillText(mid, W / 2, H / 2 + 5);
    } else {
      drawScene(v);
    }
    const level = v.level;
    // Vignette.
    const vg = ctx.createRadialGradient(W / 2, H / 2, Math.min(W, H) * 0.42, W / 2, H / 2, Math.max(W, H) * 0.78);
    vg.addColorStop(0, 'rgba(3,12,20,0)');
    vg.addColorStop(1, 'rgba(3,12,20,0.42)');
    ctx.fillStyle = vg;
    ctx.fillRect(0, 0, W, H);
    if (v.urgent) {
      // Final-10% warning: pulsing red edge + alarm rings on the exit door.
      const pulse = v.reduce ? 0.35 : 0.30 + 0.22 * (0.5 + 0.5 * Math.sin(t * 5.2));
      ctx.strokeStyle = `rgba(255,84,60,${pulse})`;
      ctx.lineWidth = v.reduce ? 3 : 5 + 3 * Math.sin(t * 5.2);
      ctx.strokeRect(4, 4, W - 8, H - 8);
      const [ex, ey] = proj(level.exit[0], level.exit[1], 26);
      const rr = (v.reduce ? 30 : 26 + 10 * (0.5 + 0.5 * Math.sin(t * 5.2))) * transform.scale;
      ctx.strokeStyle = `rgba(255,120,90,${pulse + 0.25})`;
      ctx.lineWidth = 2.4 * transform.scale;
      ctx.beginPath();
      ctx.ellipse(ex, ey, rr, rr * 0.5, 0, 0, Math.PI * 2);
      ctx.stroke();
    }
    drawMinimap();
  }

  // Screen point -> nearest grid tile (for mouse/touch), or null.
  function tileAt(px, py) {
    if (!view) return null;
    const s = transform.scale;
    const dx = (px - transform.ox) / ((TW / 2) * s);
    const dy = (py - transform.oy + 10 * s) / ((TH / 2) * s);
    const gx = Math.round((dx + dy) / 2);
    const gy = Math.round((dy - dx) / 2);
    if (gx < 0 || gy < 0 || gx >= view.level.w || gy >= view.level.h) return null;
    return [gx, gy];
  }

  function tileScreen(x, y, z = 10) {
    return proj(x, y, z);
  }

  return { resize, draw, tileAt, tileScreen };
}
