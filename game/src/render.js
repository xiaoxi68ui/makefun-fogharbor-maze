// Fog Harbor Lighthouse: Tidal Maze — isometric 2.5D canvas renderer.
// Everything is drawn procedurally: layered water, stone piers, floating
// planks that rise in the beam, striped lighthouses with volumetric light
// cones, fog that thins where the beam passes, rain, gulls and mist.
import { isLit, beastAt } from './logic.js';
import { keeperPose, clamp } from './anim.js';

const TW = 72, TH = 30; // base tile diamond (flatter iso = bigger board)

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
    const isoW = (level.w + level.h) * (TW / 2);
    const headroom = 138; // lighthouse tower + roof above tile (0,0)
    const isoH = (level.w + level.h - 2) * (TH / 2) + headroom + 18;
    const narrow = W < 640; // HUD wraps to two rows on phones
    const topReserve = narrow ? 104 : 66;
    const bottomReserve = narrow ? 44 : 30;
    const availH = Math.max(200, H - topReserve - bottomReserve);
    const scale = Math.min((W * 0.99) / isoW, availH / isoH);
    transform.scale = scale;
    // Centre the diamond: grid centre projects to ((w-h)/2*TW/2, (w+h)/2*TH/2).
    transform.ox = W / 2 - ((level.w - level.h) / 2) * (TW / 2) * scale;
    transform.oy = topReserve + headroom * scale + Math.max(0, (availH - isoH * scale) / 2);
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
    // Moon with halo
    const mx = W * 0.74, my = H * 0.15;
    const halo = ctx.createRadialGradient(mx, my, 4, mx, my, 90);
    halo.addColorStop(0, 'rgba(240,246,255,0.35)');
    halo.addColorStop(1, 'rgba(240,246,255,0)');
    ctx.fillStyle = halo;
    ctx.fillRect(mx - 90, my - 90, 180, 180);
    ctx.fillStyle = '#eef3f8';
    ctx.beginPath(); ctx.arc(mx, my, 21, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = 'rgba(180,195,210,0.5)';
    ctx.beginPath(); ctx.arc(mx - 7, my - 4, 4, 0, Math.PI * 2); ctx.fill();
    ctx.beginPath(); ctx.arc(mx + 6, my + 7, 3, 0, Math.PI * 2); ctx.fill();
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
    const lit = isLit(level, x, y, state.a);
    const fogA = lit ? 0.04 : 0.34;
    const key = x + ',' + y;
    if (c === '~') {
      // Sparse ripple rings, so open water stays calm.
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
        if (n && '.pfgGLl'.includes(n)) touchesPath = true;
        if (n === '~') touchesWater = true;
      }
      if (touchesPath) {
        const hgt = 30 + hash(x, y, 9) * 7;
        const base = lit ? '#4c5c66' : '#2f3f49';
        const [cx, cy] = block(x, y, hgt, hgt + 12, shade(base, 1.38), shade(base, 0.66), shade(base, 0.88), 1.5);
        // Stone courses + staggered joints on both side faces.
        ctx.strokeStyle = 'rgba(12,24,32,0.45)';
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
        // Cap stones: a lighter rim diamond + moss in the joints.
        ctx.strokeStyle = lit ? 'rgba(255,233,190,0.55)' : 'rgba(190,215,230,0.35)';
        ctx.lineWidth = 1.6 * s;
        diamond(cx, cy, s, 2.5); ctx.stroke();
        if (hash(x, y, 21) > 0.5) {
          ctx.fillStyle = lit ? 'rgba(110,160,110,0.75)' : 'rgba(70,110,80,0.7)';
          for (let i = 0; i < 3; i++) {
            const gx = cx + (hash(x, y, 30 + i) - 0.5) * TW * 0.5 * s;
            const gy = cy + (hash(x, y, 40 + i) - 0.5) * TH * 0.4 * s;
            ctx.beginPath(); ctx.ellipse(gx, gy, 4.6 * s, 2.2 * s, 0, 0, Math.PI * 2); ctx.fill();
          }
        }
        // A harbour lantern post on a few wall corners, warm against stone.
        if (hash(x, y, 63) > 0.86) {
          ctx.fillStyle = '#2e3c44';
          ctx.fillRect(cx - 1.6 * s, cy - 17 * s, 3.2 * s, 17 * s);
          ctx.save();
          ctx.globalCompositeOperation = 'lighter';
          const g = ctx.createRadialGradient(cx, cy - 20 * s, 1, cx, cy - 20 * s, 20 * s);
          g.addColorStop(0, 'rgba(255,205,110,0.75)');
          g.addColorStop(1, 'rgba(255,205,110,0)');
          ctx.fillStyle = g;
          ctx.fillRect(cx - 20 * s, cy - 40 * s, 40 * s, 40 * s);
          ctx.restore();
          ctx.fillStyle = '#ffe2a0';
          ctx.fillRect(cx - 3 * s, cy - 23 * s, 6 * s, 6.5 * s);
          ctx.strokeStyle = '#2e3c44';
          ctx.lineWidth = 1.3 * s;
          ctx.strokeRect(cx - 3.8 * s, cy - 24 * s, 7.6 * s, 8.5 * s);
        }
        return;
      }
      const hgt = 9 + hash(x, y, 9) * 27;
      const base = lit ? '#4d5d66' : '#2f404b';
      const [cx, cy] = block(x, y, hgt, hgt + 14, shade(base, 1.25), shade(base, 0.72), shade(base, 0.92), 3);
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
    if (c === '.') {
      const warm = lit ? 1.18 : 0.82;
      const top = shade((x + y) % 2 ? '#7d8b91' : '#6b7a81', warm * (0.95 + hash(x, y, 4) * 0.10));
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
      drawPierDecor(x, y, cx, cy, lit, t);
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
      const accent = c === 'g' ? '#2dd4bf' : '#f5a623';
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
      ctx.fillStyle = 'rgba(255,255,255,0.75)';
      ctx.font = `700 ${11 * s}px system-ui, sans-serif`;
      ctx.textAlign = 'center';
      ctx.fillText(open > 0.5 ? 'OPEN' : 'SHUT', cx, cy + 16 * s);
    }
    // Fog veil over unlit tiles (thins in the beam).
    if (fogA > 0.05 && c !== '~') {
      const [cx, cy] = proj(x, y, c === '.' ? 11 : 8);
      ctx.fillStyle = `rgba(168,190,208,${fogA * 0.55})`;
      diamond(cx, cy, s, 0); ctx.fill();
    }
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
        : (main ? '#b8452f' : '#2f7d74');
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
    ctx.fillStyle = main ? '#8c3524' : '#25665e';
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
      const pulse = view.reduce ? 0.5 : 0.42 + 0.14 * Math.sin(t * 2.6);
      const grad = ctx.createLinearGradient(cx, cy - 150 * s, cx, cy);
      grad.addColorStop(0, 'rgba(255,217,138,0)');
      grad.addColorStop(1, `rgba(255,217,138,${pulse})`);
      ctx.fillStyle = grad;
      ctx.fillRect(cx - 17 * s, cy - 165 * s, 34 * s, 165 * s);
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
    ctx.fillStyle = unlocked ? '#ffca6a' : '#3a2c1c';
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
    const { level, state } = view;
    const s = transform.scale;
    const unlocked = state.shardMask === (1 << level.shards.length) - 1;
    const [cx, cy] = proj(level.exit[0], level.exit[1], 10);
    const text = unlocked ? 'EXIT — OPEN' : 'LOCKED — NEED SHARDS';
    ctx.font = `800 ${12 * s}px system-ui, sans-serif`;
    const w = ctx.measureText(text).width + 18 * s;
    ctx.fillStyle = unlocked ? 'rgba(20,70,50,0.88)' : 'rgba(8,26,39,0.88)';
    ctx.strokeStyle = unlocked ? 'rgba(120,255,190,0.8)' : 'rgba(255,217,138,0.75)';
    ctx.lineWidth = 1.2 * s;
    ctx.beginPath();
    ctx.roundRect(cx - w / 2, cy + 8 * s, w, 20 * s, 9 * s);
    ctx.fill(); ctx.stroke();
    ctx.fillStyle = unlocked ? '#b8ffd8' : '#ffe2a0';
    ctx.textAlign = 'center';
    ctx.fillText(text, cx, cy + 22.5 * s);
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
    const s = transform.scale;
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
    const s = transform.scale;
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
    pool.addColorStop(0, 'rgba(255,205,110,0.34)');
    pool.addColorStop(1, 'rgba(255,205,110,0)');
    ctx.fillStyle = pool;
    ctx.fillRect(poolX - 52 * s, groundY - 26 * s, 104 * s, 52 * s);
    ctx.restore();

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
    ctx.strokeStyle = '#9c4038';
    ctx.lineWidth = 3.6 * s;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(-faceSign * 2.6 * s, -34.5 * s);
    ctx.quadraticCurveTo(
      -faceSign * (8 + pose.amp * 2.5) * s, (-32 + pose.scarfLag * 2.2) * s,
      -faceSign * (12.5 + pose.amp * 3.5) * s, (-27.5 + pose.scarfLag * 3.6) * s,
    );
    ctx.stroke();

    // Oilskin coat: shoulders steady, hem swinging with a lag.
    const hemSway = pose.coatLag * 2.3 * s;
    const hemY = (-15.2 + Math.abs(pose.coatLag) * 0.7) * s; // short enough to show the stride
    ctx.fillStyle = '#c9862f';
    ctx.beginPath();
    ctx.moveTo(-6.2 * s, -31 * s);
    ctx.lineTo(6.2 * s, -31 * s);
    ctx.quadraticCurveTo(8.8 * s, -21 * s, 8.6 * s + hemSway, hemY);
    ctx.quadraticCurveTo(0, hemY + 2.2 * s, -8.6 * s + hemSway, hemY);
    ctx.quadraticCurveTo(-8.8 * s, -21 * s, -6.2 * s, -31 * s);
    ctx.closePath(); ctx.fill();
    ctx.fillStyle = 'rgba(90,50,10,0.45)';
    ctx.fillRect(-7.6 * s, -20 * s, 15.2 * s, 3.4 * s);
    ctx.fillStyle = '#5d4630';
    ctx.fillRect(faceSign * 1.2 * s, -19.6 * s, 3 * s, 2.6 * s); // belt buckle
    ctx.fillStyle = '#a56a24';
    ctx.beginPath();
    ctx.moveTo(-6.2 * s, -31 * s); ctx.lineTo(6.2 * s, -31 * s);
    ctx.lineTo(3.4 * s, -36 * s); ctx.lineTo(-3.4 * s, -36 * s);
    ctx.closePath(); ctx.fill();
    // Scarf wrap at the throat.
    ctx.fillStyle = '#b04a40';
    ctx.beginPath();
    ctx.ellipse(0, -34.8 * s, 5.2 * s, 2.4 * s, 0, 0, Math.PI * 2);
    ctx.fill();

    // Far arm counter-swings against the near leg.
    ctx.strokeStyle = '#a56a24';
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
    ctx.strokeStyle = '#b57a2c';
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
    glow.addColorStop(0, 'rgba(255,220,150,0.9)');
    glow.addColorStop(1, 'rgba(255,190,80,0)');
    ctx.fillStyle = glow;
    ctx.fillRect(lx - 30 * s, ly - 30 * s, 60 * s, 60 * s);
    ctx.restore();
    ctx.save();
    ctx.translate(lx, ly);
    ctx.rotate(swingAngle * 0.75);
    ctx.fillStyle = '#ffe2a0';
    ctx.fillRect(-3.4 * s, -4.4 * s, 6.8 * s, 8.8 * s);
    ctx.strokeStyle = '#2e3c44';
    ctx.lineWidth = 1.6 * s;
    ctx.strokeRect(-4.2 * s, -5.4 * s, 8.4 * s, 10.8 * s);
    ctx.beginPath(); ctx.arc(0, -5.4 * s, 3 * s, Math.PI, 0); ctx.stroke();
    ctx.restore();

    // Head, beard and sou'wester, all trailing the stride a beat behind.
    const headY = (-40 + pose.breath * 0.5) * s;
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
    ctx.restore();
    ctx.restore();
  }
  function drawBeast(t) {
    const { beastPos, beastMotion } = view;
    if (!beastPos) return;
    const s = transform.scale;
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
    for (let i = 0; i < 7; i++) {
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
    // Horns + glowing eyes + teeth.
    ctx.strokeStyle = 'rgba(190,215,235,0.85)';
    ctx.lineWidth = 2.6 * s;
    ctx.lineCap = 'round';
    for (const side of [-1, 1]) {
      ctx.beginPath();
      ctx.moveTo(cx + side * 7 * s, groundY - hover - 26 * s);
      ctx.quadraticCurveTo(cx + side * 14 * s, groundY - hover - 34 * s, cx + side * 11 * s, groundY - hover - 40 * s);
      ctx.stroke();
    }
    const blink = (!view.reduce && (t % 3.7) > 3.55) ? 0.15 : 1;
    ctx.fillStyle = '#ff5d47';
    const lookX = clamp(screenVx * 2.4, -2.4, 2.4) * s;
    const lookY = clamp(screenVy * 2.4, -1.4, 1.4) * s;
    for (const side of [-1, 1]) {
      ctx.beginPath();
      ctx.ellipse(cx + side * 5.4 * s + lookX, groundY - hover - 19 * s + lookY, 2.5 * s, 2.5 * s * blink, 0, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.fillStyle = 'rgba(240,248,255,0.9)';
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
    const cell = Math.max(7, Math.min(10, 140 / Math.max(level.w, level.h)));
    const mw = level.w * cell, mh = level.h * cell;
    const mx = W - mw - 14, my = 104;
    ctx.fillStyle = 'rgba(7,22,33,0.72)';
    ctx.strokeStyle = 'rgba(160,200,225,0.45)';
    ctx.lineWidth = 1;
    const r = 8;
    ctx.beginPath();
    ctx.roundRect(mx - 8, my - 24, mw + 16, mh + 34, r);
    ctx.fill(); ctx.stroke();
    ctx.fillStyle = 'rgba(220,238,250,0.9)';
    ctx.font = '700 10px system-ui, sans-serif';
    ctx.textAlign = 'left';
    ctx.fillText('MAP', mx - 2, my - 10);
    for (let y = 0; y < level.h; y++) for (let x = 0; x < level.w; x++) {
      const explored = state.explored.has(x + ',' + y);
      const c = level.tiles[y][x];
      let fill = 'rgba(90,120,140,0.16)';
      if (explored) {
        fill = { '.': '#7d8f96', p: '#a97c4c', f: '#8d7a5e', g: '#2dd4bf', G: '#f5a623', '#': '#42525c', '~': '#17455e', L: '#e8e2d4', l: '#9fd8ce' }[c] || '#7d8f96';
      }
      ctx.fillStyle = fill;
      ctx.fillRect(mx + x * cell + 0.5, my + y * cell + 0.5, cell - 1, cell - 1);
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
    const beast = beastAt(level, state.steps);
    if (beast) {
      ctx.fillStyle = '#ff5d47';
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

  // --- Main draw -------------------------------------------------------------
  // view: {level, state, time, beamFloat, keeperPos, keeperMotion, gaitAmp,
  //        beastPos, beastMotion, raise:Map, gateOpen:Map, plankDip:Map,
  //        particles, rings, hintDir, reduce, shake:[x,y], urgent}
  function draw(v) {
    view = v;
    const t = v.time;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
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
    level.beacons.forEach(([x, y], i) => drawBeacon(x, y, t, !!(state.beaconMask & (1 << i))));
    level.shards.forEach(([x, y], i) => drawShard(x, y, t, !!(state.shardMask & (1 << i))));
    drawLighthouse(level.light, true, t);
    if (level.light2) drawLighthouse(level.light2, false, t);
    drawBeast(t);
    drawKeeper(t);
    drawExitLabel();
    drawHintArrow(t);
    drawParticles();
    drawAtmosphere(t);
    ctx.restore();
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
