// Deterministic 60Hz 2D Aerial Dogfight Engine for STRATOS DUEL / AETHER VANGUARD
// Pure ES Module, zero external dependencies.

import {
  ARENA_W,
  ARENA_H,
  FIXED_DT,
  ROUNDS_TO_WIN,
  ROUND_DURATION,
  JET_CONFIG,
  WEAPONS,
  STREAK_CONFIG,
  POWERUP_TYPES,
} from '../shared/constants.js';
import {
  SPAWN_POINTS,
  PYLON_DEFS,
  BARRIER_DEFS,
  POWERUP_PADS,
} from '../shared/arenaPlan.js';
import { createEmptyInput } from '../shared/protocol.js';

const ARENA_CX = ARENA_W * 0.5;
const ARENA_CY = ARENA_H * 0.5;
const ARENA_MARGIN = JET_CONFIG.radius + 14;
const MAX_SCARS = 40;
const BARRIER_RESPAWN_TIME = 12.0;
const POWERUP_INTERVAL = 14.0;
const MAX_ACTIVE_POWERUPS = 3;
const POWERUP_KEYS = Object.keys(POWERUP_TYPES);

function clamp(v, min, max) {
  return v < min ? min : v > max ? max : v;
}

function lerp(a, b, t) {
  return a + (b - a) * t;
}

function wrapAngle(a) {
  while (a > Math.PI) a -= Math.PI * 2;
  while (a < -Math.PI) a += Math.PI * 2;
  return a;
}

function round2(n) {
  return Math.round(n * 100) / 100;
}

function distSq(x1, y1, x2, y2) {
  const dx = x2 - x1;
  const dy = y2 - y1;
  return dx * dx + dy * dy;
}

// Segment (ax,ay)-(bx,by) to circle (cx,cy,r) closest parameter t in [0,1] or null
function segmentCircleHit(ax, ay, bx, by, cx, cy, r) {
  const dx = bx - ax;
  const dy = by - ay;
  const lenSq = dx * dx + dy * dy;
  if (lenSq < 1e-6) {
    return distSq(ax, ay, cx, cy) <= r * r ? { t: 0, x: ax, y: ay } : null;
  }
  const t = clamp(((cx - ax) * dx + (cy - ay) * dy) / lenSq, 0, 1);
  const px = ax + dx * t;
  const py = ay + dy * t;
  if (distSq(px, py, cx, cy) <= r * r) {
    return { t, x: px, y: py };
  }
  return null;
}

// Circle vs Oriented Bounding Box (supports any barrier.angle)
function circleVsOBB(cx, cy, radius, box) {
  const cos = Math.cos(-box.angle);
  const sin = Math.sin(-box.angle);
  const dx = cx - box.x;
  const dy = cy - box.y;
  const lx = dx * cos - dy * sin;
  const ly = dx * sin + dy * cos;

  const hw = box.w * 0.5;
  const hh = box.h * 0.5;
  const clx = clamp(lx, -hw, hw);
  const cly = clamp(ly, -hh, hh);

  const dlx = lx - clx;
  const dly = ly - cly;
  const d2 = dlx * dlx + dly * dly;
  if (d2 >= radius * radius) return null;

  let nLocalX = 0;
  let nLocalY = 0;
  let penetration = 0;

  if (d2 > 1e-6) {
    const d = Math.sqrt(d2);
    nLocalX = dlx / d;
    nLocalY = dly / d;
    penetration = radius - d;
  } else {
    // Center is inside OBB: push out along shallowest axis
    const penX = hw - Math.abs(lx);
    const penY = hh - Math.abs(ly);
    if (penX < penY) {
      nLocalX = lx >= 0 ? 1 : -1;
      penetration = penX + radius;
    } else {
      nLocalY = ly >= 0 ? 1 : -1;
      penetration = penY + radius;
    }
  }

  // Rotate normal back to world space
  const wCos = Math.cos(box.angle);
  const wSin = Math.sin(box.angle);
  const nx = nLocalX * wCos - nLocalY * wSin;
  const ny = nLocalX * wSin + nLocalY * wCos;
  const contactX = box.x + (clx * wCos - cly * wSin);
  const contactY = box.y + (clx * wSin + cly * wCos);

  return { nx, ny, penetration, contactX, contactY };
}

// Segment vs OBB intersection for piercing Rail-Laser
function segmentVsOBB(ax, ay, bx, by, box) {
  const cos = Math.cos(-box.angle);
  const sin = Math.sin(-box.angle);
  const dax = ax - box.x;
  const day = ay - box.y;
  const dbx = bx - box.x;
  const dby = by - box.y;

  const lax = dax * cos - day * sin;
  const lay = dax * sin + day * cos;
  const lbx = dbx * cos - dby * sin;
  const lby = dbx * sin + dby * cos;

  const dx = lbx - lax;
  const dy = lby - lay;
  const hw = box.w * 0.5;
  const hh = box.h * 0.5;

  let tmin = 0;
  let tmax = 1;

  if (Math.abs(dx) < 1e-8) {
    if (lax < -hw || lax > hw) return null;
  } else {
    let t1 = (-hw - lax) / dx;
    let t2 = (hw - lax) / dx;
    if (t1 > t2) [t1, t2] = [t2, t1];
    tmin = Math.max(tmin, t1);
    tmax = Math.min(tmax, t2);
    if (tmin > tmax) return null;
  }

  if (Math.abs(dy) < 1e-8) {
    if (lay < -hh || lay > hh) return null;
  } else {
    let t1 = (-hh - lay) / dy;
    let t2 = (hh - lay) / dy;
    if (t1 > t2) [t1, t2] = [t2, t1];
    tmin = Math.max(tmin, t1);
    tmax = Math.min(tmax, t2);
    if (tmin > tmax) return null;
  }

  const hitX = ax + (bx - ax) * tmin;
  const hitY = ay + (by - ay) * tmin;
  return { t: tmin, x: hitX, y: hitY };
}

// Clip ray origin+dir*range to arena bounds
function clipRayToArena(ox, oy, dx, dy, maxRange) {
  let tMax = maxRange;
  const pad = 6;
  if (dx > 1e-6) tMax = Math.min(tMax, (ARENA_W - pad - ox) / dx);
  else if (dx < -1e-6) tMax = Math.min(tMax, (pad - ox) / dx);
  if (dy > 1e-6) tMax = Math.min(tMax, (ARENA_H - pad - oy) / dy);
  else if (dy < -1e-6) tMax = Math.min(tMax, (pad - oy) / dy);
  tMax = Math.max(0, tMax);
  return {
    endX: ox + dx * tMax,
    endY: oy + dy * tMax,
    length: tMax,
  };
}

function createEmptyStats() {
  return {
    hits: 0,
    shotsFired: 0,
    maxStreak: 0,
    parries: 0,
    empChains: 0,
    damageDealt: 0,
    powerupsCollected: 0,
    railHits: 0,
    sonicHits: 0,
  };
}

function createJet(id) {
  const sp = SPAWN_POINTS[id] || SPAWN_POINTS[0];
  return {
    id,
    x: sp.x,
    y: sp.y,
    vx: 0,
    vy: 0,
    angle: sp.angle,
    angVel: 0,
    bank: 0,
    thrusting: false,
    braking: false,
    hp: JET_CONFIG.maxHp,
    maxHp: JET_CONFIG.maxHp,
    shield: JET_CONFIG.maxShield,
    maxShield: JET_CONFIG.maxShield,
    shieldRegenTimer: 0,
    alive: true,

    cooldowns: {
      laser: 0,
      emp: 0,
      shield: 0,
      sonic: 0,
      dash: 0,
    },

    dashTimer: 0,
    dashDirX: Math.cos(sp.angle),
    dashDirY: Math.sin(sp.angle),
    invulnTimer: 0,
    shieldActiveTimer: 0,
    parryTimer: 0,
    empScrambleTimer: 0,
    hitFlashTimer: 0,
    empFlashTimer: 0,

    railCharge: 0,
    railCharging: false,
    fireHeldTime: 0,
    prevFire: false,
    prevEmp: false,
    prevShield: false,
    prevSonic: false,
    prevDash: false,

    streak: 0,
    streakTimer: 0,
    overdriveTier: 0,
    apexTimer: 0,
    highestStreakTierThisStreak: 0,
    lastScoredVolleyId: -1,
    lastParryRewardTime: -1,

    buffs: {
      OVERDRIVE: 0,
      AEGIS_CORE: 0,
      TEMPEST_EMP: 0,
      SONIC_NOVA: 0,
    },
    activeBuff: null,
  };
}

function createPylons() {
  return PYLON_DEFS.map((p) => ({
    id: p.id,
    x: p.x,
    y: p.y,
    radius: p.radius,
    isCore: !!p.isCore,
    charge: 0,
    glowTimer: 0,
    pulseTimer: 0,
    lastOwner: null,
  }));
}

function createBarriers() {
  return BARRIER_DEFS.map((b) => ({
    id: b.id,
    x: b.x,
    y: b.y,
    w: b.w,
    h: b.h,
    angle: b.angle || 0,
    hp: b.maxHp,
    maxHp: b.maxHp,
    active: true,
    respawnTimer: 0,
    hitFlash: 0,
  }));
}

export class GameSimulation {
  constructor({ mode = 'ai', seed = 1337 } = {}) {
    this.mode = mode;
    this._rngState = (seed >>> 0) || 1337;
    this.state = null;
    this.resetMatch();
  }

  // Deterministic PRNG (Mulberry32-style LCG/xorshift) for reproducible simulations
  _rand() {
    let t = (this._rngState += 0x6d2b79f5);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }

  _nextId() {
    return this.state.nextId++;
  }

  _emit(evt) {
    this.state.events.push(evt);
  }

  _addScar(x, y, radius, kind, angle = 0) {
    const scars = this.state.scars;
    scars.push({
      id: this._nextId(),
      x: round2(x),
      y: round2(y),
      radius: round2(radius),
      angle: round2(angle),
      kind,
      alpha: 0.72,
    });
    if (scars.length > MAX_SCARS) {
      scars.shift();
    }
  }

  resetMatch() {
    this.state = {
      mode: this.mode,
      tick: 0,
      time: 0,
      phase: 'COUNTDOWN',
      phaseTimer: 3.0,
      lastCountdownInt: 3,
      round: 1,
      roundTimer: ROUND_DURATION,
      scores: [0, 0],
      roundWinner: null,
      matchWinner: null,
      hitStopTimer: 0,
      slowMoFactor: 1.0,
      suddenDeath: false,
      suddenDeathRadius: Math.hypot(ARENA_CX, ARENA_CY),
      stormIntensity: 0,
      stormLightningTimer: 4.0,
      powerupSpawnTimer: POWERUP_INTERVAL,
      nextId: 1,

      jets: [createJet(0), createJet(1)],
      projectiles: [],
      railBeams: [],
      empWaves: [],
      lightningArcs: [],
      sonicWaves: [],
      pylons: createPylons(),
      barriers: createBarriers(),
      powerups: [],
      scars: [],
      events: [],
      stats: [createEmptyStats(), createEmptyStats()],
    };
    this.startRound(1);
    return this.state;
  }

  startRound(roundNum = 1) {
    const s = this.state;
    s.round = roundNum;
    s.phase = 'COUNTDOWN';
    s.phaseTimer = 3.0;
    s.lastCountdownInt = 4;
    s.roundTimer = ROUND_DURATION;
    s.roundWinner = null;
    s.hitStopTimer = 0;
    s.slowMoFactor = 1.0;
    s.suddenDeath = false;
    s.suddenDeathRadius = Math.hypot(ARENA_CX, ARENA_CY);
    s.powerupSpawnTimer = POWERUP_INTERVAL;
    s.stormLightningTimer = 3.8;

    s.jets = [createJet(0), createJet(1)];
    s.projectiles = [];
    s.railBeams = [];
    s.empWaves = [];
    s.lightningArcs = [];
    s.sonicWaves = [];
    s.pylons = createPylons();
    s.barriers = createBarriers();
    s.powerups = [];
    s.events = [];

    this._emit({
      type: 'round_start',
      round: roundNum,
      scores: [...s.scores],
    });
  }

  step(dt = FIXED_DT, inputs = []) {
    const s = this.state;
    const realDt = clamp(Number.isFinite(dt) ? dt : FIXED_DT, 0, 0.05);

    s.tick += 1;
    s.time += realDt;
    s.events = [];

    const in0 = inputs && inputs[0] ? inputs[0] : createEmptyInput();
    const in1 = inputs && inputs[1] ? inputs[1] : createEmptyInput();
    const inputList = [in0, in1];

    // Hit-stop dramatic freeze frames (still decay brief visuals? Freeze physics cleanly!)
    if (s.hitStopTimer > 0) {
      s.hitStopTimer = Math.max(0, s.hitStopTimer - realDt);
      this._updateStormWeather(realDt * 0.25);
      return s;
    }

    // Phase flow
    if (s.phase === 'COUNTDOWN') {
      s.phaseTimer = Math.max(0, s.phaseTimer - realDt);
      const countInt = Math.ceil(s.phaseTimer);
      if (countInt > 0 && countInt < s.lastCountdownInt) {
        s.lastCountdownInt = countInt;
        this._emit({ type: 'countdown_tick', value: countInt, round: s.round });
      }
      // Subtle idle hover banking settle during countdown
      for (let i = 0; i < 2; i++) {
        const j = s.jets[i];
        j.bank = lerp(j.bank, 0, Math.min(1, realDt * 8));
        j.prevFire = !!inputList[i].fire;
        j.prevEmp = !!inputList[i].emp;
        j.prevShield = !!inputList[i].shield;
        j.prevSonic = !!inputList[i].sonic;
        j.prevDash = !!inputList[i].dash;
      }
      this._updateStormWeather(realDt);
      if (s.phaseTimer <= 0) {
        s.phase = 'FIGHT';
        this._emit({ type: 'fight_start', round: s.round });
      }
      return s;
    }

    if (s.phase === 'MATCH_END') {
      const slowDt = realDt * 0.35;
      this._updateVisualTimers(slowDt);
      this._updateStormWeather(realDt);
      return s;
    }

    // Determine effective simulation dt (slow-mo during ROUND_END KO cam)
    let simDt = realDt;
    if (s.phase === 'ROUND_END') {
      simDt = realDt * s.slowMoFactor;
      s.phaseTimer = Math.max(0, s.phaseTimer - realDt);
    }

    // Update round timer & Sudden Death storm during FIGHT
    if (s.phase === 'FIGHT') {
      s.roundTimer = Math.max(0, s.roundTimer - simDt);
      if (s.roundTimer <= 0) {
        if (!s.suddenDeath) {
          s.suddenDeath = true;
          this._emit({ type: 'sudden_death', round: s.round });
        }
        s.suddenDeathRadius = Math.max(135, s.suddenDeathRadius - 56 * simDt);
      }

      // Periodic powerup pod drops
      s.powerupSpawnTimer -= simDt;
      if (s.powerupSpawnTimer <= 0) {
        s.powerupSpawnTimer = POWERUP_INTERVAL;
        this._spawnPowerupPod('interval');
      }
    }

    // Update jets (physics, abilities, buffs, streaks, shields)
    for (let i = 0; i < 2; i++) {
      const jet = s.jets[i];
      const inp = s.phase === 'FIGHT' ? inputList[i] : createEmptyInput();
      this._updateJet(jet, inp, simDt);
    }

    // Jet vs Jet elastic bump so they don't overlap weirdly
    this._resolveJetVsJet();

    // Update weapons & world entities
    this._updateProjectiles(simDt);
    this._updateEmpWaves(simDt);
    this._updateSonicWaves(simDt);
    this._updateBarriers(simDt);
    this._updatePylons(simDt);
    this._updatePowerups(simDt);
    this._updateVisualTimers(simDt);

    // Apply Sudden Death outer storm damage during FIGHT
    if (s.phase === 'FIGHT' && s.suddenDeath) {
      this._applySuddenDeathDamage(simDt);
    }

    // Check KO / Round completion
    if (s.phase === 'FIGHT') {
      this._checkRoundOutcome();
    } else if (s.phase === 'ROUND_END' && s.phaseTimer <= 0) {
      if (s.scores[0] >= ROUNDS_TO_WIN || s.scores[1] >= ROUNDS_TO_WIN) {
        s.matchWinner = s.scores[0] >= ROUNDS_TO_WIN ? 0 : 1;
        s.phase = 'MATCH_END';
        s.slowMoFactor = 1.0;
        this._emit({
          type: 'match_end',
          winnerId: s.matchWinner,
          scores: [...s.scores],
          stats: s.stats.map((st) => ({ ...st })),
        });
      } else {
        this.startRound(s.round + 1);
        return s;
      }
    }

    // Update dynamic weather & ambient lightning
    this._updateStormWeather(simDt);

    return s;
  }

  _updateJet(jet, input, dt) {
    if (!jet.alive) {
      // Drift wreck gently during KO slow-mo
      const drag = Math.pow(0.95, dt * 60);
      jet.vx *= drag;
      jet.vy *= drag;
      jet.x = clamp(jet.x + jet.vx * dt, ARENA_MARGIN, ARENA_W - ARENA_MARGIN);
      jet.y = clamp(jet.y + jet.vy * dt, ARENA_MARGIN, ARENA_H - ARENA_MARGIN);
      jet.hitFlashTimer = Math.max(0, jet.hitFlashTimer - dt);
      return;
    }

    // Decrement cooldowns & status timers
    for (const k of Object.keys(jet.cooldowns)) {
      if (jet.cooldowns[k] > 0) {
        jet.cooldowns[k] = Math.max(0, jet.cooldowns[k] - dt);
      }
    }
    if (jet.dashTimer > 0) jet.dashTimer = Math.max(0, jet.dashTimer - dt);
    if (jet.invulnTimer > 0) jet.invulnTimer = Math.max(0, jet.invulnTimer - dt);
    if (jet.shieldActiveTimer > 0) jet.shieldActiveTimer = Math.max(0, jet.shieldActiveTimer - dt);
    if (jet.parryTimer > 0) jet.parryTimer = Math.max(0, jet.parryTimer - dt);
    if (jet.empScrambleTimer > 0) jet.empScrambleTimer = Math.max(0, jet.empScrambleTimer - dt);
    if (jet.hitFlashTimer > 0) jet.hitFlashTimer = Math.max(0, jet.hitFlashTimer - dt);
    if (jet.empFlashTimer > 0) jet.empFlashTimer = Math.max(0, jet.empFlashTimer - dt);

    // Update powerup buffs
    let topBuff = null;
    for (const key of Object.keys(jet.buffs)) {
      if (jet.buffs[key] > 0) {
        jet.buffs[key] = Math.max(0, jet.buffs[key] - dt);
        if (jet.buffs[key] > 0) {
          const def = POWERUP_TYPES[key];
          if (!topBuff || jet.buffs[key] > topBuff.remaining) {
            topBuff = {
              id: def.id,
              label: def.label,
              short: def.short,
              color: def.color,
              remaining: jet.buffs[key],
              duration: def.duration,
            };
          }
        }
      }
    }
    jet.activeBuff = topBuff;

    // Streak & APEX Overdrive decay
    if (jet.apexTimer > 0) {
      jet.apexTimer = Math.max(0, jet.apexTimer - dt);
      jet.overdriveTier = 3;
    }
    if (jet.streak > 0) {
      jet.streakTimer = Math.max(0, jet.streakTimer - dt);
      if (jet.streakTimer <= 0) {
        jet.streak = 0;
        jet.highestStreakTierThisStreak = 0;
        if (jet.apexTimer <= 0) {
          jet.overdriveTier = 0;
        }
      }
    } else if (jet.apexTimer <= 0) {
      jet.overdriveTier = 0;
    }

    // Shield energy regeneration
    if (jet.shieldRegenTimer > 0) {
      jet.shieldRegenTimer = Math.max(0, jet.shieldRegenTimer - dt);
    }
    const autoRegen = jet.apexTimer > 0 || jet.buffs.AEGIS_CORE > 0;
    if (autoRegen && jet.shield < jet.maxShield) {
      jet.shield = Math.min(jet.maxShield, jet.shield + 18 * dt);
    } else if (jet.shieldRegenTimer <= 0 && jet.shield < jet.maxShield) {
      jet.shield = Math.min(jet.maxShield, jet.shield + JET_CONFIG.shieldRegenRate * dt);
    }

    // Steering (supports both keyboard left/right AND optional aimAngle smooth steering)
    const scrambled = jet.empScrambleTimer > 0;
    const turnMult = scrambled ? 0.64 : (jet.overdriveTier >= 2 || jet.buffs.OVERDRIVE > 0 ? 1.12 : 1.0);
    const maxTurnRate = JET_CONFIG.turnSpeed * turnMult;
    let turnInput = 0;

    if (input.left || input.right) {
      turnInput = (input.right ? 1 : 0) - (input.left ? 1 : 0);
      jet.angVel = turnInput * maxTurnRate;
      jet.angle = wrapAngle(jet.angle + jet.angVel * dt);
    } else if (typeof input.aimAngle === 'number' && Number.isFinite(input.aimAngle)) {
      const diff = wrapAngle(input.aimAngle - jet.angle);
      const maxStep = maxTurnRate * dt;
      const step = clamp(diff, -maxStep, maxStep);
      jet.angle = wrapAngle(jet.angle + step);
      jet.angVel = dt > 1e-6 ? step / dt : 0;
      turnInput = clamp(diff / 0.35, -1, 1);
    } else {
      jet.angVel = 0;
    }

    // Subtle EMP steering wobble when scrambled
    if (scrambled) {
      const wobble = Math.sin(this.state.time * 24 + jet.id * 3.1) * 0.75;
      jet.angle = wrapAngle(jet.angle + wobble * dt);
    }

    // Smooth visual banking (-1..1)
    jet.bank = lerp(jet.bank, turnInput, Math.min(1, dt * 11));

    // Afterburner Dash trigger
    const dashPressed = !!input.dash && !jet.prevDash;
    if (dashPressed && jet.cooldowns.dash <= 0) {
      this._triggerDash(jet);
    }

    // Thrust, Airbrake & High-G Drift
    const fx = Math.cos(jet.angle);
    const fy = Math.sin(jet.angle);

    let speedMult = 1.0;
    if (jet.overdriveTier >= 2 || jet.buffs.OVERDRIVE > 0) speedMult *= 1.2;
    if (jet.apexTimer > 0) speedMult *= 1.08;
    if (scrambled) speedMult *= JET_CONFIG.empSlowFactor;

    jet.thrusting = !!input.thrust || jet.dashTimer > 0;
    jet.braking = !!input.brake && jet.dashTimer <= 0;

    if (jet.dashTimer > 0) {
      const dashSpd = JET_CONFIG.dashSpeed * (scrambled ? 0.78 : 1.0);
      jet.vx = lerp(jet.vx, jet.dashDirX * dashSpd, Math.min(1, dt * 18));
      jet.vy = lerp(jet.vy, jet.dashDirY * dashSpd, Math.min(1, dt * 18));
    } else {
      if (input.thrust) {
        jet.vx += fx * JET_CONFIG.accel * speedMult * dt;
        jet.vy += fy * JET_CONFIG.accel * speedMult * dt;

        // Subtle aerodynamic carving: bleed a fraction of lateral drift into forward vector
        const spd = Math.hypot(jet.vx, jet.vy);
        if (spd > 30) {
          const blend = Math.min(1, dt * 1.45);
          jet.vx = lerp(jet.vx, fx * spd, blend);
          jet.vy = lerp(jet.vy, fy * spd, blend);
        }
      }

      if (input.brake) {
        const brakeDamp = Math.pow(0.87, dt * 60);
        jet.vx *= brakeDamp;
        jet.vy *= brakeDamp;
        // Gentle retro-thruster when slow
        const spd = Math.hypot(jet.vx, jet.vy);
        if (spd < 180) {
          jet.vx -= fx * JET_CONFIG.reverseAccel * 0.45 * speedMult * dt;
          jet.vy -= fy * JET_CONFIG.reverseAccel * 0.45 * speedMult * dt;
        }
      }

      // Smooth stratospheric drift drag
      const drag = Math.pow(JET_CONFIG.drag, dt * 60);
      jet.vx *= drag;
      jet.vy *= drag;

      // Soft speed cap (lets Sonic knockback & Dash exit decay smoothly rather than hard-snapping!)
      const maxSpd = JET_CONFIG.maxSpeed * speedMult;
      const curSpd = Math.hypot(jet.vx, jet.vy);
      if (curSpd > maxSpd) {
        const targetSpd = lerp(curSpd, maxSpd, Math.min(1, dt * 6.5));
        const scale = targetSpd / curSpd;
        jet.vx *= scale;
        jet.vy *= scale;
      }
    }

    // Integrate position
    jet.x += jet.vx * dt;
    jet.y += jet.vy * dt;

    // Arena boundary containment (soft elastic bounce)
    let bounced = false;
    let impactSpd = 0;
    if (jet.x < ARENA_MARGIN) {
      impactSpd = Math.max(impactSpd, Math.abs(jet.vx));
      jet.x = ARENA_MARGIN;
      jet.vx = Math.abs(jet.vx) * 0.55;
      bounced = true;
    } else if (jet.x > ARENA_W - ARENA_MARGIN) {
      impactSpd = Math.max(impactSpd, Math.abs(jet.vx));
      jet.x = ARENA_W - ARENA_MARGIN;
      jet.vx = -Math.abs(jet.vx) * 0.55;
      bounced = true;
    }
    if (jet.y < ARENA_MARGIN) {
      impactSpd = Math.max(impactSpd, Math.abs(jet.vy));
      jet.y = ARENA_MARGIN;
      jet.vy = Math.abs(jet.vy) * 0.55;
      bounced = true;
    } else if (jet.y > ARENA_H - ARENA_MARGIN) {
      impactSpd = Math.max(impactSpd, Math.abs(jet.vy));
      jet.y = ARENA_H - ARENA_MARGIN;
      jet.vy = -Math.abs(jet.vy) * 0.55;
      bounced = true;
    }
    if (bounced && impactSpd > 180) {
      this._emit({ type: 'wall_bounce', jetId: jet.id, x: jet.x, y: jet.y, speed: impactSpd });
    }

    // Circular Pylon collisions
    for (const pylon of this.state.pylons) {
      const dx = jet.x - pylon.x;
      const dy = jet.y - pylon.y;
      const minDist = JET_CONFIG.radius + pylon.radius;
      const d2 = dx * dx + dy * dy;
      if (d2 < minDist * minDist) {
        const d = Math.sqrt(d2) || 0.001;
        const nx = dx / d;
        const ny = dy / d;
        jet.x = pylon.x + nx * minDist;
        jet.y = pylon.y + ny * minDist;
        const vn = jet.vx * nx + jet.vy * ny;
        if (vn < 0) {
          jet.vx -= 1.55 * vn * nx;
          jet.vy -= 1.55 * vn * ny;
        }
        pylon.glowTimer = Math.max(pylon.glowTimer, 0.28);
      }
    }

    // Active Barrier OBB collisions
    for (const bar of this.state.barriers) {
      if (!bar.active) continue;
      const hit = circleVsOBB(jet.x, jet.y, JET_CONFIG.radius, bar);
      if (hit) {
        jet.x += hit.nx * hit.penetration;
        jet.y += hit.ny * hit.penetration;
        const vn = jet.vx * hit.nx + jet.vy * hit.ny;
        if (vn < 0) {
          jet.vx -= 1.5 * vn * hit.nx;
          jet.vy -= 1.5 * vn * hit.ny;
        }
        bar.hitFlash = Math.max(bar.hitFlash, 0.16);
      }
    }

    // Weapon 1: Twin Hyper-Lasers + Hold-to-Charge Piercing Rail-Laser
    this._handleFireInput(jet, !!input.fire, dt);

    // Weapon 2: Electromagnetic Blast (EMP)
    if (input.emp && !jet.prevEmp && jet.cooldowns.emp <= 0) {
      this._castEmp(jet);
    }

    // Weapon 3: Aegis Forcefield (with Perfect Parry window)
    if (input.shield && !jet.prevShield && jet.cooldowns.shield <= 0 && jet.shieldActiveTimer <= 0) {
      this._activateShield(jet);
    }

    // Weapon 4: Sonic Shockwave
    if (input.sonic && !jet.prevSonic && jet.cooldowns.sonic <= 0) {
      this._castSonic(jet);
    }

    // Track edge-triggered states
    jet.prevFire = !!input.fire;
    jet.prevEmp = !!input.emp;
    jet.prevShield = !!input.shield;
    jet.prevSonic = !!input.sonic;
    jet.prevDash = !!input.dash;
  }

  _resolveJetVsJet() {
    const j0 = this.state.jets[0];
    const j1 = this.state.jets[1];
    if (!j0.alive || !j1.alive) return;
    const dx = j1.x - j0.x;
    const dy = j1.y - j0.y;
    const minDist = JET_CONFIG.radius * 2;
    const d2 = dx * dx + dy * dy;
    if (d2 < minDist * minDist) {
      const d = Math.sqrt(d2) || 0.001;
      const nx = dx / d;
      const ny = dy / d;
      const overlap = (minDist - d) * 0.5;
      j0.x -= nx * overlap;
      j0.y -= ny * overlap;
      j1.x += nx * overlap;
      j1.y += ny * overlap;

      const rvx = j1.vx - j0.vx;
      const rvy = j1.vy - j0.vy;
      const vn = rvx * nx + rvy * ny;
      if (vn < 0) {
        const imp = -0.8 * vn;
        j0.vx -= imp * nx;
        j0.vy -= imp * ny;
        j1.vx += imp * nx;
        j1.vy += imp * ny;
      }
    }
  }

  _triggerDash(jet) {
    jet.cooldowns.dash = WEAPONS.dash.cooldown;
    jet.dashTimer = JET_CONFIG.dashDuration;
    jet.invulnTimer = Math.max(jet.invulnTimer, 0.20);
    jet.dashDirX = Math.cos(jet.angle);
    jet.dashDirY = Math.sin(jet.angle);
    const spd = JET_CONFIG.dashSpeed * (jet.empScrambleTimer > 0 ? 0.78 : 1.0);
    jet.vx = jet.dashDirX * spd;
    jet.vy = jet.dashDirY * spd;
    this._emit({
      type: 'dash',
      jetId: jet.id,
      x: jet.x,
      y: jet.y,
      angle: jet.angle,
    });
  }

  _handleFireInput(jet, fireDown, dt) {
    const justPressed = fireDown && !jet.prevFire;
    const justReleased = !fireDown && jet.prevFire;

    // Immediate crisp Twin Hyper-Laser volley on press
    if (justPressed && jet.cooldowns.laser <= 0) {
      this._fireLasers(jet);
      jet.fireHeldTime = 0;
      jet.railCharge = 0;
      jet.railCharging = false;
    }

    if (fireDown) {
      jet.fireHeldTime += dt;
      // After brief tap grace period, begin charging Piercing Rail-Laser
      const chargeGrace = 0.16;
      if (jet.fireHeldTime >= chargeGrace) {
        jet.railCharging = true;
        const chargeSpeed = jet.apexTimer > 0 ? 1.45 : (jet.overdriveTier >= 1 ? 1.15 : 1.0);
        jet.railCharge = Math.min(1, jet.railCharge + (dt * chargeSpeed) / WEAPONS.laser.railChargeTime);
        // Auto-fire at full charge!
        if (jet.railCharge >= 1.0 && jet.cooldowns.laser <= 0) {
          this._fireRailLaser(jet);
          jet.railCharge = 0;
          jet.railCharging = false;
          jet.fireHeldTime = 0;
        }
      }
    } else if (justReleased) {
      if (jet.railCharge >= 0.9 && jet.cooldowns.laser <= 0) {
        this._fireRailLaser(jet);
      } else if (jet.fireHeldTime >= 0.14 && jet.cooldowns.laser <= 0) {
        // Medium press that didn't complete rail still rewards with a crisp laser burst
        this._fireLasers(jet);
      }
      jet.fireHeldTime = 0;
      jet.railCharge = 0;
      jet.railCharging = false;
    } else {
      jet.fireHeldTime = 0;
      jet.railCharge = Math.max(0, jet.railCharge - dt * 3.5);
      jet.railCharging = false;
    }
  }

  _fireLasers(jet) {
    const isTriple = jet.overdriveTier >= 2 || jet.buffs.OVERDRIVE > 0 || jet.apexTimer > 0;
    const isRapid = jet.overdriveTier >= 1 || jet.buffs.OVERDRIVE > 0 || jet.apexTimer > 0;
    let cd = WEAPONS.laser.cooldown;
    if (isRapid) cd *= 0.82;
    if (isTriple) cd *= 0.92;
    jet.cooldowns.laser = cd;

    const fx = Math.cos(jet.angle);
    const fy = Math.sin(jet.angle);
    const px = -fy;
    const py = fx;
    const volleyId = this._nextId();
    const speed = WEAPONS.laser.speed * (jet.apexTimer > 0 ? 1.1 : 1.0);

    const spawnBolt = (offsetFwd, offsetSide, angleDelta, dmg) => {
      const a = jet.angle + angleDelta;
      const bx = jet.x + fx * offsetFwd + px * offsetSide;
      const by = jet.y + fy * offsetFwd + py * offsetSide;
      this.state.projectiles.push({
        id: this._nextId(),
        volleyId,
        ownerId: jet.id,
        x: bx,
        y: by,
        vx: Math.cos(a) * speed,
        vy: Math.sin(a) * speed,
        angle: a,
        radius: WEAPONS.laser.radius,
        damage: dmg,
        life: WEAPONS.laser.life,
        maxLife: WEAPONS.laser.life,
        reflected: false,
        prism: isTriple,
      });
    };

    if (isTriple) {
      const d = WEAPONS.laser.damage * 0.85;
      spawnBolt(24, 0, 0, d);
      spawnBolt(20, -13, -0.075, d);
      spawnBolt(20, 13, 0.075, d);
    } else {
      // Twin wingtip Hyper-Lasers
      const d = WEAPONS.laser.damage;
      spawnBolt(22, -13, 0, d);
      spawnBolt(22, 13, 0, d);
    }

    this.state.stats[jet.id].shotsFired += 1;
    this._emit({
      type: 'laser_fire',
      jetId: jet.id,
      x: jet.x + fx * 22,
      y: jet.y + fy * 22,
      angle: jet.angle,
      triple: isTriple,
    });
  }

  _fireRailLaser(jet) {
    const s = this.state;
    const isApex = jet.apexTimer > 0;
    jet.cooldowns.laser = WEAPONS.laser.railCooldown * (isApex ? 0.78 : 1.0);

    const fx = Math.cos(jet.angle);
    const fy = Math.sin(jet.angle);
    const ox = jet.x + fx * 26;
    const oy = jet.y + fy * 26;
    const range = isApex ? 1850 : WEAPONS.laser.railRange;
    const clipped = clipRayToArena(ox, oy, fx, fy, range);
    const endX = clipped.endX;
    const endY = clipped.endY;
    const railDmg = isApex ? Math.round(WEAPONS.laser.railDamage * 1.3) : WEAPONS.laser.railDamage;

    // Slight punchy recoil
    jet.vx -= fx * 115;
    jet.vy -= fy * 115;

    // Pierces barriers
    for (const bar of s.barriers) {
      if (!bar.active) continue;
      const bHit = segmentVsOBB(ox, oy, endX, endY, bar);
      if (bHit) {
        this._damageBarrier(bar, railDmg, jet.id, bHit.x, bHit.y);
      }
    }

    // Energizes pylons along the rail path
    for (const pylon of s.pylons) {
      const pHit = segmentCircleHit(ox, oy, endX, endY, pylon.x, pylon.y, pylon.radius + 8);
      if (pHit) {
        pylon.glowTimer = Math.max(pylon.glowTimer, 0.95);
        pylon.charge = Math.min(1, pylon.charge + 0.5);
        pylon.lastOwner = jet.id;
      }
    }

    // Check enemy jet hit (piercing beam width = 11px + jet radius)
    const enemy = s.jets[1 - jet.id];
    let hitEnemy = false;
    let beamEndX = endX;
    let beamEndY = endY;

    if (enemy && enemy.alive && enemy.invulnTimer <= 0) {
      const eHit = segmentCircleHit(ox, oy, endX, endY, enemy.x, enemy.y, JET_CONFIG.radius + 11);
      if (eHit) {
        hitEnemy = true;
        if (enemy.parryTimer > 0) {
          // PERFECT PARRY ON RAIL-LASER! Reflects a scorching beam right back!
          beamEndX = enemy.x;
          beamEndY = enemy.y;
          this._triggerParryReward(enemy, jet.id, enemy.x, enemy.y);

          const refAngle = Math.atan2(jet.y - enemy.y, jet.x - enemy.x);
          const rfx = Math.cos(refAngle);
          const rfy = Math.sin(refAngle);
          const rClip = clipRayToArena(enemy.x, enemy.y, rfx, rfy, WEAPONS.laser.railRange);
          const refDmg = Math.round(railDmg * WEAPONS.shield.reflectDamageMult);

          s.railBeams.push({
            id: this._nextId(),
            ownerId: enemy.id,
            x1: enemy.x,
            y1: enemy.y,
            x2: rClip.endX,
            y2: rClip.endY,
            life: 0.42,
            maxLife: 0.42,
            reflected: true,
            apex: true,
          });

          // Reflected rail hits original shooter if still in line & not invulnerable
          if (jet.alive && jet.invulnTimer <= 0) {
            const backHit = segmentCircleHit(enemy.x, enemy.y, rClip.endX, rClip.endY, jet.x, jet.y, JET_CONFIG.radius + 12);
            if (backHit) {
              this._applyDamage(jet, refDmg, {
                attackerId: enemy.id,
                source: 'rail_reflect',
                hitX: jet.x,
                hitY: jet.y,
              });
            }
          }
        } else if (enemy.shieldActiveTimer > 0) {
          // Regular Aegis Forcefield absorbs 80% of rail damage
          const reduced = railDmg * 0.2;
          this._applyDamage(enemy, reduced, {
            attackerId: jet.id,
            source: 'rail_blocked',
            hitX: eHit.x,
            hitY: eHit.y,
            noStreak: true,
          });
          this._emit({
            type: 'shield_block',
            jetId: enemy.id,
            x: eHit.x,
            y: eHit.y,
            absorbed: railDmg * 0.8,
          });
        } else {
          this._applyDamage(enemy, railDmg, {
            attackerId: jet.id,
            source: 'rail',
            hitX: eHit.x,
            hitY: eHit.y,
          });
          s.stats[jet.id].railHits += 1;
          this._incrementStreak(jet, 1);
          s.hitStopTimer = Math.max(s.hitStopTimer, 0.065);
          this._addScar(eHit.x, eHit.y, 26, 'rail', jet.angle);
        }
      }
    }

    s.railBeams.push({
      id: this._nextId(),
      ownerId: jet.id,
      x1: ox,
      y1: oy,
      x2: beamEndX,
      y2: beamEndY,
      life: 0.36,
      maxLife: 0.36,
      reflected: false,
      apex: isApex,
    });

    s.stats[jet.id].shotsFired += 1;
    this._emit({
      type: 'rail_fire',
      jetId: jet.id,
      x1: ox,
      y1: oy,
      x2: beamEndX,
      y2: beamEndY,
      angle: jet.angle,
      hit: hitEnemy,
      apex: isApex,
    });
  }

  _castEmp(jet) {
    jet.cooldowns.emp = WEAPONS.emp.cooldown;
    const tempest = jet.buffs.TEMPEST_EMP > 0 || jet.apexTimer > 0;
    const maxRadius = tempest ? 330 : WEAPONS.emp.radius;

    this.state.empWaves.push({
      id: this._nextId(),
      ownerId: jet.id,
      x: jet.x,
      y: jet.y,
      radius: 20,
      maxRadius,
      life: 0.42,
      maxLife: 0.42,
      tempest,
      hitJets: {},
      chainedPylons: {},
      chainHitJet: false,
    });

    this._addScar(jet.x, jet.y, maxRadius * 0.28, 'emp', 0);
    this._emit({
      type: 'emp_cast',
      ownerId: jet.id,
      x: jet.x,
      y: jet.y,
      maxRadius,
      tempest,
    });
  }

  _activateShield(jet) {
    const boosted = jet.buffs.AEGIS_CORE > 0 || jet.apexTimer > 0;
    const duration = boosted ? 1.65 : WEAPONS.shield.duration;
    const parryWindow = boosted ? 0.42 : WEAPONS.shield.parryWindow;
    jet.cooldowns.shield = WEAPONS.shield.cooldown;
    jet.shieldActiveTimer = duration;
    jet.parryTimer = parryWindow;

    this._emit({
      type: 'shield_activate',
      jetId: jet.id,
      x: jet.x,
      y: jet.y,
      duration,
      parryWindow,
      boosted,
    });
  }

  _castSonic(jet) {
    jet.cooldowns.sonic = WEAPONS.sonic.cooldown;
    const isNova = jet.buffs.SONIC_NOVA > 0 || jet.apexTimer > 0;
    const maxRadius = isNova ? WEAPONS.sonic.maxRadius * 1.18 : WEAPONS.sonic.maxRadius;

    this.state.sonicWaves.push({
      id: this._nextId(),
      ownerId: jet.id,
      x: jet.x,
      y: jet.y,
      angle: jet.angle,
      halfAngle: isNova ? Math.PI : WEAPONS.sonic.coneHalfAngle,
      radius: 24,
      maxRadius,
      life: WEAPONS.sonic.life,
      maxLife: WEAPONS.sonic.life,
      isNova,
      isResonant: false,
      hitJets: {},
      hitPylons: {},
      hitBarriers: {},
    });

    this._emit({
      type: 'sonic_cast',
      ownerId: jet.id,
      x: jet.x,
      y: jet.y,
      angle: jet.angle,
      isNova,
    });
  }

  _updateProjectiles(dt) {
    const s = this.state;
    const kept = [];

    for (const b of s.projectiles) {
      b.life -= dt;
      if (b.life <= 0) continue;

      const prevX = b.x;
      const prevY = b.y;
      b.x += b.vx * dt;
      b.y += b.vy * dt;

      // Out of arena bounds
      if (b.x < -10 || b.x > ARENA_W + 10 || b.y < -10 || b.y > ARENA_H + 10) {
        continue;
      }

      // Check Pylon collision
      let destroyed = false;
      for (const pylon of s.pylons) {
        if (segmentCircleHit(prevX, prevY, b.x, b.y, pylon.x, pylon.y, pylon.radius + b.radius)) {
          pylon.glowTimer = Math.max(pylon.glowTimer, 0.28);
          destroyed = true;
          this._emit({ type: 'bolt_impact', x: b.x, y: b.y, surface: 'pylon', ownerId: b.ownerId });
          break;
        }
      }
      if (destroyed) continue;

      // Check Active Barrier collision
      for (const bar of s.barriers) {
        if (!bar.active) continue;
        const hit = circleVsOBB(b.x, b.y, b.radius, bar);
        if (hit) {
          this._damageBarrier(bar, b.damage, b.ownerId, hit.contactX, hit.contactY);
          destroyed = true;
          break;
        }
      }
      if (destroyed) continue;

      // Check Enemy Jet collision
      const target = s.jets[1 - b.ownerId];
      if (target && target.alive && target.invulnTimer <= 0) {
        const hitRadius = JET_CONFIG.radius + b.radius + (target.shieldActiveTimer > 0 ? 10 : 0);
        const hit = segmentCircleHit(prevX, prevY, b.x, b.y, target.x, target.y, hitRadius);
        if (hit) {
          if (target.parryTimer > 0) {
            // PERFECT PARRY! Reflect bolt back toward shooter at 1.55x speed & 1.65x damage!
            const shooter = s.jets[b.ownerId];
            let refAngle = Math.atan2(-b.vy, -b.vx);
            if (shooter && shooter.alive) {
              refAngle = Math.atan2(shooter.y - target.y, shooter.x - target.x);
            }
            const newSpeed = Math.hypot(b.vx, b.vy) * WEAPONS.shield.reflectSpeedMult;
            const prevOwner = b.ownerId;
            b.ownerId = target.id;
            b.volleyId = this._nextId();
            b.vx = Math.cos(refAngle) * newSpeed;
            b.vy = Math.sin(refAngle) * newSpeed;
            b.angle = refAngle;
            b.damage *= WEAPONS.shield.reflectDamageMult;
            b.life = 1.25;
            b.maxLife = 1.25;
            b.reflected = true;
            b.x = target.x + Math.cos(refAngle) * (JET_CONFIG.radius + 16);
            b.y = target.y + Math.sin(refAngle) * (JET_CONFIG.radius + 16);

            this._triggerParryReward(target, prevOwner, hit.x, hit.y, b.id);
            kept.push(b);
            continue;
          } else if (target.shieldActiveTimer > 0) {
            // Regular Aegis Forcefield absorbs 80% of laser damage
            const leaked = b.damage * 0.2;
            const absorbed = b.damage * 0.8;
            this._applyDamage(target, leaked, {
              attackerId: b.ownerId,
              source: 'laser_blocked',
              hitX: hit.x,
              hitY: hit.y,
              noStreak: true,
            });
            this._emit({
              type: 'shield_block',
              jetId: target.id,
              x: hit.x,
              y: hit.y,
              absorbed,
            });
            continue;
          } else {
            // Direct Laser Hit!
            const attacker = s.jets[b.ownerId];
            this._applyDamage(target, b.damage, {
              attackerId: b.ownerId,
              source: b.reflected ? 'reflected_laser' : 'laser',
              hitX: hit.x,
              hitY: hit.y,
            });
            if (attacker && attacker.lastScoredVolleyId !== b.volleyId) {
              attacker.lastScoredVolleyId = b.volleyId;
              this._incrementStreak(attacker, 1);
            }
            if (b.reflected) {
              s.hitStopTimer = Math.max(s.hitStopTimer, 0.055);
            }
            continue;
          }
        }
      }

      kept.push(b);
    }

    s.projectiles = kept;
  }

  _triggerParryReward(parrier, attackerId, x, y, reflectedBoltId = null) {
    const s = this.state;
    // Grant streak/cooldown/hit-stop reward once per volley window (~0.14s)
    // so parrying a multi-bolt twin/triple volley doesn't triple-stack +6 streak!
    const freshReward = s.time - parrier.lastParryRewardTime > 0.14;
    if (freshReward) {
      parrier.lastParryRewardTime = s.time;
      parrier.cooldowns.shield = Math.max(0.4, parrier.cooldowns.shield * 0.45);
      this._incrementStreak(parrier, 2);
      s.stats[parrier.id].parries += 1;
      s.hitStopTimer = Math.max(s.hitStopTimer, 0.07);
    }

    this._emit({
      type: 'parry_reflect',
      jetId: parrier.id,
      attackerId,
      x,
      y,
      reflectedBoltId,
    });
  }

  _updateEmpWaves(dt) {
    const s = this.state;
    const kept = [];

    for (const w of s.empWaves) {
      w.life -= dt;
      if (w.life <= 0) continue;

      const progress = 1 - w.life / w.maxLife;
      // Fast punchy ease-out expansion
      const eased = 1 - Math.pow(1 - progress, 2.2);
      w.radius = 20 + (w.maxRadius - 20) * eased;

      // Direct EMP hit on enemy jet
      const enemy = s.jets[1 - w.ownerId];
      if (enemy && enemy.alive && !w.hitJets[enemy.id] && enemy.invulnTimer <= 0) {
        const hitDist = w.radius + JET_CONFIG.radius;
        if (distSq(w.x, w.y, enemy.x, enemy.y) <= hitDist * hitDist) {
          w.hitJets[enemy.id] = true;
          const shieldUp = enemy.shieldActiveTimer > 0;
          const dmgMult = shieldUp ? 0.45 : 1.0;
          const scrambleDur = shieldUp
            ? JET_CONFIG.empScrambleDuration * 0.42
            : JET_CONFIG.empScrambleDuration;

          enemy.empScrambleTimer = Math.max(enemy.empScrambleTimer, scrambleDur);
          enemy.empFlashTimer = 0.35;

          this._applyDamage(enemy, WEAPONS.emp.damage * dmgMult, {
            attackerId: w.ownerId,
            shieldBonus: WEAPONS.emp.shieldDamage * dmgMult,
            source: 'emp',
            hitX: enemy.x,
            hitY: enemy.y,
          });

          if (!shieldUp) {
            this._incrementStreak(s.jets[w.ownerId], 1);
            s.hitStopTimer = Math.max(s.hitStopTimer, 0.05);
          } else {
            this._emit({ type: 'shield_block', jetId: enemy.id, x: enemy.x, y: enemy.y, absorbed: 25 });
          }

          this._emit({
            type: 'emp_hit',
            ownerId: w.ownerId,
            targetId: enemy.id,
            x: enemy.x,
            y: enemy.y,
            scrambled: scrambleDur,
          });
        }
      }

      // EMP Pylon Chain Lightning!
      const chainRange = w.tempest ? WEAPONS.emp.pylonChainRange * 1.28 : WEAPONS.emp.pylonChainRange;
      const zapRange = w.tempest ? 275 : 215;

      for (const pylon of s.pylons) {
        if (w.chainedPylons[pylon.id]) continue;
        const pHitDist = w.radius + pylon.radius;
        if (distSq(w.x, w.y, pylon.x, pylon.y) <= pHitDist * pHitDist) {
          // BFS chain from this pylon across connected pylons (up to 2 hops)
          const queue = [{ pylon, depth: 0, fromX: w.x, fromY: w.y }];
          w.chainedPylons[pylon.id] = true;

          while (queue.length > 0) {
            const cur = queue.shift();
            const p = cur.pylon;
            p.charge = 1.0;
            p.glowTimer = 1.25;
            p.lastOwner = w.ownerId;

            s.lightningArcs.push({
              id: this._nextId(),
              ownerId: w.ownerId,
              x1: cur.fromX,
              y1: cur.fromY,
              x2: p.x,
              y2: p.y,
              life: 0.42,
              maxLife: 0.42,
              kind: 'emp_pylon',
            });

            // Check if this energized pylon arcs onto the enemy jet!
            if (enemy && enemy.alive && !w.chainHitJet && enemy.invulnTimer <= 0) {
              if (distSq(p.x, p.y, enemy.x, enemy.y) <= zapRange * zapRange) {
                w.chainHitJet = true;
                const shieldUp = enemy.shieldActiveTimer > 0;
                const cMult = shieldUp ? 0.5 : (w.tempest ? 1.45 : 1.0);
                enemy.empScrambleTimer = Math.max(enemy.empScrambleTimer, shieldUp ? 0.75 : 1.6);
                enemy.empFlashTimer = 0.35;

                this._applyDamage(enemy, WEAPONS.emp.pylonChainDamage * cMult, {
                  attackerId: w.ownerId,
                  shieldBonus: 16 * cMult,
                  source: 'emp_chain',
                  hitX: enemy.x,
                  hitY: enemy.y,
                });

                s.stats[w.ownerId].empChains += 1;
                this._incrementStreak(s.jets[w.ownerId], 1);
                s.hitStopTimer = Math.max(s.hitStopTimer, 0.045);

                s.lightningArcs.push({
                  id: this._nextId(),
                  ownerId: w.ownerId,
                  x1: p.x,
                  y1: p.y,
                  x2: enemy.x,
                  y2: enemy.y,
                  life: 0.48,
                  maxLife: 0.48,
                  kind: 'emp_zap',
                });

                this._emit({
                  type: 'emp_chain',
                  ownerId: w.ownerId,
                  targetId: enemy.id,
                  pylonId: p.id,
                  x1: p.x,
                  y1: p.y,
                  x2: enemy.x,
                  y2: enemy.y,
                });
              }
            }

            // Propagate to nearby unchained pylons
            if (cur.depth < 2) {
              for (const other of s.pylons) {
                if (w.chainedPylons[other.id]) continue;
                if (distSq(p.x, p.y, other.x, other.y) <= chainRange * chainRange) {
                  w.chainedPylons[other.id] = true;
                  queue.push({ pylon: other, depth: cur.depth + 1, fromX: p.x, fromY: p.y });
                }
              }
            }
          }
        }
      }

      kept.push(w);
    }

    s.empWaves = kept;
  }

  _isInSonicCone(wave, tx, ty, targetRadius) {
    const dx = tx - wave.x;
    const dy = ty - wave.y;
    const d2 = dx * dx + dy * dy;
    const maxD = wave.radius + targetRadius;
    if (d2 > maxD * maxD) return false;
    if (wave.isNova || wave.isResonant) return true;
    const d = Math.sqrt(d2);
    if (d < targetRadius + 10) return true;
    const ang = Math.atan2(dy, dx);
    const diff = Math.abs(wrapAngle(ang - wave.angle));
    const angularPad = Math.asin(clamp(targetRadius / d, 0, 1));
    return diff <= wave.halfAngle + angularPad;
  }

  _updateSonicWaves(dt) {
    const s = this.state;
    const kept = [];
    const newlySpawned = [];

    for (const w of s.sonicWaves) {
      w.life -= dt;
      if (w.life <= 0) continue;

      const progress = 1 - w.life / w.maxLife;
      const eased = 1 - Math.pow(1 - progress, 1.85);
      w.radius = 24 + (w.maxRadius - 24) * eased;

      // 1. Blast & clear enemy laser bolts inside the sonic cone!
      let clearedCount = 0;
      s.projectiles = s.projectiles.filter((b) => {
        if (b.ownerId === w.ownerId) return true;
        if (this._isInSonicCone(w, b.x, b.y, b.radius + 8)) {
          clearedCount++;
          return false;
        }
        return true;
      });
      if (clearedCount > 0) {
        this._emit({
          type: 'sonic_clear',
          ownerId: w.ownerId,
          x: w.x,
          y: w.y,
          count: clearedCount,
        });
      }

      // 2. Blast & knock back enemy jet
      const enemy = s.jets[1 - w.ownerId];
      if (enemy && enemy.alive && !w.hitJets[enemy.id] && enemy.invulnTimer <= 0) {
        if (this._isInSonicCone(w, enemy.x, enemy.y, JET_CONFIG.radius)) {
          w.hitJets[enemy.id] = true;
          const shieldUp = enemy.shieldActiveTimer > 0;
          const kbScale = (w.isResonant ? 0.68 : 1.0) * (shieldUp ? 0.45 : 1.0);
          const dmgScale = (w.isResonant ? 0.72 : 1.0) * (shieldUp ? 0.40 : 1.0);

          let dx = enemy.x - w.x;
          let dy = enemy.y - w.y;
          const d = Math.hypot(dx, dy);
          if (d > 1e-4) {
            dx /= d;
            dy /= d;
          } else {
            dx = Math.cos(w.angle);
            dy = Math.sin(w.angle);
          }

          const kb = WEAPONS.sonic.knockback * kbScale;
          enemy.vx += dx * kb;
          enemy.vy += dy * kb;

          this._applyDamage(enemy, WEAPONS.sonic.damage * dmgScale, {
            attackerId: w.ownerId,
            source: w.isResonant ? 'sonic_resonant' : 'sonic',
            hitX: enemy.x,
            hitY: enemy.y,
          });

          if (!shieldUp) {
            this._incrementStreak(s.jets[w.ownerId], 1);
            s.stats[w.ownerId].sonicHits += 1;
            s.hitStopTimer = Math.max(s.hitStopTimer, 0.045);
          } else {
            this._emit({ type: 'shield_block', jetId: enemy.id, x: enemy.x, y: enemy.y, absorbed: 8 });
          }

          this._emit({
            type: 'sonic_hit',
            ownerId: w.ownerId,
            targetId: enemy.id,
            x: enemy.x,
            y: enemy.y,
            isResonant: w.isResonant,
          });
        }
      }

      // 3. Resonate Arena Relay Pylons (primary waves only to prevent infinite loops)
      if (!w.isResonant) {
        for (const pylon of s.pylons) {
          if (w.hitPylons[pylon.id]) continue;
          if (this._isInSonicCone(w, pylon.x, pylon.y, pylon.radius)) {
            w.hitPylons[pylon.id] = true;
            pylon.pulseTimer = 0.85;
            pylon.glowTimer = 0.95;
            pylon.lastOwner = w.ownerId;

            newlySpawned.push({
              id: this._nextId(),
              ownerId: w.ownerId,
              x: pylon.x,
              y: pylon.y,
              angle: 0,
              halfAngle: Math.PI,
              radius: pylon.radius,
              maxRadius: 215,
              life: 0.34,
              maxLife: 0.34,
              isNova: false,
              isResonant: true,
              hitJets: {},
              hitPylons: { [pylon.id]: true },
              hitBarriers: {},
            });

            this._emit({
              type: 'pylon_resonate',
              pylonId: pylon.id,
              ownerId: w.ownerId,
              x: pylon.x,
              y: pylon.y,
            });
          }
        }
      }

      // 4. Damage barriers caught in sonic blast
      for (const bar of s.barriers) {
        if (!bar.active || w.hitBarriers[bar.id]) continue;
        if (this._isInSonicCone(w, bar.x, bar.y, Math.max(bar.w, bar.h) * 0.45)) {
          w.hitBarriers[bar.id] = true;
          this._damageBarrier(bar, w.isResonant ? 8 : 14, w.ownerId, bar.x, bar.y);
        }
      }

      kept.push(w);
    }

    s.sonicWaves = kept.concat(newlySpawned);
  }

  _damageBarrier(bar, amount, attackerId, hitX, hitY) {
    if (!bar.active) return;
    bar.hp -= amount;
    bar.hitFlash = 0.22;
    this._emit({
      type: 'barrier_hit',
      barrierId: bar.id,
      x: hitX,
      y: hitY,
      hp: Math.max(0, bar.hp),
      maxHp: bar.maxHp,
    });

    if (bar.hp <= 0) {
      bar.hp = 0;
      bar.active = false;
      bar.respawnTimer = BARRIER_RESPAWN_TIME;
      this._addScar(bar.x, bar.y, 34, 'shatter', bar.angle);
      this._emit({
        type: 'barrier_shatter',
        barrierId: bar.id,
        ownerId: attackerId,
        x: bar.x,
        y: bar.y,
        w: bar.w,
        h: bar.h,
      });
    }
  }

  _updateBarriers(dt) {
    for (const bar of this.state.barriers) {
      if (bar.hitFlash > 0) bar.hitFlash = Math.max(0, bar.hitFlash - dt);
      if (!bar.active) {
        bar.respawnTimer = Math.max(0, bar.respawnTimer - dt);
        if (bar.respawnTimer <= 0) {
          // Ensure neither jet is sitting inside the barrier before rebuilding
          let blocked = false;
          for (const j of this.state.jets) {
            if (j.alive && circleVsOBB(j.x, j.y, JET_CONFIG.radius + 6, bar)) {
              blocked = true;
              break;
            }
          }
          if (!blocked) {
            bar.active = true;
            bar.hp = bar.maxHp;
            bar.hitFlash = 0.4;
            this._emit({
              type: 'barrier_rebuild',
              barrierId: bar.id,
              x: bar.x,
              y: bar.y,
            });
          }
        }
      }
    }
  }

  _updatePylons(dt) {
    for (const pylon of this.state.pylons) {
      if (pylon.glowTimer > 0) pylon.glowTimer = Math.max(0, pylon.glowTimer - dt);
      if (pylon.pulseTimer > 0) pylon.pulseTimer = Math.max(0, pylon.pulseTimer - dt);
      if (pylon.charge > 0) pylon.charge = Math.max(0, pylon.charge - dt * 0.45);
    }
  }

  _spawnPowerupPod(reason = 'interval') {
    const s = this.state;
    if (s.powerups.length >= MAX_ACTIVE_POWERUPS) return null;

    const occupied = new Set(s.powerups.map((p) => p.padId));
    const freePads = POWERUP_PADS.filter((pad) => !occupied.has(pad.id));
    if (freePads.length === 0) return null;

    const pad = freePads[Math.floor(this._rand() * freePads.length)];

    // Slightly favor NANITE_REPAIR if either jet is below 60 HP
    const lowHp = s.jets.some((j) => j.alive && j.hp < 60);
    let typeKey;
    if (lowHp && this._rand() < 0.30) {
      typeKey = 'NANITE_REPAIR';
    } else {
      typeKey = POWERUP_KEYS[Math.floor(this._rand() * POWERUP_KEYS.length)];
    }

    const def = POWERUP_TYPES[typeKey];
    const pod = {
      id: this._nextId(),
      padId: pad.id,
      x: pad.x,
      y: pad.y,
      radius: pad.radius,
      type: def.id,
      label: def.label,
      short: def.short,
      color: def.color,
      spawnAnim: 0.45,
      life: 24.0,
    };
    s.powerups.push(pod);
    this._emit({
      type: 'powerup_spawn',
      id: pod.id,
      padId: pad.id,
      x: pad.x,
      y: pad.y,
      powerupType: def.id,
      label: def.label,
      color: def.color,
      reason,
    });
    return pod;
  }

  _updatePowerups(dt) {
    const s = this.state;
    const kept = [];

    for (const pod of s.powerups) {
      pod.life -= dt;
      if (pod.life <= 0) continue;
      if (pod.spawnAnim > 0) pod.spawnAnim = Math.max(0, pod.spawnAnim - dt);

      let picked = false;
      if (pod.spawnAnim <= 0.2) {
        for (const jet of s.jets) {
          if (!jet.alive) continue;
          const grabR = JET_CONFIG.radius + pod.radius;
          if (distSq(jet.x, jet.y, pod.x, pod.y) <= grabR * grabR) {
            this._applyPowerup(jet, pod);
            picked = true;
            break;
          }
        }
      }
      if (!picked) kept.push(pod);
    }

    s.powerups = kept;
  }

  _applyPowerup(jet, pod) {
    const def = POWERUP_TYPES[pod.type];
    if (!def) return;

    if (pod.type === 'NANITE_REPAIR') {
      jet.hp = Math.min(jet.maxHp, jet.hp + (def.healAmount || 35));
      jet.shield = Math.min(jet.maxShield, jet.shield + 20);
    } else {
      jet.buffs[pod.type] = def.duration;
      if (pod.type === 'AEGIS_CORE') {
        jet.shield = jet.maxShield;
        jet.cooldowns.shield = Math.min(jet.cooldowns.shield, 0.5);
      } else if (pod.type === 'TEMPEST_EMP') {
        jet.cooldowns.emp = Math.min(jet.cooldowns.emp, 0.5);
      } else if (pod.type === 'SONIC_NOVA') {
        jet.cooldowns.sonic = Math.min(jet.cooldowns.sonic, 0.5);
      }
      jet.activeBuff = {
        id: def.id,
        label: def.label,
        short: def.short,
        color: def.color,
        remaining: def.duration,
        duration: def.duration,
      };
    }

    this.state.stats[jet.id].powerupsCollected += 1;
    this._emit({
      type: 'powerup_pickup',
      jetId: jet.id,
      x: pod.x,
      y: pod.y,
      powerupType: def.id,
      label: def.label,
      color: def.color,
    });
  }

  _incrementStreak(jet, amount = 1) {
    if (!jet || !jet.alive) return;
    const s = this.state;
    jet.streak += amount;
    jet.streakTimer = STREAK_CONFIG.decayTime;
    s.stats[jet.id].hits += amount;
    if (jet.streak > s.stats[jet.id].maxStreak) {
      s.stats[jet.id].maxStreak = jet.streak;
    }

    let newTier = 0;
    for (const t of STREAK_CONFIG.tiers) {
      if (jet.streak >= t.hits) newTier = t.id;
    }

    if (newTier > jet.highestStreakTierThisStreak) {
      for (const tierDef of STREAK_CONFIG.tiers) {
        if (tierDef.id > jet.highestStreakTierThisStreak && tierDef.id <= newTier) {
          jet.overdriveTier = Math.max(jet.overdriveTier, tierDef.id);
          this._emit({
            type: 'streak_tier',
            jetId: jet.id,
            tier: tierDef.id,
            streak: jet.streak,
            name: tierDef.name,
            subtitle: tierDef.subtitle,
            color: tierDef.color,
          });
          if (tierDef.id === 1 || tierDef.id === 2) {
            this._spawnPowerupPod(`streak_${tierDef.hits}`);
          } else if (tierDef.id === 3) {
            jet.apexTimer = 6.0;
            s.hitStopTimer = Math.max(s.hitStopTimer, 0.04);
          }
        }
      }
      jet.highestStreakTierThisStreak = newTier;
    } else if (newTier > jet.overdriveTier) {
      jet.overdriveTier = newTier;
    }
  }

  _applyDamage(target, amount, { attackerId = null, shieldBonus = 0, ignoreShield = false, source = 'laser', hitX = target.x, hitY = target.y } = {}) {
    if (!target.alive || target.invulnTimer > 0) return { dealt: 0, killed: false };

    target.shieldRegenTimer = JET_CONFIG.shieldRegenDelay;
    target.hitFlashTimer = 0.14;

    let totalDealt = 0;
    if (shieldBonus > 0 && target.shield > 0) {
      const sDrain = Math.min(target.shield, shieldBonus);
      target.shield -= sDrain;
      totalDealt += sDrain;
    }

    let rem = Math.max(0, amount);
    if (!ignoreShield && target.shield > 0) {
      const sAbsorb = Math.min(target.shield, rem);
      target.shield -= sAbsorb;
      rem -= sAbsorb;
      totalDealt += sAbsorb;
    }

    if (rem > 0) {
      const hpDmg = Math.min(target.hp, rem);
      target.hp -= hpDmg;
      totalDealt += hpDmg;
    }

    target.shield = Math.max(0, target.shield);
    target.hp = Math.max(0, target.hp);

    if (attackerId === 0 || attackerId === 1) {
      this.state.stats[attackerId].damageDealt = round2(this.state.stats[attackerId].damageDealt + totalDealt);
    }

    this._emit({
      type: 'jet_hit',
      targetId: target.id,
      attackerId,
      damage: round2(totalDealt),
      source,
      x: hitX,
      y: hitY,
      hp: round2(target.hp),
      shield: round2(target.shield),
    });

    let killed = false;
    if (target.hp <= 0) {
      target.hp = 0;
      target.alive = false;
      killed = true;
      this._addScar(target.x, target.y, 44, 'scorch', 0);
      this._emit({
        type: 'jet_ko',
        loserId: target.id,
        winnerId: attackerId !== null ? attackerId : 1 - target.id,
        x: target.x,
        y: target.y,
      });
    }

    return { dealt: totalDealt, killed };
  }

  _applySuddenDeathDamage(dt) {
    const s = this.state;
    const safeR = Math.max(20, s.suddenDeathRadius - JET_CONFIG.radius * 0.4);
    for (const jet of s.jets) {
      if (!jet.alive) continue;
      if (distSq(jet.x, jet.y, ARENA_CX, ARENA_CY) > safeR * safeR) {
        // Bypass invulnTimer gently? Respect dash invuln so dashing back in feels fair!
        if (jet.invulnTimer <= 0) {
          this._applyDamage(jet, 15 * dt, {
            attackerId: 1 - jet.id,
            shieldBonus: 10 * dt,
            source: 'storm',
            hitX: jet.x,
            hitY: jet.y,
          });
        }
      }
    }
  }

  _checkRoundOutcome() {
    const s = this.state;
    const a0 = s.jets[0].alive;
    const a1 = s.jets[1].alive;
    if (a0 && a1) return;

    let winner = -1;
    if (a0 && !a1) winner = 0;
    else if (a1 && !a0) winner = 1;

    s.roundWinner = winner;
    if (winner === 0 || winner === 1) {
      s.scores[winner] += 1;
    }

    s.phase = 'ROUND_END';
    s.phaseTimer = 2.6;
    s.slowMoFactor = 0.28;
    s.hitStopTimer = Math.max(s.hitStopTimer, 0.09);

    this._emit({
      type: 'round_end',
      round: s.round,
      winnerId: winner,
      scores: [...s.scores],
    });
  }

  _updateVisualTimers(dt) {
    const s = this.state;
    s.railBeams = s.railBeams.filter((r) => {
      r.life -= dt;
      return r.life > 0;
    });
    s.lightningArcs = s.lightningArcs.filter((a) => {
      a.life -= dt;
      return a.life > 0;
    });
  }

  _updateStormWeather(dt) {
    const s = this.state;
    const minHp = Math.min(s.jets[0].hp, s.jets[1].hp);
    const maxStreak = Math.max(s.jets[0].streak, s.jets[1].streak);
    const matchPoint =
      s.round >= 3 ||
      s.scores[0] >= ROUNDS_TO_WIN - 1 ||
      s.scores[1] >= ROUNDS_TO_WIN - 1;

    const hpFactor = (1 - minHp / JET_CONFIG.maxHp) * 0.42;
    const streakFactor = Math.min(1, maxStreak / 8) * 0.28;
    const roundFactor = matchPoint ? 0.24 : 0;
    const sdFactor = s.suddenDeath ? 0.45 : 0;
    const target = clamp(hpFactor + streakFactor + roundFactor + sdFactor, 0, 1);

    s.stormIntensity = lerp(s.stormIntensity, target, Math.min(1, dt * 0.9));

    // Ambient storm lightning strikes near pylons during high intensity
    if (s.phase === 'FIGHT' && s.stormIntensity > 0.42) {
      s.stormLightningTimer -= dt * (0.65 + s.stormIntensity);
      if (s.stormLightningTimer <= 0) {
        s.stormLightningTimer = 3.1 - s.stormIntensity * 1.4 + this._rand() * 1.8;
        const pIdx = Math.floor(this._rand() * s.pylons.length);
        const pylon = s.pylons[pIdx];
        if (pylon) {
          pylon.glowTimer = Math.max(pylon.glowTimer, 0.8);
          pylon.charge = Math.min(1, pylon.charge + 0.4);
          const skyX = pylon.x + (this._rand() - 0.5) * 180;
          const skyY = Math.max(0, pylon.y - 260 - this._rand() * 120);
          s.lightningArcs.push({
            id: this._nextId(),
            ownerId: -1,
            x1: skyX,
            y1: skyY,
            x2: pylon.x,
            y2: pylon.y,
            life: 0.32,
            maxLife: 0.32,
            kind: 'storm',
          });
          this._emit({
            type: 'storm_lightning',
            pylonId: pylon.id,
            x: pylon.x,
            y: pylon.y,
          });
        }
      }
    }
  }

  getState() {
    return this.state;
  }

  // Compact JSON-serializable snapshot for WebRTC P2P multiplayer
  getCompactSnapshot() {
    const s = this.state;
    return {
      tick: s.tick,
      time: round2(s.time),
      phase: s.phase,
      phaseTimer: round2(s.phaseTimer),
      round: s.round,
      roundTimer: round2(s.roundTimer),
      scores: [s.scores[0], s.scores[1]],
      roundWinner: s.roundWinner,
      matchWinner: s.matchWinner,
      hitStopTimer: round2(s.hitStopTimer),
      slowMoFactor: round2(s.slowMoFactor),
      suddenDeath: s.suddenDeath,
      suddenDeathRadius: round2(s.suddenDeathRadius),
      stormIntensity: round2(s.stormIntensity),
      jets: s.jets.map((j) => ({
        id: j.id,
        x: round2(j.x),
        y: round2(j.y),
        vx: round2(j.vx),
        vy: round2(j.vy),
        angle: round2(j.angle),
        bank: round2(j.bank),
        thrusting: j.thrusting,
        braking: j.braking,
        hp: round2(j.hp),
        shield: round2(j.shield),
        alive: j.alive,
        cooldowns: {
          laser: round2(j.cooldowns.laser),
          emp: round2(j.cooldowns.emp),
          shield: round2(j.cooldowns.shield),
          sonic: round2(j.cooldowns.sonic),
          dash: round2(j.cooldowns.dash),
        },
        dashTimer: round2(j.dashTimer),
        invulnTimer: round2(j.invulnTimer),
        shieldActiveTimer: round2(j.shieldActiveTimer),
        parryTimer: round2(j.parryTimer),
        empScrambleTimer: round2(j.empScrambleTimer),
        hitFlashTimer: round2(j.hitFlashTimer),
        empFlashTimer: round2(j.empFlashTimer),
        railCharge: round2(j.railCharge),
        railCharging: j.railCharging,
        streak: j.streak,
        streakTimer: round2(j.streakTimer),
        overdriveTier: j.overdriveTier,
        apexTimer: round2(j.apexTimer),
        buffs: {
          OVERDRIVE: round2(j.buffs.OVERDRIVE),
          AEGIS_CORE: round2(j.buffs.AEGIS_CORE),
          TEMPEST_EMP: round2(j.buffs.TEMPEST_EMP),
          SONIC_NOVA: round2(j.buffs.SONIC_NOVA),
        },
        activeBuff: j.activeBuff
          ? {
              ...j.activeBuff,
              remaining: round2(j.activeBuff.remaining),
            }
          : null,
      })),
      projectiles: s.projectiles.map((b) => ({
        id: b.id,
        ownerId: b.ownerId,
        x: round2(b.x),
        y: round2(b.y),
        vx: round2(b.vx),
        vy: round2(b.vy),
        angle: round2(b.angle),
        radius: b.radius,
        damage: round2(b.damage),
        life: round2(b.life),
        maxLife: b.maxLife,
        reflected: b.reflected,
        prism: b.prism,
      })),
      railBeams: s.railBeams.map((r) => ({
        id: r.id,
        ownerId: r.ownerId,
        x1: round2(r.x1),
        y1: round2(r.y1),
        x2: round2(r.x2),
        y2: round2(r.y2),
        life: round2(r.life),
        maxLife: r.maxLife,
        reflected: r.reflected,
        apex: r.apex,
      })),
      empWaves: s.empWaves.map((w) => ({
        id: w.id,
        ownerId: w.ownerId,
        x: round2(w.x),
        y: round2(w.y),
        radius: round2(w.radius),
        maxRadius: w.maxRadius,
        life: round2(w.life),
        maxLife: w.maxLife,
        tempest: w.tempest,
      })),
      lightningArcs: s.lightningArcs.map((a) => ({
        id: a.id,
        ownerId: a.ownerId,
        x1: round2(a.x1),
        y1: round2(a.y1),
        x2: round2(a.x2),
        y2: round2(a.y2),
        life: round2(a.life),
        maxLife: a.maxLife,
        kind: a.kind,
      })),
      sonicWaves: s.sonicWaves.map((w) => ({
        id: w.id,
        ownerId: w.ownerId,
        x: round2(w.x),
        y: round2(w.y),
        angle: round2(w.angle),
        halfAngle: round2(w.halfAngle),
        radius: round2(w.radius),
        maxRadius: w.maxRadius,
        life: round2(w.life),
        maxLife: w.maxLife,
        isNova: w.isNova,
        isResonant: w.isResonant,
      })),
      pylons: s.pylons.map((p) => ({
        id: p.id,
        charge: round2(p.charge),
        glowTimer: round2(p.glowTimer),
        pulseTimer: round2(p.pulseTimer),
        lastOwner: p.lastOwner,
      })),
      barriers: s.barriers.map((b) => ({
        id: b.id,
        hp: round2(b.hp),
        active: b.active,
        respawnTimer: round2(b.respawnTimer),
        hitFlash: round2(b.hitFlash),
      })),
      powerups: s.powerups.map((p) => ({
        id: p.id,
        padId: p.padId,
        x: p.x,
        y: p.y,
        radius: p.radius,
        type: p.type,
        label: p.label,
        short: p.short,
        color: p.color,
        spawnAnim: round2(p.spawnAnim),
        life: round2(p.life),
      })),
      scars: s.scars.slice(-MAX_SCARS),
      stats: s.stats.map((st) => ({ ...st })),
      events: s.events,
    };
  }

  applySnapshot(snap) {
    if (!snap || typeof snap !== 'object') return this.state;
    const s = this.state;

    s.tick = snap.tick ?? s.tick;
    s.time = snap.time ?? s.time;
    s.phase = snap.phase ?? s.phase;
    s.phaseTimer = snap.phaseTimer ?? s.phaseTimer;
    s.round = snap.round ?? s.round;
    s.roundTimer = snap.roundTimer ?? s.roundTimer;
    if (Array.isArray(snap.scores)) s.scores = [snap.scores[0], snap.scores[1]];
    s.roundWinner = snap.roundWinner ?? null;
    s.matchWinner = snap.matchWinner ?? null;
    s.hitStopTimer = snap.hitStopTimer ?? 0;
    s.slowMoFactor = snap.slowMoFactor ?? 1.0;
    s.suddenDeath = !!snap.suddenDeath;
    s.suddenDeathRadius = snap.suddenDeathRadius ?? s.suddenDeathRadius;
    s.stormIntensity = snap.stormIntensity ?? s.stormIntensity;

    if (Array.isArray(snap.jets)) {
      for (let i = 0; i < 2; i++) {
        const sj = snap.jets[i];
        const dj = s.jets[i];
        if (!sj || !dj) continue;
        dj.x = sj.x;
        dj.y = sj.y;
        dj.vx = sj.vx;
        dj.vy = sj.vy;
        dj.angle = sj.angle;
        dj.bank = sj.bank;
        dj.thrusting = !!sj.thrusting;
        dj.braking = !!sj.braking;
        dj.hp = sj.hp;
        dj.shield = sj.shield;
        dj.alive = !!sj.alive;
        if (sj.cooldowns) dj.cooldowns = { ...dj.cooldowns, ...sj.cooldowns };
        dj.dashTimer = sj.dashTimer ?? 0;
        dj.invulnTimer = sj.invulnTimer ?? 0;
        dj.shieldActiveTimer = sj.shieldActiveTimer ?? 0;
        dj.parryTimer = sj.parryTimer ?? 0;
        dj.empScrambleTimer = sj.empScrambleTimer ?? 0;
        dj.hitFlashTimer = sj.hitFlashTimer ?? 0;
        dj.empFlashTimer = sj.empFlashTimer ?? 0;
        dj.railCharge = sj.railCharge ?? 0;
        dj.railCharging = !!sj.railCharging;
        dj.streak = sj.streak ?? 0;
        dj.streakTimer = sj.streakTimer ?? 0;
        dj.overdriveTier = sj.overdriveTier ?? 0;
        dj.apexTimer = sj.apexTimer ?? 0;
        if (sj.buffs) dj.buffs = { ...dj.buffs, ...sj.buffs };
        dj.activeBuff = sj.activeBuff ? { ...sj.activeBuff } : null;
      }
    }

    if (Array.isArray(snap.projectiles)) s.projectiles = snap.projectiles.map((b) => ({ ...b }));
    if (Array.isArray(snap.railBeams)) s.railBeams = snap.railBeams.map((r) => ({ ...r }));
    if (Array.isArray(snap.empWaves)) s.empWaves = snap.empWaves.map((w) => ({ ...w, hitJets: {}, chainedPylons: {} }));
    if (Array.isArray(snap.lightningArcs)) s.lightningArcs = snap.lightningArcs.map((a) => ({ ...a }));
    if (Array.isArray(snap.sonicWaves)) {
      s.sonicWaves = snap.sonicWaves.map((w) => ({ ...w, hitJets: {}, hitPylons: {}, hitBarriers: {} }));
    }

    if (Array.isArray(snap.pylons)) {
      for (const sp of snap.pylons) {
        const dp = s.pylons.find((p) => p.id === sp.id);
        if (dp) {
          dp.charge = sp.charge;
          dp.glowTimer = sp.glowTimer;
          dp.pulseTimer = sp.pulseTimer;
          dp.lastOwner = sp.lastOwner;
        }
      }
    }

    if (Array.isArray(snap.barriers)) {
      for (const sb of snap.barriers) {
        const db = s.barriers.find((b) => b.id === sb.id);
        if (db) {
          db.hp = sb.hp;
          db.active = !!sb.active;
          db.respawnTimer = sb.respawnTimer;
          db.hitFlash = sb.hitFlash;
        }
      }
    }

    if (Array.isArray(snap.powerups)) s.powerups = snap.powerups.map((p) => ({ ...p }));
    if (Array.isArray(snap.scars)) s.scars = snap.scars.map((sc) => ({ ...sc }));
    if (Array.isArray(snap.stats)) s.stats = snap.stats.map((st) => ({ ...st }));
    if (Array.isArray(snap.events)) s.events = snap.events.map((e) => ({ ...e }));

    return s;
  }
}
