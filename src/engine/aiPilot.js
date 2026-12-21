// Tactical AI Pilot for STRATOS DUEL / AETHER VANGUARD
// Pure ES Module, zero external dependencies.

import {
  ARENA_W,
  ARENA_H,
  FIXED_DT,
  JET_CONFIG,
  WEAPONS,
} from '../shared/constants.js';
import { PYLON_DEFS } from '../shared/arenaPlan.js';
import { createEmptyInput } from '../shared/protocol.js';

const ARENA_CX = ARENA_W * 0.5;
const ARENA_CY = ARENA_H * 0.5;

function clamp(v, min, max) {
  return v < min ? min : v > max ? max : v;
}

function wrapAngle(a) {
  while (a > Math.PI) a -= Math.PI * 2;
  while (a < -Math.PI) a += Math.PI * 2;
  return a;
}

function dist(x1, y1, x2, y2) {
  return Math.hypot(x2 - x1, y2 - y1);
}

// Check if segment (ax,ay)-(bx,by) is obstructed by a circle (cx,cy,r)
function segmentBlockedByCircle(ax, ay, bx, by, cx, cy, r) {
  const dx = bx - ax;
  const dy = by - ay;
  const lenSq = dx * dx + dy * dy;
  if (lenSq < 1e-6) return false;
  const t = clamp(((cx - ax) * dx + (cy - ay) * dy) / lenSq, 0, 1);
  const px = ax + dx * t;
  const py = ay + dy * t;
  const ddx = px - cx;
  const ddy = py - cy;
  return ddx * ddx + ddy * ddy < r * r;
}

export class AiPilot {
  constructor({ skill = 0.82, seed = 4201 } = {}) {
    this.skill = clamp(skill, 0.35, 1.0);
    this._rngState = (seed >>> 0) || 4201;
    this.strafeDir = 1;
    this.strafeTimer = 1.8;
    this.railChargeTimer = 0;
    this.railCooldownDecision = 2.5;
    this.parryRollCooldown = 0;
    this.seq = 0;
  }

  _rand() {
    let t = (this._rngState += 0x6d2b79f5);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }

  computeInput(state, jetId, dt = FIXED_DT) {
    const input = createEmptyInput();
    input.seq = ++this.seq;

    if (!state || state.phase !== 'FIGHT') return input;
    const me = state.jets && state.jets[jetId];
    const enemy = state.jets && state.jets[1 - jetId];
    if (!me || !me.alive || !enemy || !enemy.alive) return input;

    const safeDt = clamp(Number.isFinite(dt) ? dt : FIXED_DT, 0.001, 0.05);

    // Update internal tactical timers
    this.strafeTimer -= safeDt;
    if (this.strafeTimer <= 0) {
      this.strafeDir = this._rand() < 0.5 ? -1 : 1;
      this.strafeTimer = 1.4 + this._rand() * 2.0;
    }
    if (this.railCooldownDecision > 0) this.railCooldownDecision -= safeDt;
    if (this.parryRollCooldown > 0) this.parryRollCooldown -= safeDt;

    const toEnemyX = enemy.x - me.x;
    const toEnemyY = enemy.y - me.y;
    const enemyDist = Math.hypot(toEnemyX, toEnemyY) || 1;
    const angleToEnemy = Math.atan2(toEnemyY, toEnemyX);

    // Predictive lead aiming based on opponent velocity
    const leadFactor = 0.72 + this.skill * 0.2;
    const flightTime = clamp(enemyDist / WEAPONS.laser.speed, 0, 0.72);
    const predX = clamp(enemy.x + enemy.vx * flightTime * leadFactor, 60, ARENA_W - 60);
    const predY = clamp(enemy.y + enemy.vy * flightTime * leadFactor, 60, ARENA_H - 60);
    const leadAngle = Math.atan2(predY - me.y, predX - me.x);
    const leadAngleDiff = wrapAngle(leadAngle - me.angle);

    // Check line-of-sight against pylons
    let losBlockedByPylon = false;
    for (const p of PYLON_DEFS) {
      if (segmentBlockedByCircle(me.x, me.y, enemy.x, enemy.y, p.x, p.y, p.radius + 8)) {
        losBlockedByPylon = true;
        break;
      }
    }

    // ---------------------------------------------------------
    // 1. THREAT ANALYSIS (Incoming bolts, enemy rail charge, EMP)
    // ---------------------------------------------------------
    let imminentBolt = null;
    let imminentTime = 999;
    let incomingInCone = 0;

    for (const b of state.projectiles) {
      if (b.ownerId === jetId) continue;
      const rx = me.x - b.x;
      const ry = me.y - b.y;
      const bSpdSq = b.vx * b.vx + b.vy * b.vy;
      if (bSpdSq < 10) continue;
      const tClosest = (rx * b.vx + ry * b.vy) / bSpdSq;
      if (tClosest < 0 || tClosest > 0.34) continue;
      const cx = b.x + b.vx * tClosest;
      const cy = b.y + b.vy * tClosest;
      const missDist = Math.hypot(me.x - cx, me.y - cy);
      if (missDist < JET_CONFIG.radius + b.radius + 22) {
        if (tClosest < imminentTime) {
          imminentTime = tClosest;
          imminentBolt = b;
        }
        const angToBolt = Math.atan2(b.y - me.y, b.x - me.x);
        const boltDist = Math.hypot(b.x - me.x, b.y - me.y);
        if (boltDist < WEAPONS.sonic.maxRadius * 0.88 && Math.abs(wrapAngle(angToBolt - me.angle)) < WEAPONS.sonic.coneHalfAngle) {
          incomingInCone++;
        }
      }
    }

    // Enemy rail laser pointed right at us?
    const enemyAimDiff = Math.abs(wrapAngle(Math.atan2(me.y - enemy.y, me.x - enemy.x) - enemy.angle));
    const enemyRailDanger = enemy.railCharging && enemy.railCharge > 0.68 && enemyAimDiff < 0.22;

    // Enemy EMP wave expanding nearby?
    let nearbyEnemyEmp = false;
    for (const w of state.empWaves) {
      if (w.ownerId !== jetId && dist(me.x, me.y, w.x, w.y) < w.maxRadius + 40) {
        nearbyEnemyEmp = true;
        break;
      }
    }

    // Reactive Aegis Forcefield (occasionally pulls off Perfect Parries!)
    if (me.cooldowns.shield <= 0 && me.shieldActiveTimer <= 0) {
      if (imminentBolt && imminentTime <= 0.20 && this.parryRollCooldown <= 0) {
        this.parryRollCooldown = 1.05;
        if (this._rand() < 0.18 + this.skill * 0.22) {
          input.shield = true;
        }
      } else if (enemyRailDanger && this.parryRollCooldown <= 0) {
        this.parryRollCooldown = 0.85;
        if (this._rand() < 0.42) {
          input.shield = true;
        }
      } else if (nearbyEnemyEmp) {
        input.shield = true;
      }
    }

    // ---------------------------------------------------------
    // 2. DESIRED FLIGHT VECTOR (Sudden Death, Powerups, Orbit, Obstacles)
    // ---------------------------------------------------------
    let goalX = predX;
    let goalY = predY;
    let urgentGoal = false;
    let wantDash = false;

    // Priority A: Sudden Death safe-zone containment
    const distFromCenter = dist(me.x, me.y, ARENA_CX, ARENA_CY);
    if (state.suddenDeath && distFromCenter > state.suddenDeathRadius - 120) {
      goalX = ARENA_CX;
      goalY = ARENA_CY;
      urgentGoal = true;
      if (distFromCenter > state.suddenDeathRadius - 45 && me.cooldowns.dash <= 0) {
        const angToCenter = Math.atan2(ARENA_CY - me.y, ARENA_CX - me.x);
        if (Math.abs(wrapAngle(angToCenter - me.angle)) < 0.65) {
          wantDash = true;
        }
      }
    }

    // Priority B: Hunt juicy Powerup Pods when advantageous
    if (!urgentGoal && state.powerups && state.powerups.length > 0) {
      let bestPod = null;
      let bestScore = -Infinity;
      for (const pod of state.powerups) {
        const myD = dist(me.x, me.y, pod.x, pod.y);
        const enD = dist(enemy.x, enemy.y, pod.x, pod.y);
        let value = 320 - myD;
        if (pod.type === 'NANITE_REPAIR' && me.hp < 72) value += 260;
        if (pod.type === 'OVERDRIVE' || pod.type === 'AEGIS_CORE') value += 110;
        if (myD < enD + 90) value += 85;
        if (state.suddenDeath && dist(pod.x, pod.y, ARENA_CX, ARENA_CY) > state.suddenDeathRadius - 70) {
          value -= 600;
        }
        if (value > 65 && value > bestScore) {
          bestScore = value;
          bestPod = pod;
        }
      }
      if (bestPod) {
        goalX = bestPod.x;
        goalY = bestPod.y;
        urgentGoal = true;
      }
    }

    // Priority C: Dynamic Dogfight Positioning / Orbiting
    if (!urgentGoal) {
      const idealDist = me.hp < 40 ? 390 : 285;
      const perpX = -toEnemyY / enemyDist;
      const perpY = toEnemyX / enemyDist;

      if (enemyDist > 450) {
        // Close distance smoothly with slight flanking angle
        goalX = enemy.x + perpX * this.strafeDir * 110;
        goalY = enemy.y + perpY * this.strafeDir * 110;
        if (
          me.cooldowns.dash <= 0 &&
          enemyDist > 540 &&
          Math.abs(leadAngleDiff) < 0.35 &&
          (enemy.empScrambleTimer > 0.3 || this._rand() < 0.015)
        ) {
          wantDash = true;
        }
      } else if (enemyDist < 175) {
        // Peel off slightly while keeping pressure
        goalX = me.x - (toEnemyX / enemyDist) * 180 + perpX * this.strafeDir * 170;
        goalY = me.y - (toEnemyY / enemyDist) * 180 + perpY * this.strafeDir * 170;
      } else {
        // High-G dogfight orbit around opponent
        const radialAdjust = (enemyDist - idealDist) * 0.45;
        const flankBoost = losBlockedByPylon ? 240 : 175;
        goalX = me.x + (toEnemyX / enemyDist) * radialAdjust + perpX * this.strafeDir * flankBoost;
        goalY = me.y + (toEnemyY / enemyDist) * radialAdjust + perpY * this.strafeDir * flankBoost;
      }
    }

    // Compute desired movement direction + obstacle avoidance repulsion
    let dirX = goalX - me.x;
    let dirY = goalY - me.y;
    const dirLen = Math.hypot(dirX, dirY) || 1;
    dirX /= dirLen;
    dirY /= dirLen;

    // Avoid Arena Boundaries smoothly
    const wallPad = 145;
    if (me.x < wallPad) dirX += ((wallPad - me.x) / wallPad) * 2.0;
    if (me.x > ARENA_W - wallPad) dirX -= ((me.x - (ARENA_W - wallPad)) / wallPad) * 2.0;
    if (me.y < wallPad) dirY += ((wallPad - me.y) / wallPad) * 2.0;
    if (me.y > ARENA_H - wallPad) dirY -= ((me.y - (ARENA_H - wallPad)) / wallPad) * 2.0;

    // Avoid Pylons smoothly (repel + slight tangent slip)
    for (const p of PYLON_DEFS) {
      const dx = me.x - p.x;
      const dy = me.y - p.y;
      const d = Math.hypot(dx, dy) || 1;
      const safeD = p.radius + JET_CONFIG.radius + 78;
      if (d < safeD) {
        const w = ((safeD - d) / safeD) * 2.6;
        const nx = dx / d;
        const ny = dy / d;
        dirX += nx * w - ny * this.strafeDir * w * 0.45;
        dirY += ny * w + nx * this.strafeDir * w * 0.45;
      }
    }

    // Avoid Active Barriers smoothly
    for (const bar of state.barriers) {
      if (!bar.active) continue;
      const dx = me.x - bar.x;
      const dy = me.y - bar.y;
      const approxR = Math.max(bar.w, bar.h) * 0.52 + JET_CONFIG.radius + 45;
      const d = Math.hypot(dx, dy) || 1;
      if (d < approxR) {
        const w = ((approxR - d) / approxR) * 2.1;
        dirX += (dx / d) * w;
        dirY += (dy / d) * w;
      }
    }

    // Evasive perpendicular dodge if enemy rail-laser or incoming bolt is lethal & shield is down
    if ((enemyRailDanger || (imminentBolt && imminentTime < 0.16)) && !input.shield && me.shieldActiveTimer <= 0) {
      const threatAngle = imminentBolt
        ? Math.atan2(imminentBolt.vy, imminentBolt.vx)
        : enemy.angle;
      const dodgeAngle = threatAngle + (Math.PI * 0.5) * this.strafeDir;
      dirX += Math.cos(dodgeAngle) * 2.2;
      dirY += Math.sin(dodgeAngle) * 2.2;
      if (me.cooldowns.dash <= 0 && (enemyRailDanger || me.hp < 55)) {
        wantDash = true;
      }
    }

    // Blend combat aim with navigation angle when lined up for a shot
    let desiredAngle = Math.atan2(dirY, dirX);
    const shouldAimAtEnemy =
      !urgentGoal &&
      !losBlockedByPylon &&
      enemyDist < 680 &&
      Math.abs(wrapAngle(leadAngle - desiredAngle)) < 1.15;

    if (shouldAimAtEnemy || this.railChargeTimer > 0) {
      // Favor crisp combat aim while keeping obstacle safety
      const aimWeight = this.railChargeTimer > 0 ? 0.85 : 0.62;
      const blendX = Math.cos(desiredAngle) * (1 - aimWeight) + Math.cos(leadAngle) * aimWeight;
      const blendY = Math.sin(desiredAngle) * (1 - aimWeight) + Math.sin(leadAngle) * aimWeight;
      desiredAngle = Math.atan2(blendY, blendX);
    }

    // Translate desiredAngle into smooth keyboard turning
    const steerDiff = wrapAngle(desiredAngle - me.angle);
    if (steerDiff > 0.055) input.right = true;
    else if (steerDiff < -0.055) input.left = true;

    // Thrust & airbrake control
    const speed = Math.hypot(me.vx, me.vy);
    if (Math.abs(steerDiff) < 1.15) {
      input.thrust = true;
    } else if (speed > 260) {
      // Crisp airbrake for tight high-G reversal turns
      input.brake = true;
    } else {
      input.thrust = true;
    }

    if (wantDash) {
      input.dash = true;
    }

    // ---------------------------------------------------------
    // 3. WEAPONS: EMP, SONIC SHOCKWAVE, HYPER-LASERS & RAIL-LASER
    // ---------------------------------------------------------

    // EMP Blast: close range OR smart Pylon Chain Lightning play!
    if (me.cooldowns.emp <= 0) {
      const empR = me.buffs.TEMPEST_EMP > 0 || me.apexTimer > 0 ? 330 : WEAPONS.emp.radius;
      let shouldEmp = enemyDist < empR * 0.92;

      if (!shouldEmp) {
        // Check if we can hit a pylon that chains to the enemy!
        const chainR = me.buffs.TEMPEST_EMP > 0 ? WEAPONS.emp.pylonChainRange * 1.25 : WEAPONS.emp.pylonChainRange;
        for (const p1 of PYLON_DEFS) {
          if (dist(me.x, me.y, p1.x, p1.y) <= empR + p1.radius - 12) {
            if (dist(p1.x, p1.y, enemy.x, enemy.y) <= 215) {
              shouldEmp = true;
              break;
            }
            for (const p2 of PYLON_DEFS) {
              if (p2.id !== p1.id && dist(p1.x, p1.y, p2.x, p2.y) <= chainR && dist(p2.x, p2.y, enemy.x, enemy.y) <= 210) {
                shouldEmp = true;
                break;
              }
            }
          }
          if (shouldEmp) break;
        }
      }
      if (shouldEmp) {
        input.emp = true;
      }
    }

    // Sonic Shockwave: knockback enemy in cone, clear incoming laser volley, or resonate nearby pylon!
    if (me.cooldowns.sonic <= 0) {
      const isNova = me.buffs.SONIC_NOVA > 0 || me.apexTimer > 0;
      const sonicMax = isNova ? WEAPONS.sonic.maxRadius * 1.15 : WEAPONS.sonic.maxRadius;
      const enemyAngDiff = Math.abs(wrapAngle(angleToEnemy - me.angle));
      const enemyInCone = enemyDist < sonicMax * 0.9 && (isNova || enemyAngDiff < WEAPONS.sonic.coneHalfAngle * 0.92);

      let pylonResonateHit = false;
      for (const p of PYLON_DEFS) {
        const pd = dist(me.x, me.y, p.x, p.y);
        if (pd < sonicMax * 0.88 && dist(p.x, p.y, enemy.x, enemy.y) < 205) {
          const pAng = Math.abs(wrapAngle(Math.atan2(p.y - me.y, p.x - me.x) - me.angle));
          if (isNova || pAng < WEAPONS.sonic.coneHalfAngle * 0.9) {
            pylonResonateHit = true;
            break;
          }
        }
      }

      if (enemyInCone || incomingInCone >= 2 || pylonResonateHit) {
        input.sonic = true;
      }
    }

    // Charged Piercing Rail-Laser vs Rapid Twin Hyper-Lasers
    if (this.railChargeTimer > 0) {
      this.railChargeTimer -= safeDt;
      input.fire = true;
      // Stop holding once rail fires or alignment drifts way off
      if (me.cooldowns.laser > 0.35 || Math.abs(leadAngleDiff) > 0.55) {
        this.railChargeTimer = 0;
        input.fire = false;
      }
    } else {
      // Decide whether to start a dramatic Rail-Laser charge at medium/long range
      const canRail =
        this.railCooldownDecision <= 0 &&
        me.cooldowns.laser <= 0 &&
        enemyDist > 330 &&
        enemyDist < 880 &&
        Math.abs(leadAngleDiff) < 0.24 &&
        !imminentBolt;

      if (canRail && this._rand() < 0.07) {
        this.railChargeTimer = WEAPONS.laser.railChargeTime + 0.40;
        this.railCooldownDecision = 2.8 + this._rand() * 2.2;
        input.fire = true;
      } else if (
        !losBlockedByPylon &&
        enemyDist < 840 &&
        Math.abs(leadAngleDiff) < 0.23
      ) {
        // Crisp rapid Twin Hyper-Lasers (pulse edge-trigger cleanly so we don't stall in charge)
        if (me.cooldowns.laser <= 0 && !me.prevFire) {
          input.fire = true;
        }
      }
    }

    return input;
  }
}
