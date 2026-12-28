'use strict';
/* Hog Line Heroes — a complete curling match against an AI skip.
   Plain canvas + WebAudio, no libraries, no network, no external assets.
   Sheet coordinates are metres: x across the sheet (0 = centre line),
   y down the sheet from the hack (0) toward the far house. */

const $ = (id) => document.getElementById(id);
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const lerp = (a, b, t) => a + (b - a) * t;
const dist2 = (ax, ay, bx, by) => (ax - bx) * (ax - bx) + (ay - by) * (ay - by);

/* ---------- sheet geometry & tuning ---------- */
const HALF_W = 2.375;
const TEE_Y = 35;
const HOG_Y = 28.6;
const BACK_Y = 36.83;
const HOUSE_R = 1.83;
const STONE_R = 0.145;
const HACK_Y = 0.6;
const SHEET_TOP = 38.6;
const FRICTION = 0.42;
const CURL_K = 0.055;
const RESTITUTION = 0.92;
const STONES_PER_END = 6;
const SPEED_MIN = 2.2, SPEED_MAX = 9.5;
const powerToSpeed = (p) => SPEED_MIN + clamp(p, 0, 1) * (SPEED_MAX - SPEED_MIN);
const speedToPower = (v) => clamp((v - SPEED_MIN) / (SPEED_MAX - SPEED_MIN), 0, 1);
const drawSpeed = (d) => Math.sqrt(2 * FRICTION * Math.max(0, d));

const DIFFICULTY = {
  club:  { label: 'Club',  angleErr: 0.55, powerErr: 0.013, candidates: 0.55 },
  pro:   { label: 'Pro',   angleErr: 0.30, powerErr: 0.007, candidates: 0.8 },
  world: { label: 'World', angleErr: 0.14, powerErr: 0.0035, candidates: 1 },
};

/* ---------- seeded rng ---------- */
const params = new URLSearchParams(location.search);
let rngState = (parseInt(params.get('seed') || '', 10) >>> 0) || ((Math.random() * 1e9) >>> 0);
function rng() {
  rngState |= 0; rngState = (rngState + 0x6D2B79F5) | 0;
  let t = Math.imul(rngState ^ (rngState >>> 15), 1 | rngState);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}
const gauss = () => (rng() + rng() + rng() - 1.5) / 1.5;

/* ---------- audio (all synthesised) ---------- */
const AudioFX = {
  ctx: null, master: null, slideGain: null, muted: false, noiseBuf: null,
  ensure() {
    if (this.ctx) { if (this.ctx.state === 'suspended') this.ctx.resume(); return; }
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      this.ctx = new AC();
      this.master = this.ctx.createGain();
      this.master.gain.value = this.muted ? 0 : 0.9;
      this.master.connect(this.ctx.destination);
      const len = this.ctx.sampleRate * 2;
      const buf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
      const d = buf.getChannelData(0);
      let last = 0;
      for (let i = 0; i < len; i++) { const w = Math.random() * 2 - 1; last = (last + 0.04 * w) / 1.04; d[i] = last * 3.2; }
      const src = this.ctx.createBufferSource(); src.buffer = buf; src.loop = true;
      const filt = this.ctx.createBiquadFilter(); filt.type = 'bandpass'; filt.frequency.value = 420; filt.Q.value = 0.7;
      this.slideGain = this.ctx.createGain(); this.slideGain.gain.value = 0;
      src.connect(filt); filt.connect(this.slideGain); this.slideGain.connect(this.master);
      src.start();
      this.noiseBuf = buf;
    } catch (e) { this.ctx = null; }
  },
  setSlide(speed) {
    if (!this.ctx || !this.slideGain) return;
    const g = clamp(speed / 9, 0, 1) * 0.16;
    this.slideGain.gain.setTargetAtTime(g, this.ctx.currentTime, 0.08);
  },
  burst(freq, dur, gain, type) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    const src = this.ctx.createBufferSource(); src.buffer = this.noiseBuf;
    src.playbackRate.value = 1.6;
    const f = this.ctx.createBiquadFilter(); f.type = type || 'bandpass'; f.frequency.value = freq; f.Q.value = 1.1;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(gain, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    src.connect(f); f.connect(g); g.connect(this.master);
    src.start(t, Math.random()); src.stop(t + dur + 0.02);
  },
  clack(strength) {
    if (!this.ctx) return;
    const s = clamp(strength, 0.05, 1);
    this.burst(2400, 0.09, 0.5 * s, 'highpass');
    const t = this.ctx.currentTime;
    const o = this.ctx.createOscillator(); o.type = 'sine'; o.frequency.value = 1180;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.22 * s, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.14);
    o.connect(g); g.connect(this.master); o.start(t); o.stop(t + 0.16);
  },
  sweepTick() { this.burst(900 + Math.random() * 500, 0.16, 0.10); },
  click() { this.burst(1600, 0.05, 0.12, 'highpass'); },
  release() { this.burst(600, 0.25, 0.14); },
  jingle(win) {
    if (!this.ctx) return;
    const notes = win ? [523, 659, 784, 1047] : [392, 370, 349, 311];
    notes.forEach((fq, i) => {
      const t = this.ctx.currentTime + i * 0.16;
      const o = this.ctx.createOscillator(); o.type = 'triangle'; o.frequency.value = fq;
      const g = this.ctx.createGain();
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(0.2, t + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.42);
      o.connect(g); g.connect(this.master); o.start(t); o.stop(t + 0.45);
    });
  },
  toggleMute() {
    this.muted = !this.muted;
    if (this.master) this.master.gain.value = this.muted ? 0 : 0.9;
    return this.muted;
  },
};

/* ---------- game state ---------- */
const G = {
  phase: 'menu',
  paused: false,
  difficulty: 'pro',
  endsTotal: 4,
  end: 1,
  hammer: 'you',
  turn: 'you',
  thrown: { you: 0, ai: 0 },
  stones: [],
  score: { you: 0, ai: 0 },
  endScores: [],
  history: [],
  stats: { you: { shots: 0, inHouse: 0, takeouts: 0, guards: 0 }, ai: { shots: 0, inHouse: 0, takeouts: 0, guards: 0 } },
  aimAngle: 0,
  spinDir: -1,
  spinAmt: 0.55,
  charge: 0,
  sweeping: false,
  sweepHeat: 0,
  sweepExhausted: false,
  speedMul: 1.5,
  cameraY: 33,
  cameraTargetY: 33,
  activeStone: null,
  shotSnapshot: null,
  shotMeta: null,
  lastShot: null,
  replayT: 0,
  aiPlan: null,
  aiTimer: 0,
  message: '',
  bannerUntil: 0,
  time: 0,
  particles: [],
  staged: false,
};
let stoneSeq = 0;

function newStone(team, x, y) {
  return { id: ++stoneSeq, team, x, y, vx: 0, vy: 0, spin: 0, angle: rng() * 6.28, inPlay: true, delivered: false, touched: false };
}
const teamName = (t) => (t === 'you' ? 'You' : 'AI Skip');
const other = (t) => (t === 'you' ? 'ai' : 'you');
const stoneSpeed = (s) => Math.hypot(s.vx, s.vy);
const inHouse = (s) => Math.hypot(s.x, s.y - TEE_Y) <= HOUSE_R + STONE_R;
const inFreeGuardZone = (s) => s.y > HOG_Y && s.y < TEE_Y - HOUSE_R && !inHouse(s);

/* ---------- physics ---------- */
function stepPhysics(stones, dt, opts) {
  opts = opts || {};
  for (const s of stones) {
    if (!s.inPlay) continue;
    const v = stoneSpeed(s);
    if (v <= 0) continue;
    const swept = opts.sweeping && s.delivered && v > 0.4;
    const fric = FRICTION * (swept ? 0.62 : 1);
    const curlScale = clamp(1.8 / (v + 0.8), 0.4, 1.5) * (swept ? 0.32 : 1);
    const aLat = s.spin * CURL_K * curlScale;
    const ux = s.vx / v, uy = s.vy / v;
    s.vx += uy * aLat * dt;
    s.vy += -ux * aLat * dt;
    const nv = Math.max(0, v - fric * dt);
    if (nv <= 0.028) { s.vx = 0; s.vy = 0; }
    else { const k = nv / Math.max(stoneSpeed(s), 1e-9); s.vx *= k; s.vy *= k; }
    s.x += s.vx * dt;
    s.y += s.vy * dt;
    s.angle += s.spin * dt * (0.6 + v * 0.25);
    if (Math.abs(s.x) - STONE_R > HALF_W || s.y - STONE_R > BACK_Y || s.y + STONE_R < -0.5) {
      s.inPlay = false; s.vx = 0; s.vy = 0;
      if (opts.onOut) opts.onOut(s);
    }
  }
  for (let i = 0; i < stones.length; i++) {
    const a = stones[i];
    if (!a.inPlay) continue;
    for (let j = i + 1; j < stones.length; j++) {
      const b = stones[j];
      if (!b.inPlay) continue;
      const dx = b.x - a.x, dy = b.y - a.y;
      const d2 = dx * dx + dy * dy, minD = STONE_R * 2;
      if (d2 >= minD * minD || d2 === 0) continue;
      const d = Math.sqrt(d2), nx = dx / d, ny = dy / d;
      const overlap = (minD - d) / 2;
      a.x -= nx * overlap; a.y -= ny * overlap;
      b.x += nx * overlap; b.y += ny * overlap;
      const rvx = b.vx - a.vx, rvy = b.vy - a.vy;
      const rel = rvx * nx + rvy * ny;
      if (rel < 0) {
        const impulse = -(1 + RESTITUTION) * rel / 2;
        a.vx -= impulse * nx; a.vy -= impulse * ny;
        b.vx += impulse * nx; b.vy += impulse * ny;
        const tx = -ny, ty = nx;
        const tang = (rvx * tx + rvy * ty) * 0.045;
        a.vx += tang * tx; a.vy += tang * ty;
        b.vx -= tang * tx; b.vy -= tang * ty;
        const spinShare = (a.spin + b.spin) / 2;
        a.spin = a.spin * 0.55 + spinShare * 0.2;
        b.spin = b.spin * 0.55 + spinShare * 0.2 + (a.delivered ? a.spin * 0.15 : 0);
        a.touched = true; b.touched = true;
        if (opts.onClack) opts.onClack(clamp(Math.abs(rel) / 4, 0, 1), (a.x + b.x) / 2, (a.y + b.y) / 2);
      }
    }
  }
}
const allStopped = (stones) => stones.every((s) => !s.inPlay || stoneSpeed(s) === 0);

function simulateShot(baseStones, team, angleDeg, power, spin, sweepPlan) {
  const stones = baseStones.filter((s) => s.inPlay).map((s) => ({ ...s, delivered: false, touched: false }));
  const rad = (angleDeg * Math.PI) / 180;
  const v = powerToSpeed(power);
  const shot = newStone(team, 0, HACK_Y);
  shot.vx = Math.sin(rad) * v; shot.vy = Math.cos(rad) * v;
  shot.spin = spin; shot.delivered = true;
  stones.push(shot);
  const path = [{ x: shot.x, y: shot.y }];
  const dt = 1 / 90;
  let t = 0;
  while (!allStopped(stones) && t < 30) {
    const sweeping = sweepPlan ? sweepPlan(shot, t) : false;
    stepPhysics(stones, dt, { sweeping });
    t += dt;
    if (dist2(shot.x, shot.y, path[path.length - 1].x, path[path.length - 1].y) > 0.04) {
      path.push({ x: shot.x, y: shot.y });
    }
  }
  return { stones, shot, path, time: t };
}

/* ---------- scoring ---------- */
function scorePosition(stones) {
  const live = stones.filter((s) => s.inPlay && inHouse(s));
  if (!live.length) return { team: null, points: 0, counting: [] };
  const ranked = live
    .map((s) => ({ s, d: Math.hypot(s.x, s.y - TEE_Y) }))
    .sort((a, b) => a.d - b.d);
  const winner = ranked[0].s.team;
  const counting = [];
  for (const r of ranked) {
    if (r.s.team !== winner) break;
    counting.push(r.s);
  }
  return { team: winner, points: counting.length, counting };
}

/* ---------- AI skip ---------- */
/* Rate a resulting position from the AI's point of view. */
function evaluatePosition(stones, stonesLeftAi, stonesLeftYou) {
  const sc = scorePosition(stones);
  let val = 0;
  if (sc.team === 'ai') val += sc.points * 2.6;
  if (sc.team === 'you') val -= sc.points * 2.6;
  for (const s of stones) {
    if (!s.inPlay) continue;
    const d = Math.hypot(s.x, s.y - TEE_Y);
    const sign = s.team === 'ai' ? 1 : -1;
    if (d <= HOUSE_R + STONE_R) val += sign * (1.5 * Math.exp(-d * 1.15) + 0.25);
    else if (inFreeGuardZone(s)) {
      // a guard is worth more when it covers a friendly counting stone
      const covers = stones.some((o) => o.inPlay && o.team === s.team && inHouse(o) &&
        Math.abs(o.x - s.x) < 0.45 && o.y > s.y);
      val += sign * (covers ? 0.55 : 0.18) * (1 - Math.abs(s.x) / (HALF_W + 1));
    }
  }
  // last-stone advantage nudges late-end aggression
  if (stonesLeftAi > stonesLeftYou) val += 0.12;
  if (stonesLeftYou > stonesLeftAi) val -= 0.12;
  return val;
}

/* Aim helper: find angle/spin so an unswept stone finishes near (tx,ty)
   at the given power, by bisecting the simulated finish x. */
function solveAngle(tx, ty, power, spin) {
  let lo = -6, hi = 6, best = 0, bestErr = 1e9;
  for (let i = 0; i < 14; i++) {
    const mid = (lo + hi) / 2;
    const sim = simulateShot([], 'ai', mid, power, spin);
    // where does the stone cross the target's y?
    let crossX = sim.shot.x;
    for (let k = 1; k < sim.path.length; k++) {
      if (sim.path[k].y >= ty) {
        const a = sim.path[k - 1], b = sim.path[k];
        const f = (ty - a.y) / Math.max(1e-6, b.y - a.y);
        crossX = lerp(a.x, b.x, clamp(f, 0, 1));
        break;
      }
    }
    const err = crossX - tx;
    if (Math.abs(err) < bestErr) { bestErr = Math.abs(err); best = mid; }
    if (err > 0) hi = mid; else lo = mid;
  }
  return best;
}

function aiChooseShot() {
  const diff = DIFFICULTY[G.difficulty];
  const live = G.stones.filter((s) => s.inPlay);
  const shotIndex = G.thrown.you + G.thrown.ai;
  const candidates = [];
  const add = (plan, angle, power, spin) => candidates.push({ plan, angle, power: clamp(power, 0.03, 1), spin });

  // draws: button and a ring of spots around it
  const drawSpots = [[0, TEE_Y], [0.45, TEE_Y - 0.35], [-0.45, TEE_Y - 0.35],
    [0.8, TEE_Y + 0.3], [-0.8, TEE_Y + 0.3], [0, TEE_Y - 0.95], [0.25, TEE_Y + 0.75], [-0.25, TEE_Y + 0.75]];
  for (const [tx, ty] of drawSpots) {
    for (const spin of [-0.55, 0.55]) {
      const power = speedToPower(drawSpeed(ty - HACK_Y));
      add('Draw', solveAngle(tx, ty, power, spin), power, spin);
    }
  }
  // guards: centre and corner, in front of own best stone
  const guardSpots = [[0, 31.4], [0.95, 30.6], [-0.95, 30.6], [0.4, 30.2], [-0.4, 30.2]];
  const ownBest = live.filter((s) => s.team === 'ai' && inHouse(s))
    .sort((a, b) => Math.hypot(a.x, a.y - TEE_Y) - Math.hypot(b.x, b.y - TEE_Y))[0];
  if (ownBest) guardSpots.push([ownBest.x, ownBest.y - 3.4]);
  for (const [tx, ty] of guardSpots) {
    const spin = tx >= 0 ? 0.5 : -0.5;
    const power = speedToPower(drawSpeed(ty - HACK_Y));
    add('Guard', solveAngle(tx, ty, power, spin), power, spin);
  }
  // takeouts / peels / freezes on opponent stones, raises on own guards
  for (const s of live) {
    if (s.team === 'you' && (inHouse(s) || inFreeGuardZone(s))) {
      if (!(shotIndex < 4 && inFreeGuardZone(s))) {
        for (const w of [7.4, 8.4]) {
          const power = speedToPower(w);
          add(inHouse(s) ? 'Takeout' : 'Peel', solveAngle(s.x, s.y, power, 0.18), power, 0.18);
          add(inHouse(s) ? 'Takeout' : 'Peel', solveAngle(s.x, s.y, power, -0.18), power, -0.18);
        }
      }
      if (inHouse(s)) {
        const power = speedToPower(drawSpeed(s.y - STONE_R * 2 - HACK_Y));
        add('Freeze', solveAngle(s.x, s.y - STONE_R * 2, power, 0.4), power, 0.4);
      }
    }
    if (s.team === 'ai' && inFreeGuardZone(s)) {
      const power = speedToPower(6.6);
      add('Raise', solveAngle(s.x, s.y, power, 0.15), power, 0.15);
    }
  }

  const leftAi = STONES_PER_END - G.thrown.ai - 1;
  const leftYou = STONES_PER_END - G.thrown.you;
  let best = null, bestVal = -1e9;
  const stride = Math.max(1, Math.round(1 / diff.candidates));
  candidates.forEach((c, idx) => {
    if (idx % stride !== 0 && c.plan !== 'Takeout') return;
    const sim = simulateShot(G.stones, 'ai', c.angle, c.power, c.spin);
    let val = evaluatePosition(sim.stones, leftAi, leftYou);
    // penalise hogging our own stone or throwing it through
    if (!sim.shot.inPlay) val -= 0.35;
    else if (sim.shot.y + STONE_R < HOG_Y && !sim.shot.touched) val -= 1.2;
    val += rng() * 0.02;
    if (val > bestVal) { bestVal = val; best = c; }
  });
  if (!best) best = candidates[0];
  // execution error by difficulty
  best = { ...best };
  best.angle += gauss() * diff.angleErr;
  best.power = clamp(best.power + gauss() * diff.powerErr, 0.03, 1);
  return best;
}

/* ---------- match flow ---------- */
function setMessage(m) { G.message = m; $('message').textContent = m; }
function banner(text, ms) {
  $('bannerText').textContent = text;
  $('banner').classList.remove('hidden');
  G.bannerUntil = G.time + (ms || 1800) / 1000;
}

function startMatch(difficulty, endsTotal) {
  G.difficulty = difficulty || G.difficulty;
  G.endsTotal = endsTotal || G.endsTotal;
  G.score = { you: 0, ai: 0 };
  G.endScores = [];
  G.history = [];
  G.stats = { you: { shots: 0, inHouse: 0, takeouts: 0, guards: 0 }, ai: { shots: 0, inHouse: 0, takeouts: 0, guards: 0 } };
  G.hammer = 'you';
  G.lastShot = null;
  hideOverlay();
  startEnd(1);
}

function startEnd(n) {
  G.end = n;
  G.stones = [];
  G.thrown = { you: 0, ai: 0 };
  G.turn = other(G.hammer);
  G.activeStone = null;
  G.cameraTargetY = 33;
  banner('End ' + n + ' — ' + (G.hammer === 'you' ? 'you have the hammer' : 'AI has the hammer'), 2000);
  beginTurn();
  refreshUI();
}

function beginTurn() {
  if (G.thrown.you >= STONES_PER_END && G.thrown.ai >= STONES_PER_END) { finishEnd(); return; }
  G.turn = (G.thrown[other(G.hammer)] <= G.thrown[G.hammer]) ? other(G.hammer) : G.hammer;
  if (G.thrown[G.turn] >= STONES_PER_END) G.turn = other(G.turn);
  G.sweepHeat = 0; G.sweepExhausted = false; G.sweeping = false;
  if (G.turn === 'you') {
    G.phase = 'aim';
    G.charge = 0;
    G.cameraTargetY = 33;
    setMessage('Your stone ' + (G.thrown.you + 1) + ' of ' + STONES_PER_END +
      '. Drag to aim, hold SPACE to charge, release to deliver.');
  } else {
    G.phase = 'aiThink';
    G.aiTimer = 0.9;
    G.cameraTargetY = 33;
    setMessage('AI skip is reading the house…');
  }
  refreshUI();
}

function deliver(team, angleDeg, power, spin, plan) {
  G.shotSnapshot = G.stones.filter((s) => s.inPlay).map((s) => ({ ...s }));
  const rad = (angleDeg * Math.PI) / 180;
  const v = powerToSpeed(power);
  const stone = newStone(team, 0, HACK_Y);
  stone.vx = Math.sin(rad) * v;
  stone.vy = Math.cos(rad) * v;
  stone.spin = spin;
  stone.delivered = true;
  G.stones.push(stone);
  G.activeStone = stone;
  G.thrown[team]++;
  G.stats[team].shots++;
  G.shotMeta = {
    team, power, plan: plan || classifyPower(power), angle: angleDeg, spin,
    trajectory: [{ x: stone.x, y: stone.y, t: 0 }],
    clacks: 0, startTime: G.time, swept: false,
  };
  G.phase = 'sliding';
  G.sweepHeat = 0; G.sweepExhausted = false;
  AudioFX.release();
  refreshUI();
}

function classifyPower(power) {
  if (power < 0.40) return 'Guard';
  if (power < 0.52) return 'Draw';
  if (power < 0.78) return 'Hit';
  return 'Peel';
}

function resolveShot() {
  const meta = G.shotMeta;
  const stone = G.activeStone;
  const shotIndex = G.thrown.you + G.thrown.ai - 1; // 0-based index of this shot
  let note = '';

  // hog-line rule: delivered stone must cross the far hog line
  if (stone.inPlay && stone.y + STONE_R < HOG_Y && !stone.touched) {
    stone.inPlay = false;
    note = 'hogged — removed';
  }
  // free-guard rule: first four stones, opponent guards in the zone are protected
  if (shotIndex < 4 && G.shotSnapshot) {
    const removedGuard = G.shotSnapshot.some((snap) => {
      if (snap.team === meta.team || !inFreeGuardZone(snap)) return false;
      const now = G.stones.find((s) => s.id === snap.id);
      return !now || !now.inPlay;
    });
    if (removedGuard) {
      G.stones = G.shotSnapshot.map((s) => ({ ...s, vx: 0, vy: 0, delivered: false }));
      note = 'free-guard violation — stones restored, delivered stone removed';
      banner('Free-guard rule!', 1600);
    }
  }

  const finalStone = G.stones.find((s) => s.id === stone.id);
  const oppRemoved = G.shotSnapshot
    ? G.shotSnapshot.filter((snap) => snap.team !== meta.team &&
        !G.stones.some((s) => s.id === snap.id && s.inPlay)).length
    : 0;
  if (oppRemoved > 0) G.stats[meta.team].takeouts += oppRemoved;
  if (finalStone && finalStone.inPlay && inHouse(finalStone)) G.stats[meta.team].inHouse++;
  if (finalStone && finalStone.inPlay && inFreeGuardZone(finalStone)) G.stats[meta.team].guards++;

  const where = !finalStone || !finalStone.inPlay ? 'out of play'
    : inHouse(finalStone) ? 'in the house, ' + Math.hypot(finalStone.x, finalStone.y - TEE_Y).toFixed(2) + ' m from the button'
    : inFreeGuardZone(finalStone) ? 'guard in front of the house'
    : 'stopped at ' + finalStone.y.toFixed(1) + ' m';
  const entry = {
    end: G.end, team: meta.team, n: G.thrown[meta.team], plan: meta.plan,
    text: meta.plan + ' — ' + where + (oppRemoved ? ', removed ' + oppRemoved : '') + (note ? ' (' + note + ')' : ''),
  };
  G.history.push(entry);
  G.lastShot = {
    team: meta.team, plan: meta.plan,
    snapshot: G.shotSnapshot || [],
    trajectory: meta.trajectory,
    finalStones: G.stones.filter((s) => s.inPlay).map((s) => ({ ...s })),
  };
  G.activeStone = null;
  G.shotMeta = null;
  AudioFX.setSlide(0);
  setMessage(teamName(meta.team) + ': ' + entry.text + '.');
  refreshUI();
  if (G.staged) return;
  setTimeout(() => { if (!G.paused) beginTurn(); else G.pendingTurn = true; }, 650);
}

function finishEnd() {
  const sc = scorePosition(G.stones);
  const row = { you: 0, ai: 0 };
  if (sc.team) row[sc.team] = sc.points;
  G.endScores.push(row);
  G.score.you += row.you;
  G.score.ai += row.ai;
  const prevHammer = G.hammer;
  if (sc.team) G.hammer = other(sc.team); // blank end keeps the hammer
  G.phase = 'endSummary';
  G.cameraTargetY = 33.4;
  refreshUI();
  const last = G.end >= G.endsTotal;
  const title = sc.team
    ? teamName(sc.team) + ' score' + (sc.team === 'you' ? '' : 's') + ' ' + sc.points + ' in end ' + G.end
    : 'Blank end ' + G.end;
  AudioFX.jingle(sc.team === 'you');
  if (last) { finishMatch(); return; }
  showOverlay(title,
    'Score: You ' + G.score.you + ' — ' + G.score.ai + ' AI Skip. ' +
    (sc.team
      ? 'Hammer passes to ' + (G.hammer === 'you' ? 'you' : 'the AI') + '.'
      : 'Blank end, so ' + (prevHammer === 'you' ? 'you keep' : 'the AI keeps') + ' the hammer.'),
    endsTableHTML(),
    [{ label: 'Start end ' + (G.end + 1), fn: () => { hideOverlay(); startEnd(G.end + 1); } }]);
}

function finishMatch() {
  G.phase = 'matchOver';
  const youWin = G.score.you > G.score.ai;
  const tie = G.score.you === G.score.ai;
  AudioFX.jingle(youWin);
  const statsHTML =
    '<table><tr><th></th><th>You</th><th>AI Skip</th></tr>' +
    '<tr><td>Final score</td><td><strong>' + G.score.you + '</strong></td><td><strong>' + G.score.ai + '</strong></td></tr>' +
    '<tr><td>Stones in the house</td><td>' + G.stats.you.inHouse + ' / ' + G.stats.you.shots + '</td><td>' + G.stats.ai.inHouse + ' / ' + G.stats.ai.shots + '</td></tr>' +
    '<tr><td>Opponent stones removed</td><td>' + G.stats.you.takeouts + '</td><td>' + G.stats.ai.takeouts + '</td></tr>' +
    '<tr><td>Guards placed</td><td>' + G.stats.you.guards + '</td><td>' + G.stats.ai.guards + '</td></tr></table>' +
    endsTableHTML();
  showOverlay(
    tie ? 'A tied match!' : youWin ? 'You win the match!' : 'The AI skip wins',
    'Final score after ' + G.endsTotal + ' ends: You ' + G.score.you + ' — ' + G.score.ai +
    ' AI Skip on ' + DIFFICULTY[G.difficulty].label + ' difficulty.',
    statsHTML,
    [
      { label: 'Play again', fn: () => startMatch(G.difficulty, G.endsTotal) },
      { label: 'Change settings', alt: true, fn: showMenu },
    ]);
  refreshUI();
}

function endsTableHTML() {
  let head = '<tr><th>End</th>';
  for (let i = 1; i <= G.endsTotal; i++) head += '<th>' + i + '</th>';
  head += '<th>Total</th></tr>';
  const rowFor = (team, label) => {
    let r = '<tr><td>' + label + '</td>';
    for (let i = 0; i < G.endsTotal; i++) {
      const e = G.endScores[i];
      r += '<td>' + (e ? e[team] : '·') + '</td>';
    }
    return r + '<td><strong>' + G.score[team] + '</strong></td></tr>';
  };
  return '<table>' + head + rowFor('you', 'You') + rowFor('ai', 'AI Skip') + '</table>';
}

/* ---------- rendering ---------- */
const canvas = $('sheet');
const ctx = canvas.getContext('2d');
const CW = canvas.width, CH = canvas.height;
const SCALE = 78;                       // px per metre
const viewH = CH / SCALE;               // metres visible vertically
const toPxX = (x) => CW / 2 + x * SCALE;
const toPxY = (y) => CH / 2 - (y - G.cameraY) * SCALE;

/* Pre-render the whole sheet once: pebbled ice, lines, house, boards. */
const iceCanvas = document.createElement('canvas');
iceCanvas.width = CW;
iceCanvas.height = Math.ceil(SHEET_TOP * SCALE);
(function paintIce() {
  const c = iceCanvas.getContext('2d');
  const W = iceCanvas.width, H = iceCanvas.height;
  const px = (x) => W / 2 + x * SCALE;
  const py = (y) => H - y * SCALE; // y=0 at bottom of the prerender
  // boards / surround
  const bg = c.createLinearGradient(0, 0, W, 0);
  bg.addColorStop(0, '#123a63'); bg.addColorStop(0.5, '#1a4d82'); bg.addColorStop(1, '#123a63');
  c.fillStyle = bg; c.fillRect(0, 0, W, H);
  // advertising boards text down the sides
  c.save();
  c.fillStyle = 'rgba(255,255,255,0.75)';
  c.font = '800 17px system-ui, sans-serif';
  c.textAlign = 'center';
  const words = ['HOG LINE HEROES', 'SWEEP!', 'BUTTON OR BUST', 'MAKE.FUN', 'GUARD THE HOUSE'];
  for (let i = 0; i < 14; i++) {
    const y = 140 + i * 210;
    c.save(); c.translate(34, y); c.rotate(-Math.PI / 2); c.fillText(words[i % words.length], 0, 0); c.restore();
    c.save(); c.translate(W - 34, y); c.rotate(Math.PI / 2); c.fillText(words[(i + 2) % words.length], 0, 0); c.restore();
  }
  c.restore();
  // ice slab
  const ix0 = px(-HALF_W - 0.28), ix1 = px(HALF_W + 0.28);
  const iceGrad = c.createLinearGradient(ix0, 0, ix1, 0);
  iceGrad.addColorStop(0, '#cfe2f2'); iceGrad.addColorStop(0.5, '#eef6fc'); iceGrad.addColorStop(1, '#cfe2f2');
  c.fillStyle = iceGrad;
  c.fillRect(ix0, 0, ix1 - ix0, H);
  // pebble speckle (deterministic)
  let s = 1234567;
  const rnd = () => { s = (Math.imul(s, 1103515245) + 12345) & 0x7fffffff; return s / 0x7fffffff; };
  for (let i = 0; i < 9000; i++) {
    const x = ix0 + rnd() * (ix1 - ix0), y = rnd() * H;
    c.fillStyle = rnd() > 0.5 ? 'rgba(255,255,255,0.5)' : 'rgba(140,175,205,0.35)';
    c.fillRect(x, y, 1.6, 1.6);
  }
  // skate scratches
  c.strokeStyle = 'rgba(255,255,255,0.35)';
  c.lineWidth = 1;
  for (let i = 0; i < 130; i++) {
    const x = ix0 + rnd() * (ix1 - ix0), y = rnd() * H, len = 20 + rnd() * 90;
    c.beginPath(); c.moveTo(x, y); c.lineTo(x + (rnd() - 0.5) * 14, y + len); c.stroke();
  }
  const line = (x0, y0, x1, y1, colour, w) => {
    c.strokeStyle = colour; c.lineWidth = w;
    c.beginPath(); c.moveTo(px(x0), py(y0)); c.lineTo(px(x1), py(y1)); c.stroke();
  };
  // sidelines and centre line
  line(-HALF_W, 0, -HALF_W, SHEET_TOP, '#1663b8', 3);
  line(HALF_W, 0, HALF_W, SHEET_TOP, '#1663b8', 3);
  line(0, 0, 0, SHEET_TOP, 'rgba(22,99,184,0.45)', 2);
  // near hog line + hack
  line(-HALF_W, 6.4, HALF_W, 6.4, '#d8232a', 7);
  c.fillStyle = '#33506f';
  c.fillRect(px(-0.16), py(0.75), 0.13 * SCALE, 0.3 * SCALE);
  c.fillRect(px(0.03), py(0.75), 0.13 * SCALE, 0.3 * SCALE);
  // far hog line, tee line, back line
  line(-HALF_W, HOG_Y, HALF_W, HOG_Y, '#d8232a', 7);
  line(-HALF_W, TEE_Y, HALF_W, TEE_Y, 'rgba(22,99,184,0.55)', 2);
  line(-HALF_W, BACK_Y, HALF_W, BACK_Y, '#1663b8', 3);
  // house rings: 12ft blue, 8ft white, 4ft red, button white
  const ring = (r, colour) => {
    c.fillStyle = colour;
    c.beginPath(); c.arc(px(0), py(TEE_Y), r * SCALE, 0, Math.PI * 2); c.fill();
  };
  ring(HOUSE_R, '#1663b8');
  ring(1.22, '#f4f9fd');
  ring(0.61, '#d8232a');
  ring(0.15, '#f4f9fd');
  c.strokeStyle = 'rgba(16,35,59,0.35)'; c.lineWidth = 1.5;
  c.beginPath(); c.arc(px(0), py(TEE_Y), HOUSE_R * SCALE, 0, Math.PI * 2); c.stroke();
  // free-guard zone tint
  c.fillStyle = 'rgba(242,183,5,0.10)';
  c.fillRect(px(-HALF_W), py(TEE_Y - HOUSE_R), HALF_W * 2 * SCALE, (TEE_Y - HOUSE_R - HOG_Y) * SCALE);
  // labels
  c.fillStyle = 'rgba(16,35,59,0.55)';
  c.font = '700 13px system-ui, sans-serif';
  c.textAlign = 'left';
  c.fillText('HOG LINE', px(-HALF_W) + 6, py(HOG_Y) - 8);
  c.fillText('BACK LINE', px(-HALF_W) + 6, py(BACK_Y) - 8);
  c.fillText('FREE-GUARD ZONE', px(-HALF_W) + 6, py(TEE_Y - HOUSE_R) + 18);
})();

function drawStone(c, s, pxX, pxY, rPx, ghost) {
  c.save();
  if (ghost) c.globalAlpha = 0.55;
  // shadow
  c.fillStyle = 'rgba(16,35,59,0.30)';
  c.beginPath(); c.ellipse(pxX + rPx * 0.18, pxY + rPx * 0.42, rPx * 1.02, rPx * 0.62, 0, 0, Math.PI * 2); c.fill();
  // granite body
  const g = c.createRadialGradient(pxX - rPx * 0.35, pxY - rPx * 0.4, rPx * 0.15, pxX, pxY, rPx);
  g.addColorStop(0, '#fdfdfd'); g.addColorStop(0.55, '#c7d0d9'); g.addColorStop(0.85, '#8d9aa6'); g.addColorStop(1, '#67747f');
  c.fillStyle = g;
  c.beginPath(); c.arc(pxX, pxY, rPx, 0, Math.PI * 2); c.fill();
  // running band
  c.strokeStyle = 'rgba(70,85,100,0.8)'; c.lineWidth = Math.max(1.5, rPx * 0.14);
  c.beginPath(); c.arc(pxX, pxY, rPx * 0.93, 0, Math.PI * 2); c.stroke();
  // speckles, fixed per stone
  let seed = s.id * 2654435761 >>> 0;
  c.fillStyle = 'rgba(90,105,120,0.55)';
  for (let i = 0; i < 14; i++) {
    seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff;
    const a = (seed % 628) / 100;
    seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff;
    const rr = rPx * (0.25 + (seed % 60) / 100);
    c.fillRect(pxX + Math.cos(a + s.angle) * rr, pxY + Math.sin(a + s.angle) * rr, 1.7, 1.7);
  }
  // coloured handle: band + knob, rotated by stone angle
  const colour = s.team === 'you' ? '#d8232a' : '#f2b705';
  c.fillStyle = colour;
  c.beginPath(); c.arc(pxX, pxY, rPx * 0.58, 0, Math.PI * 2); c.fill();
  c.fillStyle = 'rgba(0,0,0,0.18)';
  c.beginPath(); c.arc(pxX, pxY, rPx * 0.58, Math.PI * 0.15, Math.PI * 0.85); c.fill();
  c.save();
  c.translate(pxX, pxY); c.rotate(s.angle);
  c.fillStyle = colour;
  c.strokeStyle = 'rgba(0,0,0,0.35)'; c.lineWidth = 1;
  const hw = rPx * 1.05, hh = rPx * 0.34;
  c.beginPath();
  if (c.roundRect) c.roundRect(-hw / 2, -hh / 2, hw, hh, hh / 2); else c.rect(-hw / 2, -hh / 2, hw, hh);
  c.fill(); c.stroke();
  c.fillStyle = 'rgba(255,255,255,0.5)';
  c.fillRect(-hw / 2 + 2, -hh / 2 + 1.5, hw - 4, 2.5);
  c.restore();
  // bolt
  c.fillStyle = '#5a6874';
  c.beginPath(); c.arc(pxX, pxY, rPx * 0.13, 0, Math.PI * 2); c.fill();
  c.restore();
}

/* simple curler figure (skip at the house / sweepers beside a stone) */
function drawCurler(c, x, y, colour, pose, t) {
  const pxX = toPxX(x), pxY = toPxY(y);
  const bob = Math.sin(t * 9 + x * 7) * (pose === 'sweep' ? 2.2 : 0.6);
  c.save();
  c.translate(pxX, pxY + bob);
  c.fillStyle = 'rgba(16,35,59,0.25)';
  c.beginPath(); c.ellipse(2, 20, 13, 5, 0, 0, Math.PI * 2); c.fill();
  // legs
  c.strokeStyle = '#22364e'; c.lineWidth = 5; c.lineCap = 'round';
  c.beginPath(); c.moveTo(0, 4); c.lineTo(-6, 19); c.moveTo(0, 4); c.lineTo(7, 19); c.stroke();
  // body
  c.strokeStyle = colour; c.lineWidth = 9;
  c.beginPath(); c.moveTo(0, 5); c.lineTo(pose === 'sweep' ? 4 : 0, -13); c.stroke();
  // head + cap
  c.fillStyle = '#f0c297';
  c.beginPath(); c.arc(pose === 'sweep' ? 5 : 0, -20, 6.5, 0, Math.PI * 2); c.fill();
  c.fillStyle = colour;
  c.beginPath(); c.arc(pose === 'sweep' ? 5 : 0, -22, 6.5, Math.PI, Math.PI * 2); c.fill();
  c.fillRect((pose === 'sweep' ? 5 : 0) - 1, -23, 11, 3);
  if (pose === 'sweep') {
    const swing = Math.sin(t * 16 + x * 5) * 9;
    c.strokeStyle = '#8a5a2b'; c.lineWidth = 3.5;
    c.beginPath(); c.moveTo(6, -8); c.lineTo(14 + swing * 0.4, 16); c.stroke();
    c.strokeStyle = '#f2b705'; c.lineWidth = 6;
    c.beginPath(); c.moveTo(6 + swing, 19); c.lineTo(22 + swing, 19); c.stroke();
    c.strokeStyle = colour; c.lineWidth = 4.5;
    c.beginPath(); c.moveTo(3, -10); c.lineTo(11 + swing * 0.3, 2); c.stroke();
  } else {
    // skip pointing the broom at the target
    c.strokeStyle = '#8a5a2b'; c.lineWidth = 3.5;
    c.beginPath(); c.moveTo(4, -6); c.lineTo(-14, 14); c.stroke();
    c.strokeStyle = colour; c.lineWidth = 4.5;
    c.beginPath(); c.moveTo(0, -10); c.lineTo(-9, 2); c.stroke();
  }
  c.restore();
}

function drawPredicted() {
  if (G.phase !== 'aim' && G.phase !== 'charging') return;
  const power = G.phase === 'charging' ? G.charge : speedToPower(drawSpeed(TEE_Y - HACK_Y));
  const sim = simulateShot(G.stones, 'you', G.aimAngle, power, G.spinDir * G.spinAmt);
  ctx.save();
  ctx.strokeStyle = G.phase === 'charging' ? 'rgba(216,35,42,0.85)' : 'rgba(22,99,184,0.55)';
  ctx.lineWidth = 3;
  ctx.setLineDash([2, 9]);
  ctx.lineCap = 'round';
  ctx.beginPath();
  sim.path.forEach((p, i) => {
    const X = toPxX(p.x), Y = toPxY(p.y);
    if (i === 0) ctx.moveTo(X, Y); else ctx.lineTo(X, Y);
  });
  ctx.stroke();
  ctx.setLineDash([]);
  if (sim.shot.inPlay) {
    const X = toPxX(sim.shot.x), Y = toPxY(sim.shot.y);
    ctx.strokeStyle = G.phase === 'charging' ? '#d8232a' : '#1663b8';
    ctx.lineWidth = 2.5;
    ctx.beginPath(); ctx.arc(X, Y, STONE_R * SCALE + 5 + Math.sin(G.time * 5) * 1.5, 0, Math.PI * 2); ctx.stroke();
    ctx.fillStyle = 'rgba(16,35,59,0.8)';
    ctx.font = '700 12px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(G.phase === 'charging' ? 'release here' : 'draw weight', X, Y - STONE_R * SCALE - 12);
  }
  ctx.restore();
}

function render() {
  // ice slice
  const srcY = iceCanvas.height - (G.cameraY + viewH / 2) * SCALE;
  ctx.fillStyle = '#123a63';
  ctx.fillRect(0, 0, CW, CH);
  ctx.drawImage(iceCanvas, 0, srcY, CW, CH, 0, 0, CW, CH);

  drawPredicted();

  // replay ghost trail
  if (G.phase === 'replay' && G.lastShot) {
    const traj = G.lastShot.trajectory;
    ctx.save();
    ctx.strokeStyle = 'rgba(28,138,77,0.8)';
    ctx.lineWidth = 3; ctx.setLineDash([7, 6]);
    ctx.beginPath();
    traj.forEach((p, i) => { const X = toPxX(p.x), Y = toPxY(p.y); if (i === 0) ctx.moveTo(X, Y); else ctx.lineTo(X, Y); });
    ctx.stroke();
    ctx.restore();
    for (const s of G.lastShot.snapshot) {
      if (s.inPlay) drawStone(ctx, s, toPxX(s.x), toPxY(s.y), STONE_R * SCALE, false);
    }
    const idx = clamp(Math.floor(G.replayT * 12), 0, traj.length - 1);
    const p = traj[idx];
    if (p) {
      const ghost = { id: 999, team: G.lastShot.team, angle: G.replayT * 2 };
      drawStone(ctx, ghost, toPxX(p.x), toPxY(p.y), STONE_R * SCALE, true);
    }
    return;
  }

  // counting-stone highlight
  const sc = scorePosition(G.stones);
  if (sc.counting.length && G.phase !== 'sliding') {
    ctx.save();
    ctx.strokeStyle = 'rgba(28,138,77,0.9)';
    ctx.lineWidth = 3;
    for (const s of sc.counting) {
      ctx.beginPath();
      ctx.arc(toPxX(s.x), toPxY(s.y), STONE_R * SCALE + 6 + Math.sin(G.time * 4) * 1.6, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.restore();
  }

  // skip figure beside the house
  const skipTeam = G.turn === 'you' ? 'you' : 'ai';
  drawCurler(ctx, -HALF_W - 0.55, TEE_Y + 0.4, skipTeam === 'you' ? '#d8232a' : '#e09c00', 'skip', G.time);

  // stones, far ones first
  const sorted = G.stones.filter((s) => s.inPlay).slice().sort((a, b) => b.y - a.y);
  for (const s of sorted) drawStone(ctx, s, toPxX(s.x), toPxY(s.y), STONE_R * SCALE, false);

  // sweepers beside the moving stone
  const a = G.activeStone;
  if (a && a.inPlay && stoneSpeed(a) > 0.4 && G.phase === 'sliding') {
    const colour = a.team === 'you' ? '#d8232a' : '#e09c00';
    const sweepingNow = G.sweeping || (a.team === 'ai' && G.aiSweeping);
    if (sweepingNow) {
      drawCurler(ctx, a.x - 0.42, a.y + 0.35, colour, 'sweep', G.time);
      drawCurler(ctx, a.x + 0.42, a.y + 0.35, colour, 'sweep', G.time + 0.4);
      // ice spray
      ctx.save();
      ctx.fillStyle = 'rgba(255,255,255,0.85)';
      for (let i = 0; i < 10; i++) {
        const fx = toPxX(a.x) + (rng() - 0.5) * 46;
        const fy = toPxY(a.y + 0.35) + (rng() - 0.5) * 16;
        ctx.fillRect(fx, fy, 2.4, 2.4);
      }
      ctx.restore();
    } else {
      drawCurler(ctx, a.x - 0.5, a.y - 0.2, colour, 'skip', G.time);
      drawCurler(ctx, a.x + 0.5, a.y - 0.2, colour, 'skip', G.time);
    }
  }

  // particles (collision ice chips)
  ctx.save();
  for (const p of G.particles) {
    ctx.globalAlpha = clamp(p.life, 0, 1);
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(toPxX(p.x), toPxY(p.y), 3, 3);
  }
  ctx.restore();

  // aim arrow at the hack when the camera is low
  if ((G.phase === 'aim' || G.phase === 'charging') && G.cameraY < 12) {
    const rad = (G.aimAngle * Math.PI) / 180;
    ctx.save();
    ctx.strokeStyle = '#d8232a'; ctx.lineWidth = 4; ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(toPxX(0), toPxY(HACK_Y));
    ctx.lineTo(toPxX(Math.sin(rad) * 2.2), toPxY(HACK_Y + Math.cos(rad) * 2.2));
    ctx.stroke();
    ctx.restore();
  }
}

function renderMinimap() {
  const mm = $('minimap');
  const c = mm.getContext('2d');
  const W = mm.width, H = mm.height;
  const sx = W / 6.4, sy = H / SHEET_TOP;
  const X = (x) => W / 2 + x * sx;
  const Y = (y) => H - y * sy;
  c.fillStyle = '#e8f2fa'; c.fillRect(0, 0, W, H);
  c.strokeStyle = '#1663b8'; c.lineWidth = 1.5;
  c.strokeRect(X(-HALF_W), Y(SHEET_TOP), HALF_W * 2 * sx, SHEET_TOP * sy);
  c.fillStyle = '#1663b8';
  c.beginPath(); c.arc(X(0), Y(TEE_Y), HOUSE_R * sx, 0, Math.PI * 2); c.fill();
  c.fillStyle = '#f4f9fd';
  c.beginPath(); c.arc(X(0), Y(TEE_Y), 1.22 * sx, 0, Math.PI * 2); c.fill();
  c.fillStyle = '#d8232a';
  c.beginPath(); c.arc(X(0), Y(TEE_Y), 0.61 * sx, 0, Math.PI * 2); c.fill();
  c.strokeStyle = '#d8232a'; c.lineWidth = 2.5;
  c.beginPath(); c.moveTo(X(-HALF_W), Y(HOG_Y)); c.lineTo(X(HALF_W), Y(HOG_Y)); c.stroke();
  // camera viewport
  c.strokeStyle = 'rgba(16,35,59,0.65)'; c.lineWidth = 1.5;
  c.strokeRect(2, Y(G.cameraY + viewH / 2), W - 4, viewH * sy);
  for (const s of G.stones) {
    if (!s.inPlay) continue;
    c.fillStyle = s.team === 'you' ? '#d8232a' : '#f2b705';
    c.strokeStyle = 'rgba(16,35,59,0.6)'; c.lineWidth = 1;
    c.beginPath(); c.arc(X(s.x), Y(s.y), 4.2, 0, Math.PI * 2); c.fill(); c.stroke();
  }
}

/* ---------- UI ---------- */
function refreshUI() {
  $('scoreYou').textContent = G.score.you;
  $('scoreAi').textContent = G.score.ai;
  $('endLabel').textContent = 'End ' + Math.min(G.end, G.endsTotal) + ' of ' + G.endsTotal;
  $('turnLabel').textContent =
    G.phase === 'matchOver' ? 'Match over'
    : G.phase === 'endSummary' ? 'End complete'
    : G.phase === 'menu' ? 'Ready'
    : G.turn === 'you' ? 'Your stone ' + Math.min(G.thrown.you + (G.phase === 'sliding' && G.shotMeta && G.shotMeta.team === 'you' ? 0 : 1), STONES_PER_END) + ' of ' + STONES_PER_END
    : 'AI stone ' + Math.min(G.thrown.ai + 1, STONES_PER_END) + ' of ' + STONES_PER_END;
  $('hammerYou').classList.toggle('on', G.hammer === 'you');
  $('hammerAi').classList.toggle('on', G.hammer === 'ai');
  const pips = (team, cls) => {
    let h = '';
    for (let i = 0; i < STONES_PER_END; i++) {
      h += '<i class="' + cls + (i < G.thrown[team] ? ' spent' : '') + '"></i>';
    }
    return h;
  };
  $('stonesYou').innerHTML = pips('you', 'r');
  $('stonesAi').innerHTML = pips('ai', 'y');
  // ends table
  let head = '<tr><th></th>';
  for (let i = 1; i <= G.endsTotal; i++) head += '<th>' + i + '</th>';
  head += '<th class="tot">Tot</th></tr>';
  const rowFor = (team, label) => {
    let r = '<tr><td>' + label + '</td>';
    for (let i = 0; i < G.endsTotal; i++) {
      const e = G.endScores[i];
      r += '<td>' + (e ? e[team] : (i === G.end - 1 && G.phase !== 'menu' ? '•' : '·')) + '</td>';
    }
    return r + '<td class="tot">' + G.score[team] + '</td></tr>';
  };
  $('endsTable').innerHTML = '<thead>' + head + '</thead><tbody>' +
    rowFor('you', 'You') + rowFor('ai', 'AI') + '</tbody>';
  // history, newest first
  $('historyList').innerHTML = G.history.slice().reverse().map((h) =>
    '<li><span class="' + (h.team === 'you' ? 'whoR' : 'whoY') + '">' +
    (h.team === 'you' ? 'You' : 'AI') + '</span> E' + h.end + ' #' + h.n + ' ' + h.text + '</li>').join('');
  // controls state
  const aiming = G.phase === 'aim' || G.phase === 'charging';
  $('btnThrow').disabled = !aiming;
  $('btnThrow').classList.toggle('hidden', G.phase === 'sliding');
  $('btnSweep').classList.toggle('hidden', G.phase !== 'sliding');
  $('sweepHeatWrap').classList.toggle('hidden', G.phase !== 'sliding');
  $('btnReplay').disabled = !G.lastShot || G.phase === 'sliding' || G.phase === 'replay';
  $('spinIn').classList.toggle('sel', G.spinDir < 0);
  $('spinOut').classList.toggle('sel', G.spinDir > 0);
  $('spinHint').textContent = G.spinAmt < 0.08 ? 'almost no curl'
    : (G.spinDir < 0 ? 'curls left' : 'curls right') + ' · rotation ' + Math.round(G.spinAmt * 100) + '%';
}

function showOverlay(title, body, extraHTML, buttons) {
  $('overlayTitle').textContent = title;
  $('overlayBody').textContent = body;
  $('overlayExtra').innerHTML = extraHTML || '';
  const wrap = $('overlayButtons');
  wrap.innerHTML = '';
  (buttons || []).forEach((b) => {
    const btn = document.createElement('button');
    btn.className = 'bigBtn' + (b.alt ? ' alt' : '') + (b.sel ? ' sel' : '');
    btn.textContent = b.label;
    btn.addEventListener('click', () => { AudioFX.ensure(); AudioFX.click(); b.fn(); });
    wrap.appendChild(btn);
  });
  $('overlay').classList.remove('hidden');
}
function hideOverlay() { $('overlay').classList.add('hidden'); }

let menuDiff = 'pro', menuEnds = 4;
function showMenu() {
  G.phase = 'menu';
  const extra =
    '<div class="optLabel">AI difficulty</div><div class="optRow">' +
    Object.keys(DIFFICULTY).map((k) =>
      '<button class="bigBtn alt' + (menuDiff === k ? ' sel' : '') + '" data-diff="' + k + '">' + DIFFICULTY[k].label + '</button>').join('') +
    '</div><div class="optLabel">Ends</div><div class="optRow">' +
    [4, 6, 8].map((n) =>
      '<button class="bigBtn alt' + (menuEnds === n ? ' sel' : '') + '" data-ends="' + n + '">' + n + ' ends</button>').join('') +
    '</div>';
  showOverlay('Hog Line Heroes',
    'Six stones each per end against an AI skip that reads the house and ' +
    'simulates draws, guards, freezes and takeouts before calling its shot. ' +
    'Aim, pick your handle turn, charge the weight, then sweep your stone home.',
    extra,
    [
      { label: 'Start match', fn: () => startMatch(menuDiff, menuEnds) },
      { label: 'How to play', alt: true, fn: showHelp },
    ]);
  $('overlayExtra').querySelectorAll('[data-diff]').forEach((b) =>
    b.addEventListener('click', () => { menuDiff = b.getAttribute('data-diff'); showMenu(); }));
  $('overlayExtra').querySelectorAll('[data-ends]').forEach((b) =>
    b.addEventListener('click', () => { menuEnds = parseInt(b.getAttribute('data-ends'), 10); showMenu(); }));
  refreshUI();
}

function showHelp() {
  showOverlay('How to play',
    'Aim: drag on the ice or use the arrow keys. The dotted line previews a ' +
    'draw-weight stone; while you charge it shows exactly where your weight ' +
    'will finish. Handle turn (Q/E) chooses which way the stone curls, and ' +
    'the rotation slider (W/S) how much. Hold SPACE or the red button to ' +
    'fill the weight meter, release to deliver: Guard weight stops in front ' +
    'of the house, Draw reaches the button, Hit removes a stone, Peel clears ' +
    'a guard and rolls out. While your stone slides, hold SPACE to sweep: ' +
    'sweeping carries it farther and straightens the curl, but the brush ' +
    'heats up. Closest stone to the button scores; the hammer (last stone) ' +
    'passes to the team that did not score, and a blank end keeps it. Stones ' +
    'that stop short of the hog line are removed, and guards in the yellow ' +
    'free-guard zone cannot be taken out with the first four stones.',
    '',
    [{ label: G.phase === 'menu' ? 'Back' : 'Resume', fn: () => { if (G.phase === 'menu') showMenu(); else hideOverlay(); } }]);
}

function togglePause(force) {
  if (G.phase === 'menu' || G.phase === 'matchOver') return;
  G.paused = force !== undefined ? force : !G.paused;
  if (G.paused) {
    showOverlay('Paused', 'Score: You ' + G.score.you + ' — ' + G.score.ai + ' AI Skip, end ' + G.end + '.', '',
      [
        { label: 'Resume', fn: () => togglePause(false) },
        { label: 'Restart match', alt: true, fn: () => { G.paused = false; startMatch(G.difficulty, G.endsTotal); } },
        { label: 'Main menu', alt: true, fn: () => { G.paused = false; showMenu(); } },
      ]);
  } else {
    hideOverlay();
    if (G.pendingTurn) { G.pendingTurn = false; beginTurn(); }
  }
}

/* ---------- input ---------- */
function startCharge() {
  AudioFX.ensure();
  if (G.phase !== 'aim' || G.paused) return;
  G.phase = 'charging';
  G.charge = 0;
  refreshUI();
}
function releaseCharge() {
  if (G.phase !== 'charging') return;
  const power = Math.max(G.charge, 0.04);
  G.charge = 0;
  deliver('you', G.aimAngle, power, G.spinDir * G.spinAmt);
}
function setSweeping(on) {
  if (G.phase === 'sliding' && G.activeStone && G.activeStone.team === 'you') {
    G.sweeping = on && !G.sweepExhausted;
    $('btnSweep').classList.toggle('sweeping', G.sweeping);
  }
}

function bindHold(el, down, up) {
  el.addEventListener('pointerdown', (e) => { e.preventDefault(); el.setPointerCapture && e.pointerId !== undefined && el.setPointerCapture(e.pointerId); down(); });
  el.addEventListener('pointerup', (e) => { e.preventDefault(); up(); });
  el.addEventListener('pointercancel', () => up());
  el.addEventListener('contextmenu', (e) => e.preventDefault());
}
bindHold($('btnThrow'), startCharge, releaseCharge);
bindHold($('btnSweep'), () => { AudioFX.ensure(); setSweeping(true); }, () => setSweeping(false));

$('spinIn').addEventListener('click', () => { G.spinDir = -1; AudioFX.ensure(); AudioFX.click(); refreshUI(); });
$('spinOut').addEventListener('click', () => { G.spinDir = 1; AudioFX.ensure(); AudioFX.click(); refreshUI(); });
$('spinAmt').addEventListener('input', (e) => { G.spinAmt = e.target.value / 100; refreshUI(); });
const nudgeAim = (d) => { G.aimAngle = clamp(G.aimAngle + d, -5, 5); };
let aimHold = null;
const bindAim = (el, d) => {
  el.addEventListener('pointerdown', (e) => { e.preventDefault(); nudgeAim(d); aimHold = setInterval(() => nudgeAim(d), 90); });
  ['pointerup', 'pointerleave', 'pointercancel'].forEach((ev) =>
    el.addEventListener(ev, () => { clearInterval(aimHold); aimHold = null; }));
};
bindAim($('aimLeft'), -0.08);
bindAim($('aimRight'), 0.08);
$('aimCentre').addEventListener('click', () => { G.aimAngle = 0; });

/* drag on the ice to aim */
let dragAim = null;
canvas.addEventListener('pointerdown', (e) => {
  AudioFX.ensure();
  if (G.phase !== 'aim' && G.phase !== 'charging') return;
  dragAim = { x: e.clientX, angle: G.aimAngle };
  canvas.setPointerCapture(e.pointerId);
});
canvas.addEventListener('pointermove', (e) => {
  if (!dragAim) return;
  const rect = canvas.getBoundingClientRect();
  const dxMetres = ((e.clientX - dragAim.x) / rect.width) * (CW / SCALE);
  G.aimAngle = clamp(dragAim.angle + dxMetres * 0.55, -5, 5);
});
['pointerup', 'pointercancel'].forEach((ev) => canvas.addEventListener(ev, () => { dragAim = null; }));

$('btnReplay').addEventListener('click', startReplay);
$('btnRestart').addEventListener('click', () => { AudioFX.ensure(); startMatch(G.difficulty, G.endsTotal); });
$('btnPause').addEventListener('click', () => togglePause());
$('btnHelp').addEventListener('click', () => { AudioFX.ensure(); showHelp(); });
$('btnSound').addEventListener('click', () => {
  AudioFX.ensure();
  $('btnSound').innerHTML = AudioFX.toggleMute() ? '&#128263;' : '&#128266;';
});
$('btnSpeed').addEventListener('click', cycleSpeed);
function cycleSpeed() {
  G.speedMul = G.speedMul >= 3 ? 1 : G.speedMul + 0.5;
  $('btnSpeed').innerHTML = G.speedMul.toFixed(1) + '&times;';
}

function startReplay() {
  if (!G.lastShot || G.phase === 'sliding' || G.phase === 'replay') return;
  G.replayReturnPhase = G.phase;
  G.phase = 'replay';
  G.replayT = 0;
  const traj = G.lastShot.trajectory;
  G.cameraY = traj.length ? clamp(traj[0].y + 3, 4.8, 33.4) : 33;
  setMessage('Replaying the last ' + G.lastShot.plan.toLowerCase() + ' by ' + teamName(G.lastShot.team) + '…');
  refreshUI();
}

window.addEventListener('keydown', (e) => {
  if (e.repeat && e.code !== 'ArrowLeft' && e.code !== 'ArrowRight') { if (e.code === 'Space') e.preventDefault(); return; }
  switch (e.code) {
    case 'Space':
      e.preventDefault(); AudioFX.ensure();
      if (G.phase === 'aim') startCharge();
      else setSweeping(true);
      break;
    case 'ArrowLeft': nudgeAim(-0.07); break;
    case 'ArrowRight': nudgeAim(0.07); break;
    case 'KeyQ': G.spinDir = -1; refreshUI(); break;
    case 'KeyE': G.spinDir = 1; refreshUI(); break;
    case 'KeyW': G.spinAmt = clamp(G.spinAmt + 0.07, 0, 1); $('spinAmt').value = G.spinAmt * 100; refreshUI(); break;
    case 'KeyS': G.spinAmt = clamp(G.spinAmt - 0.07, 0, 1); $('spinAmt').value = G.spinAmt * 100; refreshUI(); break;
    case 'KeyC': G.aimAngle = 0; break;
    case 'KeyP': case 'Escape': togglePause(); break;
    case 'KeyM': $('btnSound').click(); break;
    case 'KeyF': cycleSpeed(); break;
    case 'KeyR': startReplay(); break;
    case 'KeyH': showHelp(); break;
  }
});
window.addEventListener('keyup', (e) => {
  if (e.code === 'Space') {
    e.preventDefault();
    if (G.phase === 'charging') releaseCharge();
    setSweeping(false);
  }
});
document.addEventListener('pointerdown', () => AudioFX.ensure(), { once: true });

/* ---------- main loop ---------- */
let lastTs = 0, sweepSoundT = 0;
function frame(ts) {
  requestAnimationFrame(frame);
  const rawDt = Math.min(0.05, lastTs ? (ts - lastTs) / 1000 : 0.016);
  lastTs = ts;
  if (G.paused) { render(); renderMinimap(); return; }
  const dt = rawDt * G.speedMul;
  G.time += dt;

  if (G.bannerUntil && G.time > G.bannerUntil) { $('banner').classList.add('hidden'); G.bannerUntil = 0; }

  if (G.phase === 'charging' && !G.staged) {
    G.charge = clamp(G.charge + rawDt / 2.4, 0, 1);
  }
  // weight meter
  const w = G.phase === 'charging' ? G.charge : 0;
  $('weightFill').style.width = (w * 100) + '%';
  $('weightNeedle').style.left = 'calc(' + (w * 100) + '% - 1px)';
  if (G.phase === 'charging') {
    $('weightHint').textContent = classifyPower(Math.max(w, 0.01)) + ' weight — release to deliver';
  } else if (G.phase === 'aim') {
    $('weightHint').textContent = 'hold SPACE or the button, release to deliver';
  }

  if (G.phase === 'aiThink') {
    G.aiTimer -= dt;
    if (G.aiTimer <= 0) {
      G.aiPlan = aiChooseShot();
      setMessage('AI skip calls a ' + G.aiPlan.plan.toLowerCase() + '.');
      deliver('ai', G.aiPlan.angle, G.aiPlan.power, G.aiPlan.spin, G.aiPlan.plan);
    }
  }

  if (G.phase === 'sliding') {
    const a = G.activeStone;
    // AI sweeps when its stone looks light
    G.aiSweeping = false;
    if (a && a.team === 'ai' && a.inPlay) {
      const v = stoneSpeed(a);
      const stopY = a.y + (v * v) / (2 * FRICTION);
      const wantCarry = G.shotMeta && (G.shotMeta.plan === 'Draw' || G.shotMeta.plan === 'Guard' || G.shotMeta.plan === 'Freeze');
      G.aiSweeping = wantCarry && v > 0.5 && v < 3.4 && stopY < TEE_Y - 0.4 && rng() > 0.15;
    }
    const sweepingNow = (G.sweeping && a && a.team === 'you') || G.aiSweeping;
    if (sweepingNow && a && a.team === 'you') {
      G.sweepHeat = clamp(G.sweepHeat + rawDt * 0.34, 0, 1);
      if (G.sweepHeat >= 1) { G.sweepExhausted = true; G.sweeping = false; setMessage('Brush is cooked — sweeping paused until it cools.'); }
      if (G.shotMeta) G.shotMeta.swept = true;
      sweepSoundT -= rawDt;
      if (sweepSoundT <= 0) { AudioFX.sweepTick(); sweepSoundT = 0.17; }
    } else {
      G.sweepHeat = clamp(G.sweepHeat - rawDt * 0.3, 0, 1);
      if (G.sweepExhausted && G.sweepHeat < 0.4) G.sweepExhausted = false;
    }
    $('sweepHeatFill').style.width = (G.sweepHeat * 100) + '%';

    const steps = Math.max(1, Math.round(dt / (1 / 240)));
    const sdt = dt / steps;
    for (let i = 0; i < steps; i++) {
      stepPhysics(G.stones, sdt, {
        sweeping: sweepingNow,
        onClack: (strength, x, y) => {
          AudioFX.clack(strength);
          if (G.shotMeta) G.shotMeta.clacks++;
          for (let k = 0; k < 8; k++) {
            G.particles.push({ x, y, vx: (rng() - 0.5) * 1.6, vy: (rng() - 0.5) * 1.6, life: 0.7 });
          }
        },
      });
    }
    if (a && G.shotMeta) {
      const traj = G.shotMeta.trajectory;
      if (dist2(a.x, a.y, traj[traj.length - 1].x, traj[traj.length - 1].y) > 0.03) {
        traj.push({ x: a.x, y: a.y, t: G.time - G.shotMeta.startTime });
      }
      AudioFX.setSlide(a.inPlay ? stoneSpeed(a) : 0);
      if (a.inPlay) G.cameraTargetY = clamp(a.y + 2.2, 4.8, 33.4);
    }
    if (G.shotMeta && allStopped(G.stones)) {
      G.cameraTargetY = 33.2;
      resolveShot();
    }
  }

  if (G.phase === 'replay' && G.lastShot) {
    G.replayT += dt * 1.4;
    const traj = G.lastShot.trajectory;
    const idx = clamp(Math.floor(G.replayT * 12), 0, traj.length - 1);
    if (traj[idx]) G.cameraTargetY = clamp(traj[idx].y + 2.2, 4.8, 33.4);
    if (G.replayT * 12 >= traj.length + 14) {
      G.phase = G.replayReturnPhase === 'replay' ? 'aim' : (G.replayReturnPhase || 'aim');
      G.cameraTargetY = 33;
      setMessage('Replay done.');
      if (G.phase === 'aiThink') G.aiTimer = Math.max(G.aiTimer, 0.4);
      refreshUI();
    }
  }

  // particles
  G.particles = G.particles.filter((p) => (p.life -= rawDt) > 0);
  for (const p of G.particles) { p.x += p.vx * rawDt; p.y += p.vy * rawDt; }

  // camera easing
  G.cameraY = lerp(G.cameraY, clamp(G.cameraTargetY, 4.8, 33.6), 1 - Math.pow(0.0018, rawDt));

  render();
  renderMinimap();
}

/* ---------- staged scenes for screenshots ---------- */
function stageScene(name) {
  G.staged = true;
  G.score = { you: 3, ai: 2 };
  G.endScores = [{ you: 2, ai: 0 }, { you: 0, ai: 2 }, { you: 1, ai: 0 }];
  G.end = 4; G.endsTotal = 4; G.hammer = 'ai';
  const put = (team, x, y) => { const s = newStone(team, x, y); G.stones.push(s); return s; };
  if (name === 'cover' || name === 'house') {
    put('you', 0.18, TEE_Y - 0.22); put('ai', -0.55, TEE_Y + 0.42);
    put('you', 0.85, TEE_Y + 0.55); put('ai', -1.15, TEE_Y - 0.85);
    put('you', 0.05, 31.6); put('ai', 1.3, TEE_Y - 1.25);
    G.thrown = { you: 3, ai: 3 };
    G.cameraY = G.cameraTargetY = 33.2;
    if (name === 'cover') {
      G.score = { you: 0, ai: 0 }; G.endScores = []; G.end = 1; G.thrown = { you: 0, ai: 0 }; G.hammer = 'you';
      showMenu();
    } else { hideOverlay(); G.phase = 'endSummary'; G.turn = 'you'; banner('You score 2 — hammer to the AI', 60000); }
  } else if (name === 'aim') {
    put('ai', -0.3, TEE_Y - 0.15); put('you', 0.75, TEE_Y + 0.5);
    put('ai', 0.1, 31.8); put('you', -1.2, TEE_Y - 0.7);
    G.thrown = { you: 2, ai: 2 };
    G.turn = 'you'; G.phase = 'charging'; G.charge = 0.45;
    G.aimAngle = 1.05; G.spinDir = -1; G.spinAmt = 0.55;
    G.cameraY = G.cameraTargetY = 33;
    hideOverlay();
    setMessage('Charging a draw around the guard — release to deliver.');
  } else if (name === 'sweep') {
    put('ai', 0.25, TEE_Y - 0.3); put('you', -0.7, TEE_Y + 0.45);
    put('ai', -0.15, 31.5);
    G.thrown = { you: 3, ai: 3 };
    G.turn = 'you';
    const s = put('you', 0.32, 30.4);
    s.vx = -0.12; s.vy = 2.1; s.spin = -0.55; s.delivered = true;
    G.activeStone = s;
    G.shotMeta = { team: 'you', power: 0.45, plan: 'Draw', trajectory: [{ x: 0, y: HACK_Y }], clacks: 0, startTime: 0 };
    G.phase = 'sliding'; G.sweeping = true; G.sweepHeat = 0.45;
    G.cameraY = G.cameraTargetY = 32.2;
    hideOverlay();
    setMessage('Sweeping the draw home — hold SPACE to carry it farther.');
  }
  G.history = [
    { end: 4, team: 'you', n: 1, plan: 'Guard', text: 'Guard — guard in front of the house' },
    { end: 4, team: 'ai', n: 1, plan: 'Draw', text: 'Draw — in the house, 0.34 m from the button' },
    { end: 4, team: 'you', n: 2, plan: 'Draw', text: 'Draw — in the house, 0.91 m from the button' },
  ];
  refreshUI();
}

/* ---------- test / automation hooks ---------- */
window.HOGLINE = {
  G, simulateShot, scorePosition, aiChooseShot, startMatch, deliver,
  snapshot() {
    return {
      phase: G.phase, end: G.end, turn: G.turn, hammer: G.hammer,
      score: { ...G.score }, thrown: { ...G.thrown },
      stonesInPlay: G.stones.filter((s) => s.inPlay).length,
      history: G.history.length, endScores: G.endScores.map((e) => ({ ...e })),
    };
  },
  throwForPlayer(angle, power, spin) {
    if (G.phase !== 'aim') return false;
    deliver('you', angle, power, spin);
    return true;
  },
  setSpeed(m) { G.speedMul = m; },
};

/* ---------- init ---------- */
const shot = params.get('shot');
if (shot) stageScene(shot);
else {
  // a few stones in the house behind the menu
  G.stones = [];
  const put = (team, x, y) => G.stones.push(newStone(team, x, y));
  put('you', 0.2, TEE_Y - 0.25); put('ai', -0.6, TEE_Y + 0.4); put('you', 0.05, 31.7);
  G.cameraY = G.cameraTargetY = 33.2;
  showMenu();
}
refreshUI();
requestAnimationFrame(frame);
