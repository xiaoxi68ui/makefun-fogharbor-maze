// Fog Harbor Lighthouse: Tidal Maze — character motion and gait posing.
//
// Movement is a lightly under-damped spring rather than a fixed-duration
// tween. Retargeting it for the next tile preserves velocity, so holding or
// tapping a direction produces one continuous walk: a soft start, a brisk
// middle, and a settled landing, with no speed jump between steps. The gait
// phase advances with distance actually travelled, which keeps legs, body
// bob, lantern swing and footfall sounds locked to the ground.

const finite = (v, fallback = 0) => Number.isFinite(v) ? v : fallback;
export const clamp = (v, lo, hi) => Math.max(finite(lo), Math.min(finite(hi), finite(v, finite(lo))));
export const lerp = (a, b, t) => finite(a) + (finite(b) - finite(a)) * finite(t);

// One full gait cycle (both feet) covers roughly one harbour tile.
export const STRIDE_LENGTH = 0.94;
// Feet plant at the extremes of the leg swing, a quarter and three
// quarters of the way through the cycle.
export const FOOTFALL_PHASES = [0.25, 0.75];

export function createMotion(x, y, options = {}) {
  if (!options || typeof options !== 'object' || Array.isArray(options)) options = {};
  const omega = clamp(options.omega ?? 14, 0.1, 80);
  const zeta = clamp(options.zeta ?? 0.98, 0.05, 4);
  const face = finite(options.face, 1) < 0 ? -1 : 1;
  x = finite(x); y = finite(y);
  return {
    x, y, vx: 0, vy: 0, tx: x, ty: y,
    omega, zeta,
    phase: 0, distance: 0,
    moving: false, settled: true,
    face, faceTarget: face, faceVel: 0,
    accelX: 0, accelY: 0,
  };
}

export function retargetMotion(motion, x, y, options = {}) {
  if (!motion || typeof motion !== 'object') return motion;
  if (!options || typeof options !== 'object' || Array.isArray(options)) options = {};
  const { face = null, omega = null } = options;
  motion.tx = finite(x, finite(motion.tx));
  motion.ty = finite(y, finite(motion.ty));
  if (omega !== null) motion.omega = clamp(omega, 0.1, 80);
  if (face !== null && face !== 0) motion.faceTarget = face > 0 ? 1 : -1;
  const dist = Math.hypot(motion.tx - finite(motion.x), motion.ty - finite(motion.y));
  motion.moving = dist > 0.004 || Math.hypot(motion.vx, motion.vy) > 0.04;
  motion.settled = !motion.moving;
  return motion;
}

export function snapMotion(motion, x, y, options = {}) {
  if (!motion || typeof motion !== 'object') return motion;
  if (!options || typeof options !== 'object' || Array.isArray(options)) options = {};
  const { face = null } = options;
  motion.x = motion.tx = finite(x, finite(motion.x));
  motion.y = motion.ty = finite(y, finite(motion.y));
  motion.vx = motion.vy = 0;
  motion.accelX = motion.accelY = 0;
  motion.moving = false;
  motion.settled = true;
  if (face !== null && face !== 0) {
    motion.face = motion.faceTarget = face > 0 ? 1 : -1;
    motion.faceVel = 0;
  }
  return motion;
}

export function motionSpeed(motion) {
  if (!motion || typeof motion !== 'object') return 0;
  return Math.hypot(finite(motion.vx), finite(motion.vy));
}

// Advance the spring. Returns footfall / landing events for sound and
// ground feedback. Sub-stepped so a long frame cannot destabilise it.
export function advanceMotion(motion, dt, options = {}) {
  const events = [];
  if (!motion || typeof motion !== 'object' || !Number.isFinite(dt) || dt <= 0) return events;
  if (!options || typeof options !== 'object' || Array.isArray(options)) options = {};
  const reduce = !!options.reduce;
  dt = Math.min(dt, 0.25); // a suspended tab must not create millions of substeps
  for (const k of ['x', 'y', 'vx', 'vy', 'tx', 'ty', 'phase', 'distance', 'face', 'faceTarget', 'faceVel']) {
    motion[k] = finite(motion[k], k === 'face' || k === 'faceTarget' ? 1 : 0);
  }
  motion.omega = clamp(motion.omega ?? 14, 0.1, 80);
  motion.zeta = clamp(motion.zeta ?? 0.98, 0.05, 4);
  const wasSettled = motion.settled;
  const steps = Math.max(1, Math.ceil(dt / (1 / 240)));
  const h = dt / steps;
  // Reduced motion: a touch more damping, so there is no overshoot sway.
  const zeta = reduce ? Math.max(motion.zeta, 1.12) : motion.zeta;
  for (let i = 0; i < steps; i++) {
    const ax = motion.omega * motion.omega * (motion.tx - motion.x)
      - 2 * zeta * motion.omega * motion.vx;
    const ay = motion.omega * motion.omega * (motion.ty - motion.y)
      - 2 * zeta * motion.omega * motion.vy;
    motion.accelX = ax;
    motion.accelY = ay;
    motion.vx += ax * h;
    motion.vy += ay * h;
    const px = motion.x, py = motion.y;
    motion.x += motion.vx * h;
    motion.y += motion.vy * h;
    const travelled = Math.hypot(motion.x - px, motion.y - py);
    if (travelled > 0) {
      const before = motion.phase;
      motion.distance += travelled;
      motion.phase += travelled / STRIDE_LENGTH;
      // A foot plants each time the phase crosses a plant point.
      for (const plant of FOOTFALL_PHASES) {
        const crossed = Math.floor(motion.phase - plant) > Math.floor(before - plant);
        if (crossed && motionSpeed(motion) > 0.35) {
          events.push({
            type: 'footfall',
            side: plant < 0.5 ? 1 : -1,
            x: motion.x, y: motion.y,
            intensity: clamp(motionSpeed(motion) / 3.4, 0.35, 1),
          });
        }
      }
    }
    // Smooth turn: face is its own soft spring, so flipping direction
    // sweeps through a three-quarter view instead of snapping.
    const faceAccel = 95 * (motion.faceTarget - motion.face) - 15 * motion.faceVel;
    motion.faceVel += faceAccel * h;
    motion.face = clamp(motion.face + motion.faceVel * h, -1.12, 1.12);
  }
  const dist = Math.hypot(motion.tx - motion.x, motion.ty - motion.y);
  const speed = motionSpeed(motion);
  if (dist < 0.0035 && speed < 0.055) {
    motion.x = motion.tx;
    motion.y = motion.ty;
    motion.vx = motion.vy = 0;
    motion.moving = false;
    if (!wasSettled) {
      events.push({ type: 'landed', x: motion.x, y: motion.y, intensity: 0.55 });
    }
    motion.settled = true;
  } else {
    motion.moving = dist > 0.004 || speed > 0.04;
    motion.settled = false;
  }
  return events;
}

// Pose values for the keeper, in unscaled sprite units. `amp` is the gait
// amplitude (0 idle .. 1 full stride), eased by the caller so starting and
// stopping blend instead of popping. Secondary parts (lantern, hat, coat,
// scarf) sample the cycle with a phase lag, the way loose gear trails a
// walking body.
export function keeperPose(options = {}) {
  if (!options || typeof options !== 'object' || Array.isArray(options)) options = {};
  const phase = finite(options.phase), amp = finite(options.amp), time = finite(options.time);
  const reduce = !!options.reduce, face = finite(options.face, 1), leanAccel = finite(options.leanAccel);
  const a = clamp(amp, 0, 1) * (reduce ? 0.28 : 1);
  const th = phase * Math.PI * 2;
  const sin = Math.sin(th), cos = Math.cos(th);
  const idle = 1 - clamp(amp, 0, 1);
  const breath = reduce ? 0 : Math.sin(time * 1.65) * idle;
  // Body is lowest as a foot plants (th = pi/2, 3pi/2) and rises as the
  // legs pass each other: two bobs per gait cycle.
  const bob = a * (1.15 + 2.35 * (0.5 + 0.5 * Math.cos(2 * th))) + breath * 0.55;
  const legSwing = a * sin;
  const legLiftA = a * Math.max(0, cos); // leg A swings forward, lifted
  const legLiftB = a * Math.max(0, -cos);
  return {
    amp: a,
    bob,
    // Forward lean into the walk plus a whisper of acceleration lean.
    lean: a * (0.052 + 0.02 * Math.sin(th - 0.5)) + clamp(leanAccel, -0.05, 0.05),
    sway: a * 0.068 * sin + breath * 0.012,
    hipShift: a * 1.5 * sin,
    legSwing,
    legLiftA,
    legLiftB,
    // Arms counter-swing against the same-side leg.
    armSwing: -a * 0.82 * sin,
    // Lantern pendulum trails the stride; idle it breathes on its handle.
    lanternSwing: a * Math.sin(th - 0.9) + (reduce ? 0 : idle * 0.16 * Math.sin(time * 1.9)),
    lanternBob: a * 1.5 * (0.5 + 0.5 * Math.cos(2 * th - 0.9)) + breath * 0.4,
    hatTilt: a * 0.09 * Math.sin(th - 1.2) + breath * 0.01,
    coatLag: a * Math.sin(th - 1.05),
    scarfLag: a * Math.sin(th - 1.45) + (reduce ? 0 : idle * 0.22 * Math.sin(time * 2.3 + 1)),
    beardLag: a * 0.6 * Math.sin(th - 0.75),
    // Shoulders counter-rotate against the hips; the head trails a beat
    // behind the torso, the way a walking body actually stacks.
    shoulderTwist: a * 0.09 * Math.sin(th + 0.35),
    headLag: a * Math.sin(th - 1.7),
    scarfFlutter: a * Math.sin(th * 2 - 2.1) + (reduce ? 0 : idle * 0.3 * Math.sin(time * 3.1)),
    breath,
    // Shadow tightens and lightens as the body rises off the ground.
    shadowScale: 1 - bob * 0.028,
    shadowAlpha: 0.46 - bob * 0.022,
    // Turning through profile narrows the silhouette.
    widthScale: 0.7 + 0.3 * Math.abs(clamp(face, -1, 1)),
  };
}

// A tiny spring for plank dip / squash feedback.
export function createSpring(value = 0) {
  return { value: finite(value), vel: 0 };
}

export function impulseSpring(spring, amount) {
  if (!spring || typeof spring !== 'object') return spring;
  spring.value = finite(spring.value);
  spring.vel = clamp(finite(spring.vel) + finite(amount), -100, 100);
  return spring;
}

export function advanceSpring(spring, dt, options = {}) {
  if (!spring || typeof spring !== 'object' || !Number.isFinite(dt) || dt <= 0) return spring;
  if (!options || typeof options !== 'object' || Array.isArray(options)) options = {};
  const omega = clamp(options.omega ?? 17, 0.1, 80);
  const zeta = clamp(options.zeta ?? 0.42, 0.01, 4);
  dt = Math.min(dt, 0.25);
  spring.value = finite(spring.value);
  spring.vel = finite(spring.vel);
  const steps = Math.max(1, Math.ceil(dt / (1 / 240)));
  const h = dt / steps;
  for (let i = 0; i < steps; i++) {
    const accel = -omega * omega * spring.value - 2 * zeta * omega * spring.vel;
    spring.vel += accel * h;
    spring.value += spring.vel * h;
  }
  if (Math.abs(spring.value) < 0.001 && Math.abs(spring.vel) < 0.01) {
    spring.value = 0;
    spring.vel = 0;
  }
  return spring;
}
