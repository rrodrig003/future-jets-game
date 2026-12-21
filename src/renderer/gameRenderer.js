// Full 2D Stratospheric VFX & Compositor Game Renderer for AETHER VANGUARD / STRATOS DUEL
// Matches Style Key (assets/style-key.jpg) & Kevin Ngo's Chapter 8 real-time normal-map pipeline.
// Integrates WebGLLightingLayer with automatic high-craft procedural Canvas2D sky-citadel fallback.

import {
  ARENA_W,
  ARENA_H,
  JET_CONFIG,
  WEAPONS,
  POWERUP_TYPES,
  PLAYER_THEMES,
  ROUND_DURATION,
} from '../shared/constants.js';
import {
  PYLON_DEFS,
  BARRIER_DEFS,
  POWERUP_PADS,
  DECK_RINGS,
} from '../shared/arenaPlan.js';
import { WebGLLightingLayer, MAX_DYNAMIC_LIGHTS } from './webglLighting.js';

const TAU = Math.PI * 2;
const PARTICLE_POOL_SIZE = 720;
const MAX_SCORCHES = 48;
const MAX_TRAIL_POINTS = 28;
const MAX_POPUPS = 32;

function clamp(v, min, max) {
  return v < min ? min : v > max ? max : v;
}

function lerp(a, b, t) {
  return a + (b - a) * t;
}

function angleDiff(a, b) {
  let d = (b - a + Math.PI) % TAU;
  if (d < 0) d += TAU;
  return d - Math.PI;
}

function hexToRgb(hex) {
  if (!hex || typeof hex !== 'string') return { r: 0, g: 0.94, b: 1 };
  let s = hex.trim();
  if (s[0] === '#') s = s.slice(1);
  if (s.length === 3) {
    return {
      r: parseInt(s[0] + s[0], 16) / 255,
      g: parseInt(s[1] + s[1], 16) / 255,
      b: parseInt(s[2] + s[2], 16) / 255,
    };
  }
  return {
    r: parseInt(s.slice(0, 2), 16) / 255,
    g: parseInt(s.slice(2, 4), 16) / 255,
    b: parseInt(s.slice(4, 6), 16) / 255,
  };
}

function rgbStr(r, g, b, a = 1) {
  return `rgba(${Math.round(r * 255)},${Math.round(g * 255)},${Math.round(b * 255)},${a})`;
}

// ============================================================================
// Procedural Style-Key Jet Sprite Generators (pointing UP, -PI/2)
// Used seamlessly while PNGs load or if sprites are unavailable
// ============================================================================
function createInterceptorFallbackCanvas() {
  const size = 256;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d');
  if (!ctx) return c;

  ctx.translate(size * 0.5, size * 0.5);
  ctx.scale(1.06, 1.06);

  // Drop shadow for crisp separation over dark citadel
  ctx.save();
  ctx.shadowColor = 'rgba(0, 240, 255, 0.35)';
  ctx.shadowBlur = 12;

  // Rear stabilizers (ivory + cyan tips)
  for (const dir of [-1, 1]) {
    ctx.beginPath();
    ctx.moveTo(dir * 12, 42);
    ctx.lineTo(dir * 46, 72);
    ctx.lineTo(dir * 42, 82);
    ctx.lineTo(dir * 14, 68);
    ctx.closePath();
    ctx.fillStyle = '#D9E8F6';
    ctx.fill();
    ctx.strokeStyle = '#102B4C';
    ctx.lineWidth = 2.2;
    ctx.stroke();

    // Cyan trim edge on tailfin
    ctx.beginPath();
    ctx.moveTo(dir * 16, 48);
    ctx.lineTo(dir * 44, 72);
    ctx.strokeStyle = '#00F0FF';
    ctx.lineWidth = 3;
    ctx.stroke();
  }

  // Forward-swept stealth wings (signature Interceptor silhouette)
  for (const dir of [-1, 1]) {
    ctx.beginPath();
    ctx.moveTo(dir * 15, -6);
    ctx.lineTo(dir * 32, 16);
    ctx.lineTo(dir * 78, -28);
    ctx.lineTo(dir * 86, -24);
    ctx.lineTo(dir * 82, 4);
    ctx.lineTo(dir * 36, 48);
    ctx.lineTo(dir * 16, 44);
    ctx.closePath();

    const wingGrad = ctx.createLinearGradient(dir * 16, 0, dir * 84, -10);
    wingGrad.addColorStop(0, '#FFFFFF');
    wingGrad.addColorStop(0.65, '#DCE9F7');
    wingGrad.addColorStop(1, '#B8D4EE');
    ctx.fillStyle = wingGrad;
    ctx.fill();
    ctx.strokeStyle = '#102B4C';
    ctx.lineWidth = 2.5;
    ctx.stroke();

    // Glowing electric cyan leading-edge strip
    ctx.beginPath();
    ctx.moveTo(dir * 31, 13);
    ctx.lineTo(dir * 77, -26);
    ctx.lineTo(dir * 82, -20);
    ctx.lineTo(dir * 36, 22);
    ctx.closePath();
    ctx.fillStyle = '#00F0FF';
    ctx.fill();

    // Azure panel detail & intake vent
    ctx.beginPath();
    ctx.moveTo(dir * 26, 20);
    ctx.lineTo(dir * 52, 10);
    ctx.lineTo(dir * 46, 30);
    ctx.lineTo(dir * 24, 34);
    ctx.closePath();
    ctx.fillStyle = '#0088FF';
    ctx.globalAlpha = 0.5;
    ctx.fill();
    ctx.globalAlpha = 1;

    // Wingtip forward-mounted laser cannon pod
    ctx.fillStyle = '#102B4C';
    ctx.fillRect(dir > 0 ? 78 : -85, -48, 7, 36);
    ctx.fillStyle = '#00F0FF';
    ctx.fillRect(dir > 0 ? 80 : -83, -52, 3, 12);

    // Mid-wing secondary hardpoint barrel
    ctx.fillStyle = '#102B4C';
    ctx.fillRect(dir > 0 ? 44 : -49, -24, 5, 22);
    ctx.fillStyle = '#8CF9FF';
    ctx.fillRect(dir > 0 ? 45.5 : -47.5, -27, 2, 7);
  }

  // Twin recessed engine nacelles
  for (const dir of [-1, 1]) {
    ctx.beginPath();
    ctx.roundRect(dir * 15 - 8, 22, 16, 56, 5);
    ctx.fillStyle = '#E5F0FA';
    ctx.fill();
    ctx.strokeStyle = '#102B4C';
    ctx.lineWidth = 2.2;
    ctx.stroke();

    // Dark naval nozzle bell + cyan inner glow
    ctx.fillStyle = '#102B4C';
    ctx.fillRect(dir * 15 - 6.5, 72, 13, 12);
    ctx.fillStyle = '#00F0FF';
    ctx.fillRect(dir * 15 - 4.5, 79, 9, 5);
  }

  // Central sculpted ivory fuselage
  ctx.beginPath();
  ctx.moveTo(0, -96);
  ctx.bezierCurveTo(13, -64, 21, -24, 20, 26);
  ctx.lineTo(14, 70);
  ctx.lineTo(0, 62);
  ctx.lineTo(-14, 70);
  ctx.lineTo(-20, 26);
  ctx.bezierCurveTo(-21, -24, -13, -64, 0, -96);
  ctx.closePath();

  const bodyGrad = ctx.createLinearGradient(-20, 0, 20, 0);
  bodyGrad.addColorStop(0, '#C7DDF2');
  bodyGrad.addColorStop(0.5, '#FFFFFF');
  bodyGrad.addColorStop(1, '#C7DDF2');
  ctx.fillStyle = bodyGrad;
  ctx.fill();
  ctx.strokeStyle = '#102B4C';
  ctx.lineWidth = 2.6;
  ctx.stroke();
  ctx.restore();

  // Deep naval sleek glass canopy with cyan rim sheen
  ctx.beginPath();
  ctx.moveTo(0, -68);
  ctx.bezierCurveTo(10, -48, 10, -16, 0, -4);
  ctx.bezierCurveTo(-10, -16, -10, -48, 0, -68);
  ctx.closePath();
  const glassGrad = ctx.createLinearGradient(0, -68, 0, -4);
  glassGrad.addColorStop(0, '#00F0FF');
  glassGrad.addColorStop(0.28, '#102B4C');
  glassGrad.addColorStop(0.78, '#091A32');
  glassGrad.addColorStop(1, '#0088FF');
  ctx.fillStyle = glassGrad;
  ctx.fill();
  ctx.strokeStyle = '#8CF9FF';
  ctx.lineWidth = 1.6;
  ctx.stroke();

  // Canopy specular highlight streak
  ctx.beginPath();
  ctx.moveTo(-2.5, -56);
  ctx.quadraticCurveTo(-5, -36, -2, -16);
  ctx.strokeStyle = 'rgba(255,255,255,0.75)';
  ctx.lineWidth = 2;
  ctx.stroke();

  // Central hex-shield emitter core on spine
  ctx.beginPath();
  ctx.arc(0, 18, 6, 0, TAU);
  ctx.fillStyle = '#00F0FF';
  ctx.fill();
  ctx.strokeStyle = '#102B4C';
  ctx.lineWidth = 1.8;
  ctx.stroke();

  // Dorsal spine line
  ctx.beginPath();
  ctx.moveTo(0, -2);
  ctx.lineTo(0, 56);
  ctx.strokeStyle = '#102B4C';
  ctx.lineWidth = 1.8;
  ctx.stroke();

  return c;
}

function createStrikerFallbackCanvas() {
  const size = 256;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d');
  if (!ctx) return c;

  ctx.translate(size * 0.5, size * 0.5);
  ctx.scale(1.06, 1.06);

  ctx.save();
  ctx.shadowColor = 'rgba(255, 51, 0, 0.42)';
  ctx.shadowBlur = 14;

  // Split-delta aggressive swept wings
  for (const dir of [-1, 1]) {
    ctx.beginPath();
    ctx.moveTo(dir * 16, -24);
    ctx.lineTo(dir * 86, 36);
    ctx.lineTo(dir * 80, 56);
    ctx.lineTo(dir * 42, 48);
    ctx.lineTo(dir * 38, 66);
    ctx.lineTo(dir * 18, 52);
    ctx.closePath();

    const wingGrad = ctx.createLinearGradient(dir * 16, 0, dir * 86, 44);
    wingGrad.addColorStop(0, '#272733');
    wingGrad.addColorStop(0.55, '#15151A');
    wingGrad.addColorStop(1, '#2D222B');
    ctx.fillStyle = wingGrad;
    ctx.fill();
    ctx.strokeStyle = '#0B0B10';
    ctx.lineWidth = 2.6;
    ctx.stroke();

    // Molten crimson/amber glowing wing trim & vent slits
    ctx.beginPath();
    ctx.moveTo(dir * 32, 12);
    ctx.lineTo(dir * 77, 41);
    ctx.lineTo(dir * 72, 48);
    ctx.lineTo(dir * 30, 22);
    ctx.closePath();
    const glowGrad = ctx.createLinearGradient(dir * 30, 12, dir * 77, 45);
    glowGrad.addColorStop(0, '#FF9900');
    glowGrad.addColorStop(1, '#FF3300');
    ctx.fillStyle = glowGrad;
    ctx.fill();

    // Wingtip EMP discharger vane
    ctx.fillStyle = '#1D1D26';
    ctx.fillRect(dir > 0 ? 79 : -86, 20, 7, 34);
    ctx.fillStyle = '#FF3300';
    ctx.fillRect(dir > 0 ? 81 : -84, 15, 3, 12);

    // Aggressive forward mandible prong (split-nose silhouette!)
    ctx.beginPath();
    ctx.moveTo(dir * 6, -42);
    ctx.lineTo(dir * 17, -92);
    ctx.lineTo(dir * 27, -42);
    ctx.lineTo(dir * 22, 24);
    ctx.lineTo(dir * 10, 24);
    ctx.closePath();
    ctx.fillStyle = '#1E1E28';
    ctx.fill();
    ctx.strokeStyle = '#3C3E4F';
    ctx.lineWidth = 1.6;
    ctx.stroke();

    // Molten inner prong accent
    ctx.beginPath();
    ctx.moveTo(dir * 11, -46);
    ctx.lineTo(dir * 16, -82);
    ctx.lineTo(dir * 19, -46);
    ctx.strokeStyle = '#FF5500';
    ctx.lineWidth = 2.4;
    ctx.stroke();
  }

  // Twin heavy plasma afterburner nacelles
  for (const dir of [-1, 1]) {
    ctx.beginPath();
    ctx.roundRect(dir * 15 - 9, 10, 18, 66, 5);
    ctx.fillStyle = '#1B1B24';
    ctx.fill();
    ctx.strokeStyle = '#3D3E52';
    ctx.lineWidth = 2;
    ctx.stroke();

    // Exhaust collar + amber plasma glow
    ctx.fillStyle = '#101016';
    ctx.fillRect(dir * 15 - 7, 70, 14, 14);
    ctx.fillStyle = '#FF9900';
    ctx.fillRect(dir * 15 - 5, 79, 10, 5);
  }

  // Armored obsidian core spine
  ctx.beginPath();
  ctx.moveTo(0, -68);
  ctx.lineTo(19, -24);
  ctx.lineTo(22, 34);
  ctx.lineTo(12, 68);
  ctx.lineTo(0, 58);
  ctx.lineTo(-12, 68);
  ctx.lineTo(-22, 34);
  ctx.lineTo(-19, -24);
  ctx.closePath();
  const hullGrad = ctx.createLinearGradient(-22, 0, 22, 0);
  hullGrad.addColorStop(0, '#13131A');
  hullGrad.addColorStop(0.5, '#2E303E');
  hullGrad.addColorStop(1, '#13131A');
  ctx.fillStyle = hullGrad;
  ctx.fill();
  ctx.strokeStyle = '#09090D';
  ctx.lineWidth = 2.5;
  ctx.stroke();
  ctx.restore();

  // Molten amber-crimson glowing canopy
  ctx.beginPath();
  ctx.moveTo(0, -52);
  ctx.bezierCurveTo(10, -34, 9, -6, 0, 6);
  ctx.bezierCurveTo(-9, -6, -10, -34, 0, -52);
  ctx.closePath();
  const canopyGrad = ctx.createLinearGradient(0, -52, 0, 6);
  canopyGrad.addColorStop(0, '#FFE066');
  canopyGrad.addColorStop(0.38, '#FF9900');
  canopyGrad.addColorStop(0.85, '#FF3300');
  canopyGrad.addColorStop(1, '#7A1100');
  ctx.fillStyle = canopyGrad;
  ctx.fill();
  ctx.strokeStyle = '#FFCC66';
  ctx.lineWidth = 1.5;
  ctx.stroke();

  // Violet EMP core capacitor node on aft spine
  ctx.beginPath();
  ctx.arc(0, 28, 6, 0, TAU);
  ctx.fillStyle = '#9D4EDD';
  ctx.fill();
  ctx.strokeStyle = '#E0AAFF';
  ctx.lineWidth = 1.5;
  ctx.stroke();

  return c;
}

// ============================================================================
// Main GameRenderer
// ============================================================================
export class GameRenderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d', { alpha: false });

    // Responsive viewport metrics
    this.dpr = 1;
    this.cssWidth = ARENA_W;
    this.cssHeight = ARENA_H;
    this.viewScale = 1;
    this.viewOffsetX = 0;
    this.viewOffsetY = 0;

    // WebGL2 real-time normal-mapped arena lighting layer
    this.lighting = new WebGLLightingLayer({
      width: ARENA_W,
      height: ARENA_H,
      diffuseUrl: 'assets/arena-diffuse.png',
      normalUrl: 'assets/arena-normal.png',
    });

    // Jet sprites (pointing UP -PI/2) + Style-Key procedural fallbacks
    this.jetFallbacks = [
      createInterceptorFallbackCanvas(),
      createStrikerFallbackCanvas(),
    ];
    this.jetSprites = [null, null];
    this.jetSpritesReady = [false, false];
    this._loadJetSprite(0, 'assets/jet-p1.png');
    this._loadJetSprite(1, 'assets/jet-p2.png');

    // Internal renderer clock & dynamic atmosphere state
    this.time = 0;
    this.stormFlash = 0;
    this.stormFlashPos = { x: ARENA_W * 0.5, y: ARENA_H * 0.25 };
    this.nextLightningTimer = 3.2;
    this.ambientLightningArc = null;

    // Camera state: trauma shake + KO slow-mo zoom
    this.shakeTrauma = 0;
    this.shakeX = 0;
    this.shakeY = 0;
    this.shakeRot = 0;
    this.cameraZoom = 1;
    this.cameraFocusX = ARENA_W * 0.5;
    this.cameraFocusY = ARENA_H * 0.5;

    // Parallax backdrop static data
    this.stars = this._createStars(95);
    this.cloudLayers = this._createCloudLayers();

    // Per-jet visual smoothing (banking roll & twin ribbon contrails)
    this.jetVisuals = [
      this._createJetVisualState(),
      this._createJetVisualState(),
    ];

    // Persistent battle scorch decals
    this.scorches = [];

    // Pooled particles (zero GC churn)
    this.particles = [];
    for (let i = 0; i < PARTICLE_POOL_SIZE; i++) {
      this.particles.push({
        active: false,
        kind: 'spark',
        x: 0,
        y: 0,
        vx: 0,
        vy: 0,
        size: 3,
        sizeEnd: 0,
        life: 0,
        maxLife: 1,
        color: '#00F0FF',
        rot: 0,
        vrot: 0,
        drag: 0.94,
        alpha: 1,
      });
    }
    this.particleCursor = 0;

    // Transient light flashes from explosions / impacts / rail shots
    this.transientLights = [];

    // Floating combat popups
    this.popups = [];

    // State-diff & event deduplication trackers
    this._seenEventIds = new Set();
    this._lastEventTick = -1;
    this._prevRound = null;
    this._prevRoundTime = ROUND_DURATION;
    this._prevJetHp = [JET_CONFIG.maxHp, JET_CONFIG.maxHp];
    this._prevJetShield = [JET_CONFIG.maxShield, JET_CONFIG.maxShield];
    this._prevJetAlive = [true, true];
    this._prevJetStreak = [0, 0];
    this._prevBarrierAlive = BARRIER_DEFS.map(() => true);
    this._prevRailCount = 0;
    this._prevEmpCount = 0;
    this._prevSonicCount = 0;

    // Pre-allocated light array passed to WebGLLightingLayer
    this._frameLights = [];

    // Responsive sizing & observer
    this.resize();
    if (typeof ResizeObserver !== 'undefined' && this.canvas.parentElement) {
      this._resizeObserver = new ResizeObserver(() => this.resize());
      this._resizeObserver.observe(this.canvas.parentElement);
    }
    if (typeof window !== 'undefined') {
      this._onWindowResize = () => this.resize();
      window.addEventListener('resize', this._onWindowResize);
    }
  }

  _createJetVisualState() {
    return {
      bank: 0,
      prevAngle: 0,
      initialized: false,
      trailLeft: [],
      trailRight: [],
      trailCenter: [],
    };
  }

  _loadJetSprite(index, url) {
    if (typeof Image === 'undefined') return;
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      if (img.naturalWidth > 0 && img.naturalHeight > 0) {
        this.jetSprites[index] = img;
        this.jetSpritesReady[index] = true;
      }
    };
    img.onerror = () => {
      this.jetSpritesReady[index] = false;
    };
    img.src = url;
  }

  _createStars(count) {
    const stars = [];
    for (let i = 0; i < count; i++) {
      stars.push({
        x: Math.random() * ARENA_W,
        y: Math.random() * ARENA_H,
        r: 0.7 + Math.random() * 1.6,
        phase: Math.random() * TAU,
        speed: 1.2 + Math.random() * 2.4,
        tint: i % 5 === 0 ? '#8CF9FF' : i % 7 === 0 ? '#D8B4FE' : '#FFFFFF',
      });
    }
    return stars;
  }

  _createCloudLayers() {
    const layers = [
      { speedX: 11, speedY: 2.5, parallax: 0.02, alpha: 0.24, count: 10, minR: 160, maxR: 320, hue: '24, 24, 62' },
      { speedX: 22, speedY: 4.0, parallax: 0.045, alpha: 0.20, count: 9, minR: 120, maxR: 250, hue: '40, 28, 86' },
      { speedX: 38, speedY: 6.5, parallax: 0.08, alpha: 0.14, count: 7, minR: 95, maxR: 195, hue: '58, 34, 108' },
    ];
    for (const layer of layers) {
      layer.puffs = [];
      for (let i = 0; i < layer.count; i++) {
        layer.puffs.push({
          x: Math.random() * (ARENA_W + 600) - 300,
          y: Math.random() * (ARENA_H + 300) - 150,
          rx: layer.minR + Math.random() * (layer.maxR - layer.minR),
          ry: (layer.minR + Math.random() * (layer.maxR - layer.minR)) * (0.48 + Math.random() * 0.24),
          phase: Math.random() * TAU,
        });
      }
    }
    return layers;
  }

  resize() {
    if (!this.canvas) return;
    const rect = this.canvas.getBoundingClientRect();
    const cssW = Math.max(1, Math.round(rect.width || this.canvas.clientWidth || ARENA_W));
    const cssH = Math.max(1, Math.round(rect.height || this.canvas.clientHeight || ARENA_H));
    const dpr = clamp(typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1, 1, 2);

    const targetW = Math.round(cssW * dpr);
    const targetH = Math.round(cssH * dpr);

    if (
      this.canvas.width !== targetW ||
      this.canvas.height !== targetH ||
      this.cssWidth !== cssW ||
      this.cssHeight !== cssH ||
      this.dpr !== dpr
    ) {
      this.canvas.width = targetW;
      this.canvas.height = targetH;
      this.cssWidth = cssW;
      this.cssHeight = cssH;
      this.dpr = dpr;
    }

    // Fit 1600x1000 cleanly inside canvas while maintaining exact 16:10 aspect ratio
    const scale = Math.min(cssW / ARENA_W, cssH / ARENA_H);
    this.viewScale = scale;
    this.viewOffsetX = (cssW - ARENA_W * scale) * 0.5;
    this.viewOffsetY = (cssH - ARENA_H * scale) * 0.5;
  }

  /**
   * Convert pointer client coordinates to exact arena coordinates [0..1600, 0..1000]
   */
  screenToArena(clientX, clientY) {
    const rect = this.canvas.getBoundingClientRect();
    const localX = clientX - rect.left;
    const localY = clientY - rect.top;
    const scale = this.viewScale || 1;
    const ax = (localX - this.viewOffsetX) / scale;
    const ay = (localY - this.viewOffsetY) / scale;
    return {
      x: clamp(ax, 0, ARENA_W),
      y: clamp(ay, 0, ARENA_H),
    };
  }

  // ============================================================================
  // Public VFX Helpers (also triggered internally by state diffs & events)
  // ============================================================================
  triggerShake(amount = 0.35) {
    this.shakeTrauma = clamp(this.shakeTrauma + amount, 0, 1.25);
  }

  addScorch(x, y, radius = 34, tint = '#120b1f') {
    this.scorches.push({
      x,
      y,
      radius,
      tint,
      alpha: 0.72,
      rot: Math.random() * TAU,
    });
    if (this.scorches.length > MAX_SCORCHES) {
      this.scorches.shift();
    }
  }

  spawnPopup(x, y, text, color = '#00F0FF', scale = 1) {
    if (!text) return;
    this.popups.push({
      x,
      y,
      vy: -56,
      text: String(text),
      color,
      scale,
      life: 0,
      maxLife: 1.15,
    });
    if (this.popups.length > MAX_POPUPS) {
      this.popups.shift();
    }
  }

  spawnTransientLight(x, y, color, radius = 260, intensity = 1.6, duration = 0.35, z = 80) {
    const rgb = hexToRgb(color);
    this.transientLights.push({
      x,
      y,
      z,
      r: rgb.r,
      g: rgb.g,
      b: rgb.b,
      radius,
      intensity,
      life: duration,
      maxLife: duration,
    });
  }

  spawnParticle(cfg) {
    const p = this.particles[this.particleCursor];
    this.particleCursor = (this.particleCursor + 1) % PARTICLE_POOL_SIZE;
    p.active = true;
    p.kind = cfg.kind || 'spark';
    p.x = cfg.x || 0;
    p.y = cfg.y || 0;
    p.vx = cfg.vx || 0;
    p.vy = cfg.vy || 0;
    p.size = cfg.size ?? 4;
    p.sizeEnd = cfg.sizeEnd ?? 0;
    p.life = 0;
    p.maxLife = cfg.maxLife ?? 0.5;
    p.color = cfg.color || '#00F0FF';
    p.rot = cfg.rot ?? Math.random() * TAU;
    p.vrot = cfg.vrot ?? (Math.random() - 0.5) * 9;
    p.drag = cfg.drag ?? 0.94;
    p.alpha = cfg.alpha ?? 1;
  }

  spawnHitSparks(x, y, color = '#00F0FF', count = 14, speed = 340) {
    for (let i = 0; i < count; i++) {
      const a = Math.random() * TAU;
      const sp = (0.35 + Math.random() * 0.85) * speed;
      this.spawnParticle({
        kind: i % 3 === 0 ? 'ember' : 'spark',
        x,
        y,
        vx: Math.cos(a) * sp,
        vy: Math.sin(a) * sp,
        size: 2.5 + Math.random() * 3.5,
        sizeEnd: 0.2,
        maxLife: 0.22 + Math.random() * 0.28,
        color: i % 4 === 0 ? '#FFFFFF' : color,
        drag: 0.91,
      });
    }
    this.spawnTransientLight(x, y, color, 180, 1.35, 0.16, 65);
  }

  spawnBarrierShatter(x, y, w, h, color = '#00F0FF') {
    this.addScorch(x, y, Math.max(w, h) * 0.36, '#08182e');
    this.spawnTransientLight(x, y, color, 320, 2.0, 0.35, 85);
    this.triggerShake(0.32);

    const count = 28;
    for (let i = 0; i < count; i++) {
      const ox = (Math.random() - 0.5) * w;
      const oy = (Math.random() - 0.5) * h;
      const a = Math.atan2(oy, ox) + (Math.random() - 0.5) * 1.1;
      const sp = 120 + Math.random() * 340;
      this.spawnParticle({
        kind: i % 3 === 0 ? 'spark' : 'shard',
        x: x + ox,
        y: y + oy,
        vx: Math.cos(a) * sp,
        vy: Math.sin(a) * sp,
        size: 5 + Math.random() * 7,
        sizeEnd: 1,
        maxLife: 0.45 + Math.random() * 0.45,
        color: i % 4 === 0 ? '#FFFFFF' : color,
        drag: 0.94,
      });
    }
    this.spawnParticle({
      kind: 'ring',
      x,
      y,
      size: 16,
      sizeEnd: Math.max(w, h) * 0.85,
      maxLife: 0.34,
      color,
    });
  }

  spawnExplosion(x, y, color = '#FF6B3D', scale = 1) {
    this.addScorch(x, y, 48 * scale, '#120816');
    this.spawnTransientLight(x, y, color, 460 * scale, 2.8 * scale, 0.58, 100);
    this.spawnTransientLight(x, y, '#FFFFFF', 240 * scale, 2.4 * scale, 0.22, 90);
    this.triggerShake(0.55 * scale);

    // Expanding shock rings
    this.spawnParticle({
      kind: 'ring',
      x,
      y,
      size: 12 * scale,
      sizeEnd: 155 * scale,
      maxLife: 0.42,
      color: '#FFFFFF',
    });
    this.spawnParticle({
      kind: 'ring',
      x,
      y,
      size: 18 * scale,
      sizeEnd: 225 * scale,
      maxLife: 0.62,
      color,
    });

    // Dark plasma smoke puffs
    const smokeCount = Math.round(14 * scale);
    for (let i = 0; i < smokeCount; i++) {
      const a = Math.random() * TAU;
      const sp = (40 + Math.random() * 140) * scale;
      this.spawnParticle({
        kind: 'smoke',
        x: x + (Math.random() - 0.5) * 18,
        y: y + (Math.random() - 0.5) * 18,
        vx: Math.cos(a) * sp,
        vy: Math.sin(a) * sp,
        size: (18 + Math.random() * 24) * scale,
        sizeEnd: (48 + Math.random() * 34) * scale,
        maxLife: 0.55 + Math.random() * 0.45,
        color: '#1b102c',
        drag: 0.92,
        alpha: 0.55,
      });
    }

    // Fiery embers, sparks & hull shards
    const sparkCount = Math.round(52 * scale);
    for (let i = 0; i < sparkCount; i++) {
      const a = Math.random() * TAU;
      const sp = (110 + Math.random() * 520) * scale;
      const kind = i % 5 === 0 ? 'shard' : i % 2 === 0 ? 'spark' : 'ember';
      this.spawnParticle({
        kind,
        x,
        y,
        vx: Math.cos(a) * sp,
        vy: Math.sin(a) * sp,
        size: (kind === 'shard' ? 6 : 3.2) + Math.random() * 4.5,
        sizeEnd: 0.3,
        maxLife: 0.32 + Math.random() * 0.56,
        color: i % 4 === 0 ? '#FFFFFF' : i % 3 === 0 ? '#FFE066' : color,
        drag: kind === 'spark' ? 0.92 : 0.95,
      });
    }
  }

  resetRoundEffects() {
    this.scorches.length = 0;
    this.popups.length = 0;
    this.transientLights.length = 0;
    this.cameraZoom = 1;
    this.cameraFocusX = ARENA_W * 0.5;
    this.cameraFocusY = ARENA_H * 0.5;
    for (const jv of this.jetVisuals) {
      jv.trailLeft.length = 0;
      jv.trailRight.length = 0;
      jv.trailCenter.length = 0;
      jv.bank = 0;
      jv.initialized = false;
    }
    this._seenEventIds.clear();
  }

  // ============================================================================
  // Main Frame Render Entry Point
  // ============================================================================
  render(state, dt = 1 / 60, localPlayerId = 0) {
    if (!this.ctx || !this.canvas) return;

    // Keep canvas sharp if CSS layout changed
    const rect = this.canvas.getBoundingClientRect();
    if (
      Math.abs((rect.width || 0) - this.cssWidth) > 1 ||
      Math.abs((rect.height || 0) - this.cssHeight) > 1
    ) {
      this.resize();
    }

    const safeDt = clamp(Number.isFinite(dt) ? dt : 1 / 60, 0, 0.05);
    this.time += safeDt;

    const jets = state?.jets || state?.players || [];
    const roundTime = state?.roundTimer ?? state?.roundTime ?? ROUND_DURATION;
    const stormIntensity = this._resolveStormIntensity(state, roundTime, jets);

    // Detect round reset & sync state events/diffs into particles, popups & shake
    if (state) {
      this._processStateTransitionsAndEvents(state, jets, roundTime);
    }

    // Update renderer-side simulations (particles, clouds, lightning, shake, KO zoom, contrails)
    this._updateAtmosphere(safeDt, stormIntensity);
    this._updateParticlesAndPopups(safeDt);
    this._updateJetVisuals(jets, safeDt);
    this._updateCamera(state, jets, safeDt);

    // Collect up to 32 prioritized real-time battle point lights
    const lights = this._collectDynamicLights(state, jets, stormIntensity);

    // Begin frame drawing
    const ctx = this.ctx;
    ctx.save();
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);

    // Outer letterbox deep stratosphere fill
    ctx.fillStyle = '#050714';
    ctx.fillRect(0, 0, this.cssWidth, this.cssHeight);

    // Clip to exact 16:10 arena viewport
    ctx.beginPath();
    ctx.rect(
      this.viewOffsetX,
      this.viewOffsetY,
      ARENA_W * this.viewScale,
      ARENA_H * this.viewScale
    );
    ctx.clip();

    // Apply Arena transform + Camera Shake + KO Slow-Mo Zoom
    ctx.translate(this.viewOffsetX, this.viewOffsetY);
    ctx.scale(this.viewScale, this.viewScale);

    ctx.translate(ARENA_W * 0.5 + this.shakeX, ARENA_H * 0.5 + this.shakeY);
    if (Math.abs(this.shakeRot) > 0.0001) ctx.rotate(this.shakeRot);
    ctx.scale(this.cameraZoom, this.cameraZoom);
    ctx.translate(-this.cameraFocusX, -this.cameraFocusY);

    // 1. Deep stratospheric parallax backdrop (sky, stars, aurora, storm clouds, sky flashes)
    this._drawStratosphereBackdrop(ctx, jets, stormIntensity);

    // 2. Arena Orbital Sky-Citadel Surface: WebGL2 Normal-Mapped Pass OR Procedural Fallback
    const litArenaCanvas = this.lighting.render(lights, stormIntensity, this.time);
    if (litArenaCanvas) {
      ctx.drawImage(litArenaCanvas, 0, 0, ARENA_W, ARENA_H);
      // Subtle animated conduit pulse overlay so the painted citadel breathes
      this._drawCitadelAnimatedOverlay(ctx, stormIntensity);
    } else {
      this._drawProceduralSkyCitadel(ctx, lights, stormIntensity);
    }

    // 3. Persistent battle scorch marks & glowing Powerup Drop Pads
    this._drawScorches(ctx, state);
    this._drawPowerupPads(ctx, state);

    // 4. Reactive Energy Relay Pylons & Floating Holographic Energy Barriers
    this._drawPylons(ctx, state, stormIntensity);
    this._drawBarriers(ctx, state);

    // 5. Powerup Pods
    this._drawPowerups(ctx, state);

    // 6. Jet ribbon contrails & thruster plumes
    this._drawJetContrails(ctx, jets);

    // 7. Jets (P1 Interceptor & P2 Striker) with banking, charge glow, aura & forcefields
    this._drawJets(ctx, jets, localPlayerId, state);

    // 8. Combat Weapons & Abilities VFX
    this._drawProjectiles(ctx, state);
    this._drawRailBeams(ctx, state);
    this._drawSonicWaves(ctx, state);
    this._drawEmpWavesAndArcs(ctx, state);

    // 9. Pooled Particles (sparks, shards, embers, shock rings, KO explosions)
    this._drawParticles(ctx);

    // 10. Sudden Death shrinking electric plasma storm boundary
    this._drawSuddenDeathStorm(ctx, state, roundTime);

    // 11. Subtle atmospheric storm mist / lightning sky-flash glaze
    if (this.stormFlash > 0.01) {
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      ctx.fillStyle = `rgba(175, 145, 255, ${this.stormFlash * 0.14})`;
      ctx.fillRect(0, 0, ARENA_W, ARENA_H);
      ctx.restore();
    }

    // 12. Floating Combat Popups ("PERFECT PARRY!", "EMP CHAIN!", "+35 HULL", etc.)
    this._drawPopups(ctx);

    // Subtle KO / Hitstop dramatic vignette
    if (this.cameraZoom > 1.015) {
      const vigStrength = clamp((this.cameraZoom - 1) * 2.2, 0, 0.45);
      const vg = ctx.createRadialGradient(
        this.cameraFocusX,
        this.cameraFocusY,
        ARENA_H * 0.25,
        this.cameraFocusX,
        this.cameraFocusY,
        ARENA_W * 0.65
      );
      vg.addColorStop(0, 'rgba(0,0,0,0)');
      vg.addColorStop(1, `rgba(6, 4, 18, ${vigStrength})`);
      ctx.fillStyle = vg;
      ctx.fillRect(0, 0, ARENA_W, ARENA_H);
    }

    ctx.restore();
  }

  // ============================================================================
  // State Transitions, Events & Automatic Diff VFX
  // ============================================================================
  _resolveStormIntensity(state, roundTime, jets) {
    if (state && typeof state.stormIntensity === 'number') {
      return clamp(state.stormIntensity, 0, 1);
    }
    let intensity = clamp(1 - roundTime / ROUND_DURATION, 0, 1) * 0.55;
    if (roundTime <= 0) intensity = Math.max(intensity, 0.88);
    for (const j of jets) {
      if ((j?.apexTimer ?? 0) > 0 || (j?.streakTier ?? 0) >= 3) {
        intensity = Math.max(intensity, 0.78);
      }
    }
    return clamp(intensity, 0, 1);
  }

  _processStateTransitionsAndEvents(state, jets, roundTime) {
    // Detect round change -> clear decals & contrails
    const currentRound = state.round ?? state.roundNumber ?? 1;
    if (
      (this._prevRound !== null && currentRound !== this._prevRound) ||
      roundTime > this._prevRoundTime + 8
    ) {
      this.resetRoundEffects();
      this._prevJetHp = [JET_CONFIG.maxHp, JET_CONFIG.maxHp];
      this._prevJetShield = [JET_CONFIG.maxShield, JET_CONFIG.maxShield];
      this._prevJetAlive = [true, true];
      this._prevJetStreak = [0, 0];
      this._prevBarrierAlive = BARRIER_DEFS.map(() => true);
    }
    this._prevRound = currentRound;
    this._prevRoundTime = roundTime;

    // Consume explicit simulation events (deduplicated by state.tick or ev.id)
    const events = state.events || state.vfxEvents;
    const simTick = state.tick;
    const shouldProcessEvents =
      Array.isArray(events) &&
      events.length > 0 &&
      (simTick === undefined || simTick !== this._lastEventTick);
    if (shouldProcessEvents) {
      if (simTick !== undefined) this._lastEventTick = simTick;
      for (const ev of events) {
        if (!ev) continue;
        if (ev.id !== undefined && ev.id !== null) {
          if (this._seenEventIds.has(ev.id)) continue;
          this._seenEventIds.add(ev.id);
          if (this._seenEventIds.size > 400) {
            const first = this._seenEventIds.values().next().value;
            this._seenEventIds.delete(first);
          }
        }
        this._handleCombatEvent(ev);
      }
    }

    // Automatic state-diff fallback VFX (so renderer reacts even if an event wasn't emitted)
    for (let i = 0; i < Math.min(2, jets.length); i++) {
      const jet = jets[i];
      if (!jet) continue;
      const theme = PLAYER_THEMES[jet.id ?? i] || PLAYER_THEMES[i];
      const hp = jet.hp ?? JET_CONFIG.maxHp;
      const shield = jet.shield ?? JET_CONFIG.maxShield;
      const alive = jet.alive !== undefined ? jet.alive : hp > 0;
      const streak = jet.streak ?? 0;

      // Shield damage sparks
      if (shield < this._prevJetShield[i] - 3) {
        this.spawnHitSparks(jet.x, jet.y, '#00F0FF', 10, 290);
        this.triggerShake(0.12);
      }
      // Hull damage sparks
      if (hp < this._prevJetHp[i] - 2 && alive) {
        const dmg = Math.round(this._prevJetHp[i] - hp);
        this.spawnHitSparks(jet.x, jet.y, theme.primary, 16, 360);
        this.triggerShake(clamp(dmg * 0.014, 0.14, 0.42));
      }
      // Heal popup
      if (hp > this._prevJetHp[i] + 10) {
        const healed = Math.round(hp - this._prevJetHp[i]);
        this.spawnPopup(jet.x, jet.y - 36, `+${healed} HULL`, '#3dff9a', 1.05);
        this.spawnHitSparks(jet.x, jet.y, '#3dff9a', 16, 220);
      }
      // KO Megaburst!
      if (this._prevJetAlive[i] && !alive) {
        this.spawnExplosion(jet.x, jet.y, theme.primary, 1.65);
        this.spawnPopup(jet.x, jet.y - 42, 'K.O.!', '#FFE066', 1.45);
        this.cameraFocusX = jet.x;
        this.cameraFocusY = jet.y;
      }
      // Streak tier popups
      if (streak > this._prevJetStreak[i]) {
        if (streak === 3) {
          this.spawnPopup(jet.x, jet.y - 52, 'OVERCHARGE I!', '#38f9ff', 1.15);
          this.spawnTransientLight(jet.x, jet.y, '#38f9ff', 320, 2.0, 0.4);
        } else if (streak === 5) {
          this.spawnPopup(jet.x, jet.y - 52, 'PRISM SURGE II!', '#ffb84d', 1.22);
          this.spawnTransientLight(jet.x, jet.y, '#ffb84d', 360, 2.2, 0.45);
        } else if (streak === 8) {
          this.spawnPopup(jet.x, jet.y - 58, 'APEX OVERDRIVE!', '#ff3b7f', 1.38);
          this.spawnTransientLight(jet.x, jet.y, '#ff3b7f', 460, 2.8, 0.65);
          this.triggerShake(0.45);
        }
      }

      this._prevJetHp[i] = hp;
      this._prevJetShield[i] = shield;
      this._prevJetAlive[i] = alive;
      this._prevJetStreak[i] = streak;
    }

    // Barrier shatter detection
    const barriers = state.barriers || [];
    for (let i = 0; i < barriers.length; i++) {
      const b = barriers[i];
      const def = BARRIER_DEFS[i] || b;
      const alive =
        b.active !== undefined ? b.active : b.alive !== undefined ? b.alive : (b.hp ?? 1) > 0;
      if (this._prevBarrierAlive[i] && !alive) {
        this.spawnBarrierShatter(b.x ?? def.x, b.y ?? def.y, b.w ?? def.w, b.h ?? def.h, '#00F0FF');
      }
      this._prevBarrierAlive[i] = alive;
    }

    // New rail / EMP / sonic pulse shake feedback
    const rails = state.railBeams || state.rails || state.beams || [];
    if (rails.length > this._prevRailCount) {
      this.triggerShake(0.36);
      const newest = rails[rails.length - 1];
      if (newest) {
        const end = this._resolveRailEndpoints(newest);
        this.addScorch(end.x2, end.y2, 26, '#10142a');
        this.spawnHitSparks(end.x2, end.y2, newest.color || '#8CF9FF', 18, 420);
      }
    }
    this._prevRailCount = rails.length;

    const emps = state.empWaves || state.emps || state.empRings || [];
    if (emps.length > this._prevEmpCount) {
      this.triggerShake(0.3);
    }
    this._prevEmpCount = emps.length;

    const sonics = state.sonicWaves || state.sonics || [];
    if (sonics.length > this._prevSonicCount) {
      this.triggerShake(0.24);
    }
    this._prevSonicCount = sonics.length;
  }

  _handleCombatEvent(ev) {
    const type = String(ev.type || '').toUpperCase();
    const x = ev.x ?? ARENA_W * 0.5;
    const y = ev.y ?? ARENA_H * 0.5;
    const theme = PLAYER_THEMES[ev.owner ?? ev.ownerId ?? ev.jetId ?? ev.playerId ?? 0] || PLAYER_THEMES[0];

    switch (type) {
      case 'PARRY':
      case 'PERFECT_PARRY':
      case 'PARRY_REFLECT':
        this.spawnPopup(x, y - 40, ev.text || 'PERFECT PARRY!', '#FFE066', 1.25);
        this.spawnHitSparks(x, y, '#FFE066', 24, 460);
        this.spawnParticle({ kind: 'ring', x, y, size: 22, sizeEnd: 145, maxLife: 0.36, color: '#8CF9FF' });
        this.spawnTransientLight(x, y, '#FFE066', 360, 2.5, 0.32, 95);
        this.triggerShake(0.35);
        break;
      case 'SHIELD_BLOCK':
        this.spawnHitSparks(x, y, '#8CF9FF', 14, 300);
        this.spawnParticle({ kind: 'shard', x, y, vx: (Math.random() - 0.5) * 180, vy: (Math.random() - 0.5) * 180, size: 6, maxLife: 0.35, color: '#00F0FF' });
        this.triggerShake(0.1);
        break;
      case 'EMP_CHAIN':
      case 'PYLON_EMP':
        this.spawnPopup(x, y - 34, ev.text || 'EMP CHAIN!', '#C77DFF', 1.15);
        this.spawnHitSparks(x, y, '#C77DFF', 18, 380);
        this.spawnTransientLight(x, y, '#9D4EDD', 340, 2.2, 0.35, 90);
        this.triggerShake(0.26);
        break;
      case 'EMP_CAST':
      case 'EMP_HIT':
      case 'EMP_BLAST':
        this.spawnHitSparks(x, y, '#B967FF', 20, 400);
        this.spawnTransientLight(x, y, '#7B2CBF', 340, 2.2, 0.38, 95);
        this.triggerShake(0.28);
        break;
      case 'SONIC_CAST':
        this.spawnTransientLight(x, y, '#FF9900', 280, 1.8, 0.28, 85);
        this.triggerShake(0.2);
        break;
      case 'SONIC_CLEAR':
        this.spawnHitSparks(x, y, '#FFE066', 10, 280);
        break;
      case 'SONIC_HIT':
      case 'PYLON_RESONATE':
      case 'PYLON_SONIC':
        this.spawnPopup(x, y - 34, ev.text || (type === 'SONIC_HIT' ? 'SONIC BLAST!' : 'RESONANCE!'), '#FFE066', 1.08);
        this.spawnParticle({ kind: 'ring', x, y, size: 18, sizeEnd: 170, maxLife: 0.4, color: '#FF9900' });
        this.spawnTransientLight(x, y, '#FF9900', 320, 2.0, 0.3, 85);
        this.triggerShake(0.24);
        break;
      case 'RAIL_FIRE':
      case 'RAIL_HIT':
        this.spawnHitSparks(x, y, ev.color || theme.rail, 22, 460);
        this.spawnTransientLight(x, y, ev.color || theme.rail, 380, 2.6, 0.35, 90);
        this.triggerShake(0.38);
        if (type === 'RAIL_HIT') {
          this.spawnPopup(x, y - 36, ev.text || 'RAIL PIERCE!', ev.color || theme.rail, 1.18);
        }
        break;
      case 'BARRIER_HIT':
        this.spawnHitSparks(x, y, '#00F0FF', 10, 270);
        break;
      case 'BARRIER_SHATTER':
        this.spawnBarrierShatter(x, y, ev.w || 120, ev.h || 40, ev.color || '#00F0FF');
        break;
      case 'BARRIER_REBUILD':
        this.spawnParticle({ kind: 'ring', x, y, size: 12, sizeEnd: 80, maxLife: 0.35, color: '#00F0FF' });
        break;
      case 'POWERUP_SPAWN':
        this.spawnParticle({ kind: 'ring', x, y, size: 8, sizeEnd: 95, maxLife: 0.45, color: ev.color || '#3dff9a' });
        this.spawnTransientLight(x, y, ev.color || '#3dff9a', 260, 1.8, 0.35, 80);
        break;
      case 'POWERUP':
      case 'POWERUP_PICKUP': {
        const meta = POWERUP_TYPES[ev.powerupType || ev.powerup || ev.kind] || {};
        const col = ev.color || meta.color || '#3dff9a';
        const label = ev.text || ev.label || meta.label || 'POWERUP!';
        this.spawnPopup(x, y - 40, label, col, 1.15);
        this.spawnHitSparks(x, y, col, 22, 320);
        this.spawnParticle({ kind: 'ring', x, y, size: 14, sizeEnd: 120, maxLife: 0.38, color: col });
        this.spawnTransientLight(x, y, col, 300, 2.1, 0.35, 85);
        break;
      }
      case 'STREAK':
      case 'STREAK_TIER':
        if (ev.text || ev.name) {
          this.spawnPopup(x, y - 50, ev.text || ev.name, ev.color || '#38f9ff', 1.25);
        }
        this.spawnTransientLight(x, y, ev.color || '#38f9ff', 360, 2.2, 0.45, 95);
        break;
      case 'STORM_LIGHTNING':
        this.stormFlash = Math.max(this.stormFlash, 0.72);
        this.stormFlashPos.x = x;
        this.stormFlashPos.y = y;
        this.spawnHitSparks(x, y, '#C77DFF', 18, 360);
        this.spawnTransientLight(x, y, '#C77DFF', 420, 2.4, 0.35, 110);
        this.triggerShake(0.22);
        break;
      case 'SUDDEN_DEATH':
        this.spawnPopup(ARENA_W * 0.5, ARENA_H * 0.36, 'SUDDEN DEATH STORM!', '#FF3B5C', 1.45);
        this.triggerShake(0.45);
        break;
      case 'DASH':
        this.spawnHitSparks(x, y, ev.color || theme.thruster, 12, 260);
        this.spawnParticle({ kind: 'ring', x, y, size: 10, sizeEnd: 74, maxLife: 0.24, color: ev.color || theme.primary });
        break;
      case 'KO':
      case 'JET_KO':
      case 'EXPLOSION':
        this.spawnExplosion(x, y, ev.color || theme.primary, type === 'EXPLOSION' ? 1.0 : 1.65);
        break;
      case 'HIT':
      case 'JET_HIT':
      case 'LASER_HIT':
      case 'BOLT_IMPACT':
      case 'WALL_BOUNCE':
        this.spawnHitSparks(x, y, ev.color || theme.primary, type === 'WALL_BOUNCE' ? 8 : 12, 300);
        if (type === 'HIT' || type === 'JET_HIT') this.triggerShake(0.14);
        break;
      default:
        if (ev.text) {
          this.spawnPopup(x, y - 30, ev.text, ev.color || '#FFFFFF', 1.0);
        }
        break;
    }
  }

  // ============================================================================
  // Frame Updates: Atmosphere, Particles, Jet Contrails/Banking, Camera
  // ============================================================================
  _updateAtmosphere(dt, stormIntensity) {
    // Drift parallax storm clouds
    const windBoost = 1 + stormIntensity * 1.45;
    for (const layer of this.cloudLayers) {
      for (const puff of layer.puffs) {
        puff.x += layer.speedX * windBoost * dt;
        puff.y += layer.speedY * windBoost * dt;
        if (puff.x - puff.rx > ARENA_W + 240) puff.x = -puff.rx - 200;
        if (puff.y - puff.ry > ARENA_H + 200) puff.y = -puff.ry - 140;
      }
    }

    // Occasional stratospheric ambient lightning flashes (more frequent in storm!)
    this.stormFlash = Math.max(0, this.stormFlash - dt * 2.6);
    if (this.ambientLightningArc) {
      this.ambientLightningArc.life -= dt;
      if (this.ambientLightningArc.life <= 0) this.ambientLightningArc = null;
    }

    this.nextLightningTimer -= dt * (0.65 + stormIntensity * 2.2);
    if (this.nextLightningTimer <= 0) {
      this.nextLightningTimer = 2.4 + Math.random() * 4.5;
      this.stormFlash = 0.45 + stormIntensity * 0.55;
      const sx = 180 + Math.random() * (ARENA_W - 360);
      const sy = 80 + Math.random() * (ARENA_H * 0.55);
      this.stormFlashPos.x = sx;
      this.stormFlashPos.y = sy;
      this.ambientLightningArc = {
        x1: sx + (Math.random() - 0.5) * 240,
        y1: -20,
        x2: sx,
        y2: sy + 140 + Math.random() * 220,
        life: 0.24,
        maxLife: 0.24,
      };
    }
  }

  _updateParticlesAndPopups(dt) {
    for (let i = 0; i < PARTICLE_POOL_SIZE; i++) {
      const p = this.particles[i];
      if (!p.active) continue;
      p.life += dt;
      if (p.life >= p.maxLife) {
        p.active = false;
        continue;
      }
      const damp = Math.pow(p.drag, dt * 60);
      p.vx *= damp;
      p.vy *= damp;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.rot += p.vrot * dt;
    }

    // Transient dynamic lights
    for (let i = this.transientLights.length - 1; i >= 0; i--) {
      const tl = this.transientLights[i];
      tl.life -= dt;
      if (tl.life <= 0) {
        this.transientLights.splice(i, 1);
      }
    }

    // Floating combat popups
    for (let i = this.popups.length - 1; i >= 0; i--) {
      const pop = this.popups[i];
      pop.life += dt;
      pop.y += pop.vy * dt;
      pop.vy *= Math.pow(0.94, dt * 60);
      if (pop.life >= pop.maxLife) {
        this.popups.splice(i, 1);
      }
    }

    // Slowly fade persistent scorch marks
    for (let i = this.scorches.length - 1; i >= 0; i--) {
      this.scorches[i].alpha -= dt * 0.008;
      if (this.scorches[i].alpha <= 0.02) {
        this.scorches.splice(i, 1);
      }
    }
  }

  _updateJetVisuals(jets, dt) {
    for (let i = 0; i < Math.min(2, jets.length); i++) {
      const jet = jets[i];
      const jv = this.jetVisuals[i];
      if (!jet) continue;

      const alive = jet.alive !== undefined ? jet.alive : (jet.hp ?? 1) > 0;
      const angle = jet.angle ?? 0;

      if (!jv.initialized) {
        jv.prevAngle = angle;
        jv.initialized = true;
      }

      // Compute smooth banking roll (prefer simulation jet.bank when available)
      const dAng = angleDiff(jv.prevAngle, angle);
      jv.prevAngle = angle;
      const angVel = dt > 0.0001 ? dAng / dt : 0;
      const targetBank =
        typeof jet.bank === 'number' ? clamp(jet.bank, -1, 1) : clamp(angVel / 4.2, -1, 1);
      jv.bank = lerp(jv.bank, targetBank, clamp(dt * 12, 0, 1));

      if (!alive) {
        if (jv.trailLeft.length > 0) jv.trailLeft.shift();
        if (jv.trailRight.length > 0) jv.trailRight.shift();
        if (jv.trailCenter.length > 0) jv.trailCenter.shift();
        continue;
      }

      // Record smooth ribbon contrail anchor points
      const cos = Math.cos(angle);
      const sin = Math.sin(angle);
      const speed = Math.hypot(jet.vx || 0, jet.vy || 0);
      const dashing = Boolean(jet.dashing || (jet.dashTimer ?? 0) > 0);
      const thrusting = Boolean(jet.thrusting || jet.isThrusting || dashing || speed > 180);

      // Twin engine nozzle offsets behind jet
      const backDist = 24;
      const nozzleSpread = 9 * (1 - Math.abs(jv.bank) * 0.25);
      const wingSpread = 28 * (1 - Math.abs(jv.bank) * 0.22);

      const lx = jet.x - cos * backDist - sin * nozzleSpread;
      const ly = jet.y - sin * backDist + cos * nozzleSpread;
      const rx = jet.x - cos * backDist + sin * nozzleSpread;
      const ry = jet.y - sin * backDist - cos * nozzleSpread;
      const cx = jet.x - cos * (backDist + 4);
      const cy = jet.y - sin * (backDist + 4);

      const intensity = dashing ? 1.5 : thrusting ? 1.0 : 0.45;
      jv.trailLeft.push({ x: lx, y: ly, intensity });
      jv.trailRight.push({ x: rx, y: ry, intensity });
      jv.trailCenter.push({
        x: cx,
        y: cy,
        wx1: jet.x - cos * 6 - sin * wingSpread,
        wy1: jet.y - sin * 6 + cos * wingSpread,
        wx2: jet.x - cos * 6 + sin * wingSpread,
        wy2: jet.y - sin * 6 - cos * wingSpread,
        intensity,
      });

      while (jv.trailLeft.length > MAX_TRAIL_POINTS) jv.trailLeft.shift();
      while (jv.trailRight.length > MAX_TRAIL_POINTS) jv.trailRight.shift();
      while (jv.trailCenter.length > MAX_TRAIL_POINTS) jv.trailCenter.shift();

      // Emit fiery overdrive / dash sparks in wake
      const apex = Boolean(
        jet.apexActive || (jet.apexTimer ?? 0) > 0 || (jet.overdriveTier ?? jet.streakTier ?? 0) >= 3
      );
      if ((dashing || apex) && Math.random() < (dashing ? 0.85 : 0.45)) {
        const theme = PLAYER_THEMES[jet.id ?? i] || PLAYER_THEMES[i];
        this.spawnParticle({
          kind: 'ember',
          x: cx + (Math.random() - 0.5) * 14,
          y: cy + (Math.random() - 0.5) * 14,
          vx: -cos * (90 + Math.random() * 140) + (Math.random() - 0.5) * 60,
          vy: -sin * (90 + Math.random() * 140) + (Math.random() - 0.5) * 60,
          size: dashing ? 4.2 : 3.2,
          sizeEnd: 0.2,
          maxLife: 0.24 + Math.random() * 0.2,
          color: apex ? '#ff3b7f' : theme.thruster,
          drag: 0.92,
        });
      }
    }
  }

  _updateCamera(state, jets, dt) {
    // Decay screen shake trauma smoothly
    this.shakeTrauma = Math.max(0, this.shakeTrauma - dt * 1.85);
    const shakeAmt = this.shakeTrauma * this.shakeTrauma;
    this.shakeX = (Math.random() * 2 - 1) * 18 * shakeAmt;
    this.shakeY = (Math.random() * 2 - 1) * 14 * shakeAmt;
    this.shakeRot = (Math.random() * 2 - 1) * 0.012 * shakeAmt;

    // Dramatic subtle zoom toward the KO action during slow-mo / round finish
    const deadJet = jets.find((j) => j && (j.alive === false || (j.hp ?? 1) <= 0));
    const isSlowMo = Boolean(
      deadJet ||
        state?.slowMo ||
        (state?.slowMoFactor !== undefined && state.slowMoFactor < 0.85) ||
        (state?.timeScale !== undefined && state.timeScale < 0.85) ||
        state?.phase === 'KO' ||
        state?.phase === 'ROUND_END'
    );

    if (isSlowMo && deadJet) {
      const targetZoom = 1.2;
      const halfW = ARENA_W / (2 * targetZoom);
      const halfH = ARENA_H / (2 * targetZoom);
      const tx = clamp(deadJet.x, halfW, ARENA_W - halfW);
      const ty = clamp(deadJet.y, halfH, ARENA_H - halfH);
      this.cameraZoom = lerp(this.cameraZoom, targetZoom, clamp(dt * 4.5, 0, 1));
      this.cameraFocusX = lerp(this.cameraFocusX, tx, clamp(dt * 5.0, 0, 1));
      this.cameraFocusY = lerp(this.cameraFocusY, ty, clamp(dt * 5.0, 0, 1));
    } else {
      this.cameraZoom = lerp(this.cameraZoom, 1.0, clamp(dt * 5.5, 0, 1));
      this.cameraFocusX = lerp(this.cameraFocusX, ARENA_W * 0.5, clamp(dt * 5.5, 0, 1));
      this.cameraFocusY = lerp(this.cameraFocusY, ARENA_H * 0.5, clamp(dt * 5.5, 0, 1));
    }
  }

  // ============================================================================
  // Real-Time Dynamic Point Light Collector (up to 32 lights for WebGL2 normal map)
  // ============================================================================
  _collectDynamicLights(state, jets, stormIntensity) {
    const lights = this._frameLights;
    lights.length = 0;

    const pushLight = (x, y, z, r, g, b, intensity, radius) => {
      if (lights.length >= MAX_DYNAMIC_LIGHTS) return;
      lights.push({ x, y, z, r, g, b, intensity, radius });
    };

    // 1. Transient explosion & hit flash lights (highest visual priority)
    for (const tl of this.transientLights) {
      const t = clamp(tl.life / tl.maxLife, 0, 1);
      pushLight(tl.x, tl.y, tl.z, tl.r, tl.g, tl.b, tl.intensity * t, tl.radius * (0.65 + 0.35 * t));
    }

    // 2. Piercing Rail-Laser beams (sample 3 points so the entire beam lights up deck normals!)
    const rails = state?.railBeams || state?.rails || state?.beams || [];
    for (const beam of rails) {
      const ep = this._resolveRailEndpoints(beam);
      const alpha = this._resolveEffectAlpha(beam);
      const col = hexToRgb(beam.color || (PLAYER_THEMES[beam.owner ?? beam.ownerId ?? 0]?.rail || '#00F0FF'));
      for (const f of [0.15, 0.5, 0.85]) {
        pushLight(
          lerp(ep.x1, ep.x2, f),
          lerp(ep.y1, ep.y2, f),
          90,
          col.r,
          col.g,
          col.b,
          2.2 * alpha,
          360
        );
      }
    }

    // 3. EMP shock rings & forked lightning arcs
    const emps = state?.empWaves || state?.emps || state?.empRings || [];
    for (const emp of emps) {
      const alpha = this._resolveEffectAlpha(emp);
      const rad = Math.max(240, (emp.radius || 120) * 1.9);
      pushLight(emp.x, emp.y, 95, 0.65, 0.32, 1.0, 2.3 * alpha, rad);
    }

    // 4. Sonic shockwaves
    const sonics = state?.sonicWaves || state?.sonics || [];
    for (const sw of sonics) {
      const alpha = this._resolveEffectAlpha(sw);
      const dist = (sw.radius || 100) * 0.65;
      const ang = sw.angle || 0;
      const sx = sw.isNova || sw.fullCircle ? sw.x : sw.x + Math.cos(ang) * dist;
      const sy = sw.isNova || sw.fullCircle ? sw.y : sw.y + Math.sin(ang) * dist;
      pushLight(sx, sy, 85, 1.0, 0.72, 0.18, 1.9 * alpha, 320);
    }

    // 5. Jets: thrusters, charging rail glow, Aegis Forcefield, Apex Overdrive aura
    for (let i = 0; i < Math.min(2, jets.length); i++) {
      const jet = jets[i];
      if (!jet) continue;
      const alive = jet.alive !== undefined ? jet.alive : (jet.hp ?? 1) > 0;
      if (!alive) continue;

      const theme = PLAYER_THEMES[jet.id ?? i] || PLAYER_THEMES[i];
      const ang = jet.angle ?? 0;
      const dashing = Boolean(jet.dashing || (jet.dashTimer ?? 0) > 0);
      const thrusting = Boolean(jet.thrusting || jet.isThrusting || dashing);
      const tCol = hexToRgb(theme.thruster);

      // Thruster light behind jet
      pushLight(
        jet.x - Math.cos(ang) * 30,
        jet.y - Math.sin(ang) * 30,
        62,
        tCol.r,
        tCol.g,
        tCol.b,
        dashing ? 2.1 : thrusting ? 1.45 : 0.8,
        dashing ? 340 : thrusting ? 260 : 185
      );

      // Shield / Parry dome glow
      const shieldTimer = jet.shieldActiveTimer ?? jet.shieldTimer ?? (jet.shieldActive ? 0.5 : 0);
      if (shieldTimer > 0 || jet.shieldActive) {
        const parry = Boolean(
          jet.parryActive ||
            (jet.parryTimer ?? 0) > 0 ||
            shieldTimer > WEAPONS.shield.duration - WEAPONS.shield.parryWindow
        );
        pushLight(
          jet.x,
          jet.y,
          85,
          parry ? 1.0 : 0.0,
          parry ? 0.94 : 0.92,
          parry ? 0.55 : 1.0,
          parry ? 2.2 : 1.35,
          parry ? 310 : 240
        );
      }

      // Rail-Laser charge nose glow
      const charge = this._resolveRailCharge(jet);
      if (charge > 0.08) {
        const rCol = hexToRgb(theme.rail);
        pushLight(
          jet.x + Math.cos(ang) * 32,
          jet.y + Math.sin(ang) * 32,
          70,
          rCol.r,
          rCol.g,
          rCol.b,
          charge * 1.9,
          170 + charge * 170
        );
      }
    }

    // 6. Active Hyper-Laser bolts (brightest/most recent up to budget)
    const projectiles = state?.projectiles || state?.lasers || state?.bolts || [];
    for (let i = projectiles.length - 1; i >= 0 && lights.length < MAX_DYNAMIC_LIGHTS - 7; i--) {
      const p = projectiles[i];
      if (!p) continue;
      const isParried = Boolean(p.reflected || p.parried);
      const colHex = isParried
        ? '#FFE066'
        : p.color || (PLAYER_THEMES[p.owner ?? p.ownerId ?? 0]?.primary || '#00F0FF');
      const col = hexToRgb(colHex);
      pushLight(p.x, p.y, 55, col.r, col.g, col.b, isParried ? 1.45 : 1.05, isParried ? 210 : 165);
    }

    // 7. Arena Powerup Pods
    const powerups = state?.powerups || state?.pods || [];
    for (const pod of powerups) {
      if (!pod) continue;
      const meta = POWERUP_TYPES[pod.type] || {};
      const col = hexToRgb(pod.color || meta.color || '#3dff9a');
      pushLight(pod.x, pod.y, 68, col.r, col.g, col.b, 1.2 + 0.25 * Math.sin(this.time * 5), 220);
    }

    // 8. Center Core & Charged Relay Pylons
    const statePylons = state?.pylons || [];
    for (let i = 0; i < PYLON_DEFS.length; i++) {
      const def = PYLON_DEFS[i];
      const sp = statePylons[i] || {};
      const empCharge = sp.empCharge ?? sp.empTimer ?? (sp.charge ?? 0);
      const sonicCharge = sp.sonicCharge ?? sp.sonicTimer ?? (sp.pulseTimer ?? 0);
      const isCore = Boolean(def.isCore);
      if (empCharge > 0.05) {
        pushLight(def.x, def.y, 85, 0.72, 0.34, 1.0, 1.65, 290);
      } else if (sonicCharge > 0.05) {
        pushLight(def.x, def.y, 85, 1.0, 0.78, 0.25, 1.65, 290);
      } else if (isCore) {
        const pulse = 0.75 + 0.25 * Math.sin(this.time * 2.4);
        pushLight(def.x, def.y, 82, 0.35 + stormIntensity * 0.45, 0.78 - stormIntensity * 0.2, 1.0, 0.95 * pulse, 280);
      } else {
        pushLight(def.x, def.y, 70, 0.95, 0.68, 0.28, 0.55, 185);
      }
    }

    // 9. Ambient Storm Lightning sky flash illuminating the whole citadel from above
    if (this.stormFlash > 0.08) {
      pushLight(
        this.stormFlashPos.x,
        this.stormFlashPos.y,
        360,
        0.72,
        0.62,
        1.0,
        this.stormFlash * 1.45,
        980
      );
    }

    return lights;
  }

  // ============================================================================
  // Layer 1: Deep Stratospheric Parallax Backdrop
  // ============================================================================
  _drawStratosphereBackdrop(ctx, jets, stormIntensity) {
    // Camera subtle parallax from jet midpoint
    let midX = ARENA_W * 0.5;
    let midY = ARENA_H * 0.5;
    if (jets.length >= 2 && jets[0] && jets[1]) {
      midX = (jets[0].x + jets[1].x) * 0.5;
      midY = (jets[0].y + jets[1].y) * 0.5;
    }
    const px = midX - ARENA_W * 0.5;
    const py = midY - ARENA_H * 0.5;

    // Sky gradient shifting smoothly from twilight indigo -> electric violet/crimson tempest
    const skyGrad = ctx.createLinearGradient(0, 0, ARENA_W * 0.25, ARENA_H);
    const r0 = Math.round(lerp(7, 20, stormIntensity));
    const g0 = Math.round(lerp(11, 8, stormIntensity));
    const b0 = Math.round(lerp(30, 38, stormIntensity));

    const r1 = Math.round(lerp(17, 44, stormIntensity));
    const g1 = Math.round(lerp(22, 15, stormIntensity));
    const b1 = Math.round(lerp(58, 72, stormIntensity));

    const r2 = Math.round(lerp(27, 62, stormIntensity));
    const g2 = Math.round(lerp(24, 18, stormIntensity));
    const b2 = Math.round(lerp(72, 64, stormIntensity));

    skyGrad.addColorStop(0, `rgb(${r0},${g0},${b0})`);
    skyGrad.addColorStop(0.55, `rgb(${r1},${g1},${b1})`);
    skyGrad.addColorStop(1, `rgb(${r2},${g2},${b2})`);
    ctx.fillStyle = skyGrad;
    ctx.fillRect(0, 0, ARENA_W, ARENA_H);

    // Subtle high-altitude starfield
    ctx.save();
    for (const s of this.stars) {
      const tw = 0.35 + 0.65 * (0.5 + 0.5 * Math.sin(this.time * s.speed + s.phase));
      ctx.globalAlpha = tw * (0.72 - stormIntensity * 0.25);
      ctx.fillStyle = s.tint;
      ctx.beginPath();
      ctx.arc(s.x - px * 0.015, s.y - py * 0.015, s.r, 0, TAU);
      ctx.fill();
    }
    ctx.restore();

    // Flowing Stratospheric Aurora Ribbons
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    for (let band = 0; band < 2; band++) {
      const baseY = band === 0 ? 180 : 790;
      const amp = band === 0 ? 48 : 38;
      ctx.beginPath();
      ctx.moveTo(-40, baseY);
      for (let x = 0; x <= ARENA_W + 40; x += 80) {
        const wave =
          Math.sin(x * 0.0042 + this.time * (0.45 + band * 0.18) + band * 2.1) * amp +
          Math.cos(x * 0.0085 - this.time * 0.32) * (amp * 0.4);
        ctx.lineTo(x, baseY + wave);
      }
      ctx.lineWidth = band === 0 ? 74 : 62;
      const aGrad = ctx.createLinearGradient(0, baseY - 60, ARENA_W, baseY + 60);
      if (band === 0) {
        aGrad.addColorStop(0, 'rgba(0, 240, 255, 0.0)');
        aGrad.addColorStop(0.35, `rgba(0, 240, 255, ${0.075 - stormIntensity * 0.02})`);
        aGrad.addColorStop(0.7, `rgba(123, 44, 191, ${0.095 + stormIntensity * 0.06})`);
        aGrad.addColorStop(1, 'rgba(123, 44, 191, 0.0)');
      } else {
        aGrad.addColorStop(0, 'rgba(123, 44, 191, 0.0)');
        aGrad.addColorStop(0.4, `rgba(157, 78, 221, ${0.08 + stormIntensity * 0.06})`);
        aGrad.addColorStop(0.75, `rgba(255, 51, 0, ${0.03 + stormIntensity * 0.075})`);
        aGrad.addColorStop(1, 'rgba(255, 51, 0, 0.0)');
      }
      ctx.strokeStyle = aGrad;
      ctx.stroke();
    }
    ctx.restore();

    // Multi-layer Parallax Drifting Storm Clouds
    ctx.save();
    for (let li = 0; li < this.cloudLayers.length; li++) {
      const layer = this.cloudLayers[li];
      for (const puff of layer.puffs) {
        const cx = puff.x - px * layer.parallax;
        const cy = puff.y - py * layer.parallax;
        const cg = ctx.createRadialGradient(cx, cy, puff.ry * 0.1, cx, cy, puff.rx);
        const flashBoost = this.stormFlash * (li === 1 ? 0.32 : 0.16);
        cg.addColorStop(0, `rgba(${layer.hue}, ${layer.alpha + flashBoost * 0.45})`);
        cg.addColorStop(0.6, `rgba(${layer.hue}, ${layer.alpha * 0.42})`);
        cg.addColorStop(1, `rgba(${layer.hue}, 0)`);

        ctx.save();
        ctx.translate(cx, cy);
        ctx.scale(1, puff.ry / puff.rx);
        ctx.fillStyle = cg;
        ctx.beginPath();
        ctx.arc(0, 0, puff.rx, 0, TAU);
        ctx.fill();
        ctx.restore();
      }
    }
    ctx.restore();

    // Distant ambient sky lightning fork inside cloud abyss
    if (this.ambientLightningArc) {
      const a = clamp(this.ambientLightningArc.life / this.ambientLightningArc.maxLife, 0, 1);
      this._drawLightningBolt(
        ctx,
        this.ambientLightningArc.x1,
        this.ambientLightningArc.y1,
        this.ambientLightningArc.x2,
        this.ambientLightningArc.y2,
        `rgba(180, 145, 255, ${a * 0.55})`,
        `rgba(240, 235, 255, ${a * 0.7})`,
        2.2,
        28,
        5
      );
    }
  }

  // ============================================================================
  // Layer 2: Procedural Orbital Sky-Citadel Fallback & Animated Citadel Overlay
  // ============================================================================
  _drawCitadelAnimatedOverlay(ctx, stormIntensity) {
    // Subtle rotating orbital conduit glints that layer gracefully over painted arena-diffuse.png
    const cx = ARENA_W * 0.5;
    const cy = ARENA_H * 0.5;
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';

    for (let i = 0; i < DECK_RINGS.length; i++) {
      const ring = DECK_RINGS[i];
      const rot = this.time * (i % 2 === 0 ? 0.16 : -0.24) + i * 1.4;
      ctx.save();
      ctx.translate(ring.x, ring.y);
      ctx.rotate(rot);
      ctx.strokeStyle =
        i === 0
          ? `rgba(0, 240, 255, ${0.12 + stormIntensity * 0.08})`
          : i === 1
          ? `rgba(157, 78, 221, ${0.15 + stormIntensity * 0.12})`
          : 'rgba(255, 195, 75, 0.2)';
      ctx.lineWidth = i === 2 ? 2.5 : 2;
      ctx.setLineDash(i === 0 ? [38, 62] : i === 1 ? [24, 48] : [16, 20]);
      ctx.beginPath();
      ctx.arc(0, 0, ring.r, 0, TAU);
      ctx.stroke();
      ctx.restore();
    }

    // Subtle traveling energy pulses along diagonal pylon conduits
    const tPulse = (this.time * 0.45) % 1;
    for (let i = 0; i < 4; i++) {
      const p = PYLON_DEFS[i];
      const px = lerp(cx, p.x, tPulse);
      const py = lerp(cy, p.y, tPulse);
      const g = ctx.createRadialGradient(px, py, 0, px, py, 20);
      g.addColorStop(0, 'rgba(0, 240, 255, 0.35)');
      g.addColorStop(1, 'rgba(0, 240, 255, 0)');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(px, py, 20, 0, TAU);
      ctx.fill();
    }

    ctx.restore();
  }

  _drawProceduralSkyCitadel(ctx, lights, stormIntensity) {
    const cx = ARENA_W * 0.5;
    const cy = ARENA_H * 0.5;

    ctx.save();

    // Subtle tactical blueprint grid across the airspace
    ctx.strokeStyle = 'rgba(72, 118, 192, 0.075)';
    ctx.lineWidth = 1;
    const gridStep = 80;
    ctx.beginPath();
    for (let x = gridStep; x < ARENA_W; x += gridStep) {
      ctx.moveTo(x, 0);
      ctx.lineTo(x, ARENA_H);
    }
    for (let y = gridStep; y < ARENA_H; y += gridStep) {
      ctx.moveTo(0, y);
      ctx.lineTo(ARENA_W, y);
    }
    ctx.stroke();

    // Outer orbital citadel shadow aura
    const citShadow = ctx.createRadialGradient(cx, cy, 120, cx, cy, 560);
    citShadow.addColorStop(0, 'rgba(8, 10, 24, 0.72)');
    citShadow.addColorStop(0.72, 'rgba(10, 12, 28, 0.45)');
    citShadow.addColorStop(1, 'rgba(10, 12, 28, 0)');
    ctx.fillStyle = citShadow;
    ctx.beginPath();
    ctx.arc(cx, cy, 560, 0, TAU);
    ctx.fill();

    // Structural dark steel radial bridges connecting Center Core to the 4 Corner Pylons
    for (let i = 0; i < 4; i++) {
      const p = PYLON_DEFS[i];
      const ang = Math.atan2(p.y - cy, p.x - cx);
      const len = Math.hypot(p.x - cx, p.y - cy);

      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(ang);

      // Heavy steel truss beam
      const beamGrad = ctx.createLinearGradient(0, -24, 0, 24);
      beamGrad.addColorStop(0, '#14192d');
      beamGrad.addColorStop(0.5, '#27304d');
      beamGrad.addColorStop(1, '#121629');
      ctx.fillStyle = beamGrad;
      ctx.fillRect(42, -20, len - 64, 40);

      // Metallic bevel edges
      ctx.strokeStyle = 'rgba(130, 175, 225, 0.25)';
      ctx.lineWidth = 1.5;
      ctx.strokeRect(42, -20, len - 64, 40);

      // Glowing cyan energy conduit spine inside strut
      ctx.strokeStyle = stormIntensity > 0.6 ? 'rgba(185, 103, 255, 0.65)' : 'rgba(0, 240, 255, 0.55)';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(46, 0);
      ctx.lineTo(len - 28, 0);
      ctx.stroke();

      // Traveling energy packet along conduit
      const pulsePos = 46 + ((this.time * 130 + i * 70) % Math.max(40, len - 80));
      ctx.fillStyle = '#8CF9FF';
      ctx.fillRect(pulsePos, -2.5, 26, 5);

      ctx.restore();
    }

    // Horizontal & vertical orbital ring docking arms connecting barriers & drop pads
    ctx.strokeStyle = '#202843';
    ctx.lineWidth = 16;
    ctx.beginPath();
    ctx.moveTo(310, cy);
    ctx.lineTo(1290, cy);
    ctx.moveTo(cx, 175);
    ctx.lineTo(cx, 825);
    ctx.stroke();

    ctx.strokeStyle = 'rgba(0, 240, 255, 0.22)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(310, cy);
    ctx.lineTo(1290, cy);
    ctx.moveTo(cx, 175);
    ctx.lineTo(cx, 825);
    ctx.stroke();

    // Concentric Orbital Sky-Citadel Rings matching DECK_RINGS (420, 230, 88)
    for (let i = 0; i < DECK_RINGS.length; i++) {
      const ring = DECK_RINGS[i];
      const bandWidth = i === 0 ? 34 : i === 1 ? 26 : 22;

      // Dark metallic structural ring
      ctx.beginPath();
      ctx.arc(ring.x, ring.y, ring.r, 0, TAU);
      ctx.strokeStyle = i === 0 ? '#1b223a' : i === 1 ? '#232b47' : '#2b3354';
      ctx.lineWidth = bandWidth;
      ctx.stroke();

      // Metallic bevel rims
      ctx.beginPath();
      ctx.arc(ring.x, ring.y, ring.r + bandWidth * 0.5, 0, TAU);
      ctx.strokeStyle = 'rgba(140, 190, 240, 0.28)';
      ctx.lineWidth = 1.6;
      ctx.stroke();

      ctx.beginPath();
      ctx.arc(ring.x, ring.y, ring.r - bandWidth * 0.5, 0, TAU);
      ctx.strokeStyle = 'rgba(8, 12, 26, 0.85)';
      ctx.lineWidth = 2;
      ctx.stroke();

      // Glowing segmented energy tracks rotating around each orbital ring
      ctx.save();
      ctx.translate(ring.x, ring.y);
      ctx.rotate(this.time * (i % 2 === 0 ? 0.14 : -0.22));
      ctx.beginPath();
      ctx.arc(0, 0, ring.r, 0, TAU);
      ctx.setLineDash(i === 0 ? [52, 28, 14, 28] : i === 1 ? [36, 24] : [18, 14]);
      ctx.strokeStyle =
        i === 0
          ? 'rgba(0, 240, 255, 0.55)'
          : i === 1
          ? 'rgba(139, 92, 246, 0.62)'
          : 'rgba(255, 175, 64, 0.72)';
      ctx.lineWidth = i === 2 ? 3.5 : 3;
      ctx.stroke();
      ctx.restore();
    }

    // Perimeter P1 (Cyan) & P2 (Crimson) launch wing markers
    this._drawLaunchBayMarker(ctx, 250, cy, '#00F0FF', 1);
    this._drawLaunchBayMarker(ctx, ARENA_W - 250, cy, '#FF3300', -1);

    // Subtle arena perimeter flight-deck boundary border
    ctx.strokeStyle = 'rgba(0, 240, 255, 0.22)';
    ctx.lineWidth = 2;
    ctx.strokeRect(18, 18, ARENA_W - 36, ARENA_H - 36);

    // Canvas2D additive dynamic lighting pass over procedural citadel!
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    for (let i = 0; i < lights.length; i++) {
      const l = lights[i];
      const rad = l.radius || 200;
      const inten = clamp((l.intensity || 1) * 0.22, 0, 0.55);
      if (inten <= 0.01) continue;
      const g = ctx.createRadialGradient(l.x, l.y, 0, l.x, l.y, rad);
      g.addColorStop(0, rgbStr(l.r, l.g, l.b, inten));
      g.addColorStop(0.45, rgbStr(l.r, l.g, l.b, inten * 0.36));
      g.addColorStop(1, rgbStr(l.r, l.g, l.b, 0));
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(l.x, l.y, rad, 0, TAU);
      ctx.fill();
    }
    ctx.restore();

    ctx.restore();
  }

  _drawLaunchBayMarker(ctx, x, y, color, dir) {
    ctx.save();
    ctx.translate(x, y);
    ctx.strokeStyle = color;
    ctx.globalAlpha = 0.26;
    ctx.lineWidth = 2;
    for (let i = -1; i <= 1; i++) {
      const ox = i * 24 * dir;
      ctx.beginPath();
      ctx.moveTo(ox - 12 * dir, -24);
      ctx.lineTo(ox + 10 * dir, 0);
      ctx.lineTo(ox - 12 * dir, 24);
      ctx.stroke();
    }
    ctx.restore();
  }

  // ============================================================================
  // Layer 3: Battle Scorches & Powerup Drop Pads
  // ============================================================================
  _drawScorches(ctx, state) {
    const simScars = state?.scars || [];
    if (this.scorches.length === 0 && simScars.length === 0) return;
    ctx.save();
    const drawList = [this.scorches, simScars];
    for (const list of drawList) {
      for (const sc of list) {
        if (!sc) continue;
        const rad = sc.radius || 32;
        const alpha = sc.alpha ?? 0.65;
        ctx.save();
        ctx.translate(sc.x, sc.y);
        ctx.rotate(sc.rot ?? sc.angle ?? 0);
        const g = ctx.createRadialGradient(0, 0, rad * 0.12, 0, 0, rad);
        g.addColorStop(0, `rgba(6, 4, 12, ${alpha})`);
        g.addColorStop(0.55, `rgba(22, 12, 32, ${alpha * 0.55})`);
        g.addColorStop(1, 'rgba(6, 4, 12, 0)');
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.ellipse(0, 0, rad, rad * (sc.kind === 'rail' ? 0.35 : 0.78), 0, 0, TAU);
        ctx.fill();
        ctx.restore();
      }
    }
    ctx.restore();
  }

  _drawPowerupPads(ctx, state) {
    const powerups = state?.powerups || state?.pods || [];
    for (const pad of POWERUP_PADS) {
      const hasPod = powerups.some((p) => p && Math.hypot(p.x - pad.x, p.y - pad.y) < pad.radius + 26);
      const pulse = 0.5 + 0.5 * Math.sin(this.time * (hasPod ? 6 : 2.2) + pad.x * 0.01);

      ctx.save();
      ctx.translate(pad.x, pad.y);

      // Recessed dark socket
      ctx.beginPath();
      ctx.arc(0, 0, pad.radius, 0, TAU);
      ctx.fillStyle = 'rgba(10, 16, 36, 0.72)';
      ctx.fill();
      ctx.strokeStyle = hasPod ? `rgba(61, 255, 154, ${0.55 + 0.35 * pulse})` : 'rgba(0, 240, 255, 0.32)';
      ctx.lineWidth = 2;
      ctx.stroke();

      // Rotating holographic segmented ring
      ctx.rotate(this.time * (hasPod ? 1.8 : 0.6));
      ctx.setLineDash([10, 8]);
      ctx.beginPath();
      ctx.arc(0, 0, pad.radius - 6, 0, TAU);
      ctx.strokeStyle = hasPod ? 'rgba(255, 224, 102, 0.85)' : 'rgba(0, 240, 255, 0.42)';
      ctx.lineWidth = 2;
      ctx.stroke();
      ctx.setLineDash([]);

      // Inner beacon dot
      ctx.beginPath();
      ctx.arc(0, 0, 4 + pulse * 2, 0, TAU);
      ctx.fillStyle = hasPod ? '#3dff9a' : 'rgba(0, 240, 255, 0.5)';
      ctx.fill();

      ctx.restore();
    }
  }

  // ============================================================================
  // Layer 4: Reactive Energy Relay Pylons & Holographic Energy Barriers
  // ============================================================================
  _drawPylons(ctx, state, stormIntensity) {
    const statePylons = state?.pylons || [];

    for (let i = 0; i < PYLON_DEFS.length; i++) {
      const def = PYLON_DEFS[i];
      const sp = statePylons[i] || {};
      const r = def.radius;
      const isCore = Boolean(def.isCore);
      const empCharge = clamp(sp.empCharge ?? sp.empTimer ?? sp.charge ?? 0, 0, 2);
      const sonicCharge = clamp(sp.sonicCharge ?? sp.sonicTimer ?? sp.pulseTimer ?? 0, 0, 2);
      const hitFlash = clamp(sp.hitFlash ?? sp.glowTimer ?? 0, 0, 1);

      let coreColor = isCore ? '#00F0FF' : '#FFB84D';
      let ringColor = isCore ? '#9D4EDD' : '#7B2CBF';
      if (empCharge > 0.05) {
        coreColor = '#C77DFF';
        ringColor = '#E0AAFF';
      } else if (sonicCharge > 0.05) {
        coreColor = '#FFE066';
        ringColor = '#FF9900';
      }

      const pulse = 0.5 + 0.5 * Math.sin(this.time * (3.2 + empCharge * 6 + sonicCharge * 6) + i);

      ctx.save();
      ctx.translate(def.x, def.y);

      // Resonance expanding ripple if excited by EMP or Sonic Wave
      if (empCharge > 0.05 || sonicCharge > 0.05) {
        const waveT = (this.time * 2.6 + i * 0.3) % 1;
        ctx.beginPath();
        ctx.arc(0, 0, r + waveT * 78, 0, TAU);
        ctx.strokeStyle = coreColor;
        ctx.globalAlpha = (1 - waveT) * 0.72;
        ctx.lineWidth = 3;
        ctx.stroke();
        ctx.globalAlpha = 1;
      }

      // Outer energy halo
      const halo = ctx.createRadialGradient(0, 0, r * 0.3, 0, 0, r * 1.95);
      halo.addColorStop(0, coreColor);
      halo.addColorStop(0.45, ringColor);
      halo.addColorStop(1, 'rgba(0, 0, 0, 0)');
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      ctx.globalAlpha = 0.28 + 0.18 * pulse + (empCharge + sonicCharge) * 0.2 + stormIntensity * 0.1;
      ctx.fillStyle = halo;
      ctx.beginPath();
      ctx.arc(0, 0, r * 1.95, 0, TAU);
      ctx.fill();
      ctx.restore();

      // Heavy octagonal steel pylon housing (matching style-key.jpg hubs)
      ctx.beginPath();
      for (let k = 0; k < 8; k++) {
        const a = (k / 8) * TAU + Math.PI / 8;
        const px = Math.cos(a) * r;
        const py = Math.sin(a) * r;
        if (k === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.closePath();
      const baseGrad = ctx.createRadialGradient(-r * 0.25, -r * 0.25, 4, 0, 0, r);
      baseGrad.addColorStop(0, '#364163');
      baseGrad.addColorStop(0.65, '#191f36');
      baseGrad.addColorStop(1, '#0d1020');
      ctx.fillStyle = baseGrad;
      ctx.fill();
      ctx.strokeStyle = hitFlash > 0.1 ? '#FFFFFF' : 'rgba(160, 200, 255, 0.45)';
      ctx.lineWidth = 2.2;
      ctx.stroke();

      // Spinning outer segmented orbital collar
      ctx.save();
      ctx.rotate(this.time * (isCore ? 0.9 : -1.1) + i);
      ctx.beginPath();
      ctx.arc(0, 0, r * 1.18, 0, TAU);
      ctx.setLineDash([14, 12]);
      ctx.strokeStyle = ringColor;
      ctx.lineWidth = 2.6;
      ctx.stroke();
      ctx.restore();

      // Counter-spinning inner energy ring
      ctx.save();
      ctx.rotate(-this.time * 1.8 - i);
      ctx.beginPath();
      ctx.arc(0, 0, r * 0.68, 0, TAU);
      ctx.setLineDash([9, 7]);
      ctx.strokeStyle = coreColor;
      ctx.lineWidth = 2.4;
      ctx.stroke();
      ctx.restore();

      // Glowing reactor core orb
      const coreR = r * (0.34 + 0.06 * pulse);
      const orbGrad = ctx.createRadialGradient(0, 0, 1, 0, 0, coreR);
      orbGrad.addColorStop(0, '#FFFFFF');
      orbGrad.addColorStop(0.45, coreColor);
      orbGrad.addColorStop(1, ringColor);
      ctx.fillStyle = orbGrad;
      ctx.beginPath();
      ctx.arc(0, 0, coreR, 0, TAU);
      ctx.fill();

      // Crackling EMP mini-sparks around charged pylon
      if (empCharge > 0.05) {
        const a1 = Math.random() * TAU;
        const a2 = a1 + 1.4;
        this._drawLightningBolt(
          ctx,
          Math.cos(a1) * r * 0.7,
          Math.sin(a1) * r * 0.7,
          Math.cos(a2) * r * 1.25,
          Math.sin(a2) * r * 1.25,
          'rgba(199, 125, 255, 0.85)',
          '#FFFFFF',
          1.6,
          10,
          3
        );
      }

      ctx.restore();
    }
  }

  _drawBarriers(ctx, state) {
    const stateBarriers = state?.barriers || [];

    for (let i = 0; i < BARRIER_DEFS.length; i++) {
      const def = BARRIER_DEFS[i];
      const sb = stateBarriers[i] || {};
      const x = sb.x ?? def.x;
      const y = sb.y ?? def.y;
      const w = sb.w ?? def.w;
      const h = sb.h ?? def.h;
      const maxHp = sb.maxHp ?? def.maxHp;
      const hp = sb.hp ?? maxHp;
      const alive =
        sb.active !== undefined ? sb.active : sb.alive !== undefined ? sb.alive : hp > 0;
      const hitFlash = clamp(sb.hitFlash ?? 0, 0, 1);
      const horizontal = w >= h;

      ctx.save();
      ctx.translate(x, y);

      const halfW = w * 0.5;
      const halfH = h * 0.5;

      // Dormant / Rebuilding state
      if (!alive) {
        const respawnMax = sb.respawnDuration ?? 12;
        const respawnLeft = sb.respawnTimer ?? 0;
        const progress = clamp(1 - respawnLeft / Math.max(respawnMax, 0.1), 0, 1);

        // Faint dotted projection line
        ctx.setLineDash([6, 8]);
        ctx.strokeStyle = 'rgba(0, 240, 255, 0.24)';
        ctx.lineWidth = 2;
        ctx.beginPath();
        if (horizontal) {
          ctx.moveTo(-halfW + 10, 0);
          ctx.lineTo(halfW - 10, 0);
        } else {
          ctx.moveTo(0, -halfH + 10);
          ctx.lineTo(0, halfH - 10);
        }
        ctx.stroke();
        ctx.setLineDash([]);

        // Rebuild progress ring at center
        ctx.beginPath();
        ctx.arc(0, 0, 11, -Math.PI * 0.5, -Math.PI * 0.5 + progress * TAU);
        ctx.strokeStyle = '#00F0FF';
        ctx.lineWidth = 2.5;
        ctx.stroke();

        this._drawBarrierEmitters(ctx, halfW, halfH, horizontal, '#42527a');
        ctx.restore();
        continue;
      }

      const hpRatio = clamp(hp / Math.max(maxHp, 1), 0, 1);
      const wallColor =
        hitFlash > 0.25
          ? '#FFFFFF'
          : hpRatio > 0.55
          ? '#00F0FF'
          : hpRatio > 0.28
          ? '#FFB84D'
          : '#FF3B5C';

      // Flicker slightly when critically damaged
      const flicker = hpRatio < 0.35 && Math.sin(this.time * 42 + i) > 0.55 ? 0.55 : 1;

      // Soft outer holographic bloom
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      ctx.shadowColor = wallColor;
      ctx.shadowBlur = 18;
      ctx.fillStyle = wallColor;
      ctx.globalAlpha = (0.24 + hitFlash * 0.45) * flicker;
      ctx.beginPath();
      ctx.roundRect(-halfW, -halfH, w, h, 7);
      ctx.fill();
      ctx.restore();

      // Clipped translucent hex-grid holographic energy body
      ctx.save();
      ctx.beginPath();
      ctx.roundRect(-halfW, -halfH, w, h, 7);
      ctx.clip();

      const bodyGrad = horizontal
        ? ctx.createLinearGradient(0, -halfH, 0, halfH)
        : ctx.createLinearGradient(-halfW, 0, halfW, 0);
      bodyGrad.addColorStop(0, 'rgba(0, 240, 255, 0.14)');
      bodyGrad.addColorStop(0.5, hitFlash > 0.15 ? 'rgba(255,255,255,0.68)' : 'rgba(0, 200, 255, 0.38)');
      bodyGrad.addColorStop(1, 'rgba(0, 240, 255, 0.14)');
      ctx.fillStyle = bodyGrad;
      ctx.globalAlpha = flicker;
      ctx.fillRect(-halfW, -halfH, w, h);

      // Diagonal holographic hex/lattice scanlines
      ctx.strokeStyle = wallColor;
      ctx.globalAlpha = 0.45 * flicker;
      ctx.lineWidth = 1.2;
      const step = 14;
      const scroll = (this.time * 24) % step;
      ctx.beginPath();
      for (let d = -w - h; d < w + h; d += step) {
        ctx.moveTo(d + scroll, -halfH - 4);
        ctx.lineTo(d + scroll + h + 8, halfH + 4);
        ctx.moveTo(d - scroll, halfH + 4);
        ctx.lineTo(d - scroll + h + 8, -halfH - 4);
      }
      ctx.stroke();

      // Progressive crack lines as barrier HP drops
      if (hpRatio < 0.78) {
        ctx.strokeStyle = '#FFFFFF';
        ctx.globalAlpha = 0.85;
        ctx.lineWidth = 1.6;
        const cracks = hpRatio < 0.38 ? 5 : 2;
        ctx.beginPath();
        for (let c = 0; c < cracks; c++) {
          const frac = (c + 1) / (cracks + 1) - 0.5;
          if (horizontal) {
            const cx0 = frac * w * 0.78;
            ctx.moveTo(cx0, -halfH);
            ctx.lineTo(cx0 + (c % 2 === 0 ? 7 : -7), 0);
            ctx.lineTo(cx0 - 4, halfH);
          } else {
            const cy0 = frac * h * 0.78;
            ctx.moveTo(-halfW, cy0);
            ctx.lineTo(0, cy0 + (c % 2 === 0 ? 7 : -7));
            ctx.lineTo(halfW, cy0 - 4);
          }
        }
        ctx.stroke();
      }
      ctx.restore();

      // Crisp luminous barrier rim
      ctx.strokeStyle = wallColor;
      ctx.globalAlpha = 0.92 * flicker;
      ctx.lineWidth = 2.2;
      ctx.beginPath();
      ctx.roundRect(-halfW, -halfH, w, h, 7);
      ctx.stroke();

      // Steel anchor emitter caps on both ends
      this._drawBarrierEmitters(ctx, halfW, halfH, horizontal, wallColor);

      ctx.restore();
    }
  }

  _drawBarrierEmitters(ctx, halfW, halfH, horizontal, accentColor) {
    const ends = horizontal
      ? [
          { x: -halfW, y: 0 },
          { x: halfW, y: 0 },
        ]
      : [
          { x: 0, y: -halfH },
          { x: 0, y: halfH },
        ];
    for (const end of ends) {
      ctx.fillStyle = '#1b2440';
      ctx.strokeStyle = '#8aa8d6';
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.arc(end.x, end.y, 10, 0, TAU);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = accentColor;
      ctx.beginPath();
      ctx.arc(end.x, end.y, 4, 0, TAU);
      ctx.fill();
    }
  }

  // ============================================================================
  // Layer 5: Powerup Pods
  // ============================================================================
  _drawPowerups(ctx, state) {
    const powerups = state?.powerups || state?.pods || [];
    for (const pod of powerups) {
      if (!pod) continue;
      const meta = POWERUP_TYPES[pod.type] || POWERUP_TYPES.OVERDRIVE;
      const color = pod.color || meta.color || '#3dff9a';
      const bob = Math.sin(this.time * 4.2 + pod.x * 0.02) * 3.5;
      const pulse = 0.5 + 0.5 * Math.sin(this.time * 6.5);

      ctx.save();
      ctx.translate(pod.x, pod.y + bob);

      // Expanding magnetic beacon pulse ring
      const beaconT = (this.time * 1.15 + pod.x * 0.01) % 1;
      ctx.beginPath();
      ctx.arc(0, 0, 18 + beaconT * 36, 0, TAU);
      ctx.strokeStyle = color;
      ctx.globalAlpha = (1 - beaconT) * 0.65;
      ctx.lineWidth = 2;
      ctx.stroke();
      ctx.globalAlpha = 1;

      // Additive neon core glow
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      const g = ctx.createRadialGradient(0, 0, 2, 0, 0, 38);
      g.addColorStop(0, '#FFFFFF');
      g.addColorStop(0.35, color);
      g.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.globalAlpha = 0.55 + 0.25 * pulse;
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(0, 0, 38, 0, TAU);
      ctx.fill();
      ctx.restore();

      // Rotating outer energy frame
      ctx.save();
      ctx.rotate(this.time * 1.6);
      ctx.strokeStyle = color;
      ctx.lineWidth = 2.2;
      ctx.beginPath();
      for (let k = 0; k < 6; k++) {
        const a = (k / 6) * TAU;
        const r = 19;
        if (k === 0) ctx.moveTo(Math.cos(a) * r, Math.sin(a) * r);
        else ctx.lineTo(Math.cos(a) * r, Math.sin(a) * r);
      }
      ctx.closePath();
      ctx.fillStyle = 'rgba(10, 14, 30, 0.86)';
      ctx.fill();
      ctx.stroke();
      ctx.restore();

      // Crisp powerup icon glyph
      this._drawPowerupGlyph(ctx, pod.type, color);

      // Clean micro-label underneath
      ctx.font = '700 10px "Orbitron", "Rajdhani", system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'top';
      ctx.fillStyle = '#070a18';
      ctx.fillText(meta.short || pod.type || 'CORE', 1, 25);
      ctx.fillStyle = color;
      ctx.fillText(meta.short || pod.type || 'CORE', 0, 24);

      ctx.restore();
    }
  }

  _drawPowerupGlyph(ctx, type, color) {
    ctx.save();
    ctx.strokeStyle = '#FFFFFF';
    ctx.fillStyle = color;
    ctx.lineWidth = 2;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    switch (type) {
      case 'NANITE_REPAIR':
        // Medical/nanite cross
        ctx.fillStyle = '#FFFFFF';
        ctx.fillRect(-3, -9, 6, 18);
        ctx.fillRect(-9, -3, 18, 6);
        break;
      case 'AEGIS_CORE':
        // Hex shield emblem
        ctx.beginPath();
        ctx.moveTo(0, -10);
        ctx.lineTo(8, -5);
        ctx.lineTo(8, 3);
        ctx.lineTo(0, 10);
        ctx.lineTo(-8, 3);
        ctx.lineTo(-8, -5);
        ctx.closePath();
        ctx.stroke();
        break;
      case 'TEMPEST_EMP':
        // Lightning bolt
        ctx.beginPath();
        ctx.moveTo(2, -10);
        ctx.lineTo(-5, 1);
        ctx.lineTo(1, 1);
        ctx.lineTo(-2, 10);
        ctx.lineTo(6, -1);
        ctx.lineTo(0, -1);
        ctx.closePath();
        ctx.fillStyle = '#FFFFFF';
        ctx.fill();
        break;
      case 'SONIC_NOVA':
        // Concentric wave arcs
        ctx.beginPath();
        ctx.arc(0, 0, 2.5, 0, TAU);
        ctx.fillStyle = '#FFFFFF';
        ctx.fill();
        for (const r of [6.5, 10.5]) {
          ctx.beginPath();
          ctx.arc(0, 0, r, -0.75, 0.75);
          ctx.stroke();
          ctx.beginPath();
          ctx.arc(0, 0, r, Math.PI - 0.75, Math.PI + 0.75);
          ctx.stroke();
        }
        break;
      default:
        // OVERDRIVE triple chevron / prism star
        ctx.beginPath();
        ctx.moveTo(-7, 6);
        ctx.lineTo(0, -8);
        ctx.lineTo(7, 6);
        ctx.moveTo(-4, 1);
        ctx.lineTo(0, -4);
        ctx.lineTo(4, 1);
        ctx.stroke();
        break;
    }
    ctx.restore();
  }

  // ============================================================================
  // Layer 6 & 7: Jet Contrails, Thrusters, Jets, Auras & Geodesic Hex Forcefields
  // ============================================================================
  _drawJetContrails(ctx, jets) {
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    for (let i = 0; i < Math.min(2, jets.length); i++) {
      const jet = jets[i];
      const jv = this.jetVisuals[i];
      if (!jet || jv.trailLeft.length < 2) continue;

      const theme = PLAYER_THEMES[jet.id ?? i] || PLAYER_THEMES[i];
      const rgb = hexToRgb(theme.thruster);

      // Twin ion/plasma engine ribbons
      for (const trail of [jv.trailLeft, jv.trailRight]) {
        for (let k = 1; k < trail.length; k++) {
          const p0 = trail[k - 1];
          const p1 = trail[k];
          // Skip discontinuity if jet teleported/respawned
          if (Math.hypot(p1.x - p0.x, p1.y - p0.y) > 120) continue;
          const frac = k / trail.length;
          const alpha = frac * frac * 0.58 * p1.intensity;
          ctx.strokeStyle = rgbStr(rgb.r, rgb.g, rgb.b, clamp(alpha, 0, 0.85));
          ctx.lineWidth = Math.max(1, frac * 6.5 * p1.intensity);
          ctx.beginPath();
          ctx.moveTo(p0.x, p0.y);
          ctx.lineTo(p1.x, p1.y);
          ctx.stroke();
        }
      }

      // Subtle aerodynamic wingtip vapor streaks at high speed / banking
      const speed = Math.hypot(jet.vx || 0, jet.vy || 0);
      if (speed > 260 && jv.trailCenter.length >= 2) {
        const tipAlphaBase = clamp((speed - 240) / 360, 0, 0.32);
        for (let k = 1; k < jv.trailCenter.length; k++) {
          const c0 = jv.trailCenter[k - 1];
          const c1 = jv.trailCenter[k];
          if (Math.hypot(c1.x - c0.x, c1.y - c0.y) > 120) continue;
          const frac = k / jv.trailCenter.length;
          ctx.strokeStyle = `rgba(220, 245, 255, ${frac * tipAlphaBase})`;
          ctx.lineWidth = 1.4;
          ctx.beginPath();
          ctx.moveTo(c0.wx1, c0.wy1);
          ctx.lineTo(c1.wx1, c1.wy1);
          ctx.moveTo(c0.wx2, c0.wy2);
          ctx.lineTo(c1.wx2, c1.wy2);
          ctx.stroke();
        }
      }
    }

    ctx.restore();
  }

  _drawJets(ctx, jets, localPlayerId, state) {
    for (let i = 0; i < Math.min(2, jets.length); i++) {
      const jet = jets[i];
      if (!jet) continue;
      const alive = jet.alive !== undefined ? jet.alive : (jet.hp ?? 1) > 0;
      if (!alive) continue;

      const idx = jet.id ?? i;
      const theme = PLAYER_THEMES[idx] || PLAYER_THEMES[i];
      const jv = this.jetVisuals[i];
      const angle = jet.angle ?? 0;
      const bank = jv.bank;
      const dashing = Boolean(jet.dashing || (jet.dashTimer ?? 0) > 0);
      const thrusting = Boolean(jet.thrusting || jet.isThrusting || dashing);
      const braking = Boolean(jet.braking || jet.isBraking);
      const empScrambled = Boolean(
        jet.empScrambled ||
          (jet.empScrambleTimer ?? 0) > 0 ||
          (jet.empTimer ?? 0) > 0 ||
          (jet.scrambleTimer ?? 0) > 0
      );
      const invuln = Boolean(jet.invulnerable || (jet.invulnTimer ?? 0) > 0);
      const apex = Boolean(
        jet.apexActive || (jet.apexTimer ?? 0) > 0 || (jet.overdriveTier ?? jet.streakTier ?? 0) >= 3
      );
      const hitFlash = clamp(jet.hitFlashTimer ?? jet.hitFlash ?? jet.damageFlash ?? 0, 0, 1);
      const railCharge = this._resolveRailCharge(jet);
      const shieldTimer = jet.shieldActiveTimer ?? jet.shieldTimer ?? (jet.shieldActive ? 0.5 : 0);
      const shieldActive = shieldTimer > 0 || Boolean(jet.shieldActive);
      const parryActive = Boolean(
        jet.parryActive ||
          (jet.parryTimer ?? 0) > 0 ||
          (shieldActive && shieldTimer > WEAPONS.shield.duration - WEAPONS.shield.parryWindow)
      );

      ctx.save();
      ctx.translate(jet.x, jet.y);

      // Invulnerability phase shimmer
      if (invuln) {
        const pulse = 0.55 + 0.45 * Math.sin(this.time * 28);
        ctx.globalAlpha = 0.65 + 0.35 * pulse;
      }

      // APEX OVERDRIVE blazing aura beneath jet
      if (apex) {
        this._drawApexAura(ctx, theme, idx);
      }

      // Soft ground shadow projected onto the citadel below
      ctx.save();
      ctx.translate(10, 14);
      ctx.rotate(angle + Math.PI * 0.5);
      ctx.scale(1 - Math.abs(bank) * 0.22, 1);
      ctx.fillStyle = 'rgba(2, 4, 14, 0.44)';
      ctx.beginPath();
      ctx.ellipse(0, 4, 24, 32, 0, 0, TAU);
      ctx.fill();
      ctx.restore();

      // Rotate into jet local frame (pointing UP at -PI/2 -> rotate by angle + PI/2)
      ctx.save();
      // EMP scramble subtle glitch jitter
      if (empScrambled) {
        ctx.translate((Math.random() - 0.5) * 4, (Math.random() - 0.5) * 4);
      }
      ctx.rotate(angle + Math.PI * 0.5);

      // Banking visual squash / perspective roll
      const bankSquashX = 1 - Math.abs(bank) * 0.22;
      ctx.scale(bankSquashX, 1);

      // Blazing twin ion/plasma thruster plumes (drawn behind jet nozzles)
      this._drawThrusterPlumes(ctx, idx, theme, thrusting, dashing, braking, apex);

      // Render crisp PNG sprite OR Style-Key procedural vector jet fallback
      const drawSize = JET_CONFIG.spriteSize || 78;
      const sprite = this.jetSpritesReady[idx] ? this.jetSprites[idx] : this.jetFallbacks[idx];
      if (sprite) {
        ctx.drawImage(sprite, -drawSize * 0.5, -drawSize * 0.5, drawSize, drawSize);
      }

      // Dynamic banking specular highlight across the raised wing
      if (Math.abs(bank) > 0.08) {
        ctx.save();
        ctx.globalCompositeOperation = 'lighter';
        const wingSide = bank > 0 ? 1 : -1;
        const bg = ctx.createLinearGradient(wingSide * 4, 0, wingSide * 34, 0);
        bg.addColorStop(0, 'rgba(255, 255, 255, 0)');
        bg.addColorStop(0.6, `rgba(220, 248, 255, ${Math.abs(bank) * 0.28})`);
        bg.addColorStop(1, 'rgba(255, 255, 255, 0)');
        ctx.fillStyle = bg;
        ctx.fillRect(-38, -36, 76, 72);
        ctx.restore();
      }

      // Crisp white damage hit-flash overlay
      if (hitFlash > 0.05) {
        ctx.save();
        ctx.globalCompositeOperation = 'lighter';
        ctx.fillStyle = `rgba(255, 255, 255, ${hitFlash * 0.65})`;
        ctx.beginPath();
        ctx.arc(0, 0, 26, 0, TAU);
        ctx.fill();
        ctx.restore();
      }

      // Rail-Laser charging convergence glow at nose & wingtip cannons
      if (railCharge > 0.05) {
        this._drawRailChargeGlow(ctx, railCharge, theme);
      }

      ctx.restore(); // end jet rotated/banked frame

      // EMP Scramble crackling violet static arcs dancing over hull
      if (empScrambled) {
        this._drawEmpScrambleOverlay(ctx);
      }

      // Invulnerability ring
      if (invuln) {
        ctx.beginPath();
        ctx.arc(0, 0, 38, 0, TAU);
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.55)';
        ctx.setLineDash([8, 6]);
        ctx.lineWidth = 2;
        ctx.stroke();
        ctx.setLineDash([]);
      }

      // Expanding Hexagonal Geodesic Aegis Forcefield Dome
      if (shieldActive) {
        this._drawHexForcefield(ctx, parryActive, shieldTimer, theme);
      }

      // Sleek diegetic mini-shield/HP indicator & tactical targeting brackets
      this._drawJetDiegeticHud(ctx, jet, idx, theme, idx === localPlayerId);

      ctx.restore();
    }
  }

  _drawThrusterPlumes(ctx, idx, theme, thrusting, dashing, braking, apex) {
    const flicker = 0.85 + Math.random() * 0.34;
    const baseLen = dashing ? 56 : thrusting ? 36 : braking ? 10 : 20;
    const len = baseLen * (apex ? 1.28 : 1) * flicker;
    const width = (dashing ? 11.5 : thrusting ? 8.5 : 6.0) * (apex ? 1.15 : 1);

    ctx.save();
    ctx.globalCompositeOperation = 'lighter';

    for (const ox of [-7.5, 7.5]) {
      const nozzleY = 26;

      // Outer plasma bloom
      const outerGrad = ctx.createLinearGradient(ox, nozzleY, ox, nozzleY + len);
      if (idx === 0) {
        outerGrad.addColorStop(0, 'rgba(255, 255, 255, 0.95)');
        outerGrad.addColorStop(0.28, 'rgba(0, 240, 255, 0.9)');
        outerGrad.addColorStop(0.7, 'rgba(0, 136, 255, 0.45)');
        outerGrad.addColorStop(1, 'rgba(0, 136, 255, 0)');
      } else {
        outerGrad.addColorStop(0, 'rgba(255, 255, 230, 0.96)');
        outerGrad.addColorStop(0.28, 'rgba(255, 165, 30, 0.92)');
        outerGrad.addColorStop(0.7, 'rgba(255, 51, 0, 0.48)');
        outerGrad.addColorStop(1, 'rgba(255, 51, 0, 0)');
      }

      ctx.fillStyle = outerGrad;
      ctx.beginPath();
      ctx.moveTo(ox - width * 0.55, nozzleY);
      ctx.quadraticCurveTo(ox - width * 0.3, nozzleY + len * 0.55, ox, nozzleY + len);
      ctx.quadraticCurveTo(ox + width * 0.3, nozzleY + len * 0.55, ox + width * 0.55, nozzleY);
      ctx.closePath();
      ctx.fill();

      // White-hot Mach diamond inner core
      const coreLen = len * 0.55;
      ctx.fillStyle = 'rgba(255, 255, 255, 0.95)';
      ctx.beginPath();
      ctx.moveTo(ox - width * 0.26, nozzleY);
      ctx.lineTo(ox, nozzleY + coreLen);
      ctx.lineTo(ox + width * 0.26, nozzleY);
      ctx.closePath();
      ctx.fill();
    }

    ctx.restore();
  }

  _drawRailChargeGlow(ctx, charge, theme) {
    const c = clamp(charge, 0, 1);
    const ready = c >= 0.96;
    const noseY = -36;

    ctx.save();
    ctx.globalCompositeOperation = 'lighter';

    // Converging charge rays from wingtips to nose
    ctx.strokeStyle = ready ? '#FFFFFF' : theme.rail;
    ctx.globalAlpha = 0.35 + c * 0.6;
    ctx.lineWidth = 1.4 + c * 1.6;
    ctx.beginPath();
    ctx.moveTo(-26, -8);
    ctx.lineTo(0, noseY);
    ctx.lineTo(26, -8);
    ctx.stroke();

    // Growing plasma orb at nose cannon
    const rad = 10 + c * 22 + (ready ? Math.sin(this.time * 40) * 4 : 0);
    const g = ctx.createRadialGradient(0, noseY, 1, 0, noseY, rad);
    g.addColorStop(0, '#FFFFFF');
    g.addColorStop(0.35, theme.rail);
    g.addColorStop(0.75, theme.primary);
    g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(0, noseY, rad, 0, TAU);
    ctx.fill();

    // Crisp horizontal lens flare when near full charge
    if (c > 0.55) {
      const flareW = (c - 0.55) * 95;
      ctx.strokeStyle = '#FFFFFF';
      ctx.globalAlpha = (c - 0.55) * 1.9;
      ctx.lineWidth = ready ? 2.6 : 1.5;
      ctx.beginPath();
      ctx.moveTo(-flareW, noseY);
      ctx.lineTo(flareW, noseY);
      ctx.stroke();
    }

    ctx.restore();
  }

  _drawApexAura(ctx, theme, idx) {
    const pulse = 0.5 + 0.5 * Math.sin(this.time * 14);
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';

    // Blazing crimson-cyan core aura
    const aura = ctx.createRadialGradient(0, 0, 10, 0, 0, 62 + pulse * 10);
    aura.addColorStop(0, 'rgba(255, 59, 127, 0.42)');
    aura.addColorStop(0.55, idx === 0 ? 'rgba(0, 240, 255, 0.25)' : 'rgba(255, 153, 0, 0.28)');
    aura.addColorStop(1, 'rgba(0, 0, 0, 0)');
    ctx.fillStyle = aura;
    ctx.beginPath();
    ctx.arc(0, 0, 62 + pulse * 10, 0, TAU);
    ctx.fill();

    // Rotating double overdrive rings
    ctx.rotate(this.time * 3.4);
    ctx.strokeStyle = '#ff3b7f';
    ctx.lineWidth = 2.4;
    ctx.setLineDash([16, 10]);
    ctx.beginPath();
    ctx.arc(0, 0, 44, 0, TAU);
    ctx.stroke();
    ctx.setLineDash([]);

    // Crackling storm lightning arcs snapping off wingtips
    for (let k = 0; k < 2; k++) {
      const a1 = Math.random() * TAU;
      const a2 = a1 + (Math.random() - 0.5) * 1.4;
      this._drawLightningBolt(
        ctx,
        Math.cos(a1) * 26,
        Math.sin(a1) * 26,
        Math.cos(a2) * 54,
        Math.sin(a2) * 54,
        'rgba(255, 80, 160, 0.85)',
        '#FFFFFF',
        1.8,
        11,
        3
      );
    }
    ctx.restore();
  }

  _drawEmpScrambleOverlay(ctx) {
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    for (let k = 0; k < 3; k++) {
      const a1 = Math.random() * TAU;
      const a2 = a1 + 1.1 + Math.random() * 1.2;
      const r1 = 14 + Math.random() * 16;
      const r2 = 24 + Math.random() * 18;
      this._drawLightningBolt(
        ctx,
        Math.cos(a1) * r1,
        Math.sin(a1) * r1,
        Math.cos(a2) * r2,
        Math.sin(a2) * r2,
        'rgba(157, 78, 221, 0.9)',
        '#F3D9FF',
        1.8,
        12,
        3
      );
    }
    ctx.restore();
  }

  _drawHexForcefield(ctx, parryActive, shieldTimer, theme) {
    const r = parryActive ? 54 + Math.sin(this.time * 36) * 2.5 : 50;
    const primary = parryActive ? '#FFE066' : '#00F0FF';
    const secondary = parryActive ? '#8CF9FF' : '#0088FF';

    ctx.save();

    // Clipped hexagonal geodesic mesh (matching style-key.jpg!)
    ctx.save();
    ctx.beginPath();
    ctx.arc(0, 0, r, 0, TAU);
    ctx.clip();

    // Translucent spherical Fresnel body
    const domeGrad = ctx.createRadialGradient(-r * 0.22, -r * 0.22, r * 0.12, 0, 0, r);
    domeGrad.addColorStop(0, parryActive ? 'rgba(255, 240, 150, 0.14)' : 'rgba(0, 240, 255, 0.08)');
    domeGrad.addColorStop(0.68, parryActive ? 'rgba(140, 249, 255, 0.28)' : 'rgba(0, 200, 255, 0.22)');
    domeGrad.addColorStop(1, parryActive ? 'rgba(255, 224, 102, 0.72)' : 'rgba(0, 240, 255, 0.56)');
    ctx.fillStyle = domeGrad;
    ctx.fillRect(-r, -r, r * 2, r * 2);

    // Draw hexagonal honeycomb grid lines rotated smoothly
    ctx.rotate(this.time * (parryActive ? 0.9 : 0.35));
    const hexR = 13;
    const dx = hexR * 1.5;
    const dy = hexR * Math.sqrt(3);
    ctx.strokeStyle = parryActive ? 'rgba(255, 248, 200, 0.78)' : 'rgba(140, 249, 255, 0.48)';
    ctx.lineWidth = parryActive ? 1.5 : 1.15;
    ctx.beginPath();
    for (let gx = -r - hexR; gx <= r + hexR; gx += dx) {
      const colIdx = Math.round(gx / dx);
      const yOffset = (colIdx & 1) ? dy * 0.5 : 0;
      for (let gy = -r - dy; gy <= r + dy; gy += dy) {
        const cx = gx;
        const cy = gy + yOffset;
        for (let k = 0; k < 6; k++) {
          const a = (k / 6) * TAU;
          const vx = cx + Math.cos(a) * hexR;
          const vy = cy + Math.sin(a) * hexR;
          if (k === 0) ctx.moveTo(vx, vy);
          else ctx.lineTo(vx, vy);
        }
        ctx.closePath();
      }
    }
    ctx.stroke();
    ctx.restore();

    // Glowing outer Fresnel rim + double parry flash ring
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.shadowColor = primary;
    ctx.shadowBlur = parryActive ? 24 : 14;
    ctx.strokeStyle = primary;
    ctx.lineWidth = parryActive ? 3.8 : 2.6;
    ctx.beginPath();
    ctx.arc(0, 0, r, 0, TAU);
    ctx.stroke();

    if (parryActive) {
      ctx.strokeStyle = '#FFFFFF';
      ctx.lineWidth = 1.8;
      ctx.beginPath();
      ctx.arc(0, 0, r + 5, 0, TAU);
      ctx.stroke();

      // Specular parry starburst glint at rim
      const ga = -Math.PI * 0.25 + this.time * 2;
      const gx = Math.cos(ga) * r;
      const gy = Math.sin(ga) * r;
      ctx.strokeStyle = '#FFFFFF';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(gx - 12, gy);
      ctx.lineTo(gx + 12, gy);
      ctx.moveTo(gx, gy - 12);
      ctx.lineTo(gx, gy + 12);
      ctx.stroke();
    } else {
      ctx.strokeStyle = secondary;
      ctx.globalAlpha = 0.55;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(0, 0, r - 3, 0, TAU);
      ctx.stroke();
    }
    ctx.restore();

    ctx.restore();
  }

  _drawJetDiegeticHud(ctx, jet, idx, theme, isLocal) {
    const hpRatio = clamp((jet.hp ?? JET_CONFIG.maxHp) / (jet.maxHp ?? JET_CONFIG.maxHp), 0, 1);
    const shRatio = clamp((jet.shield ?? JET_CONFIG.maxShield) / (jet.maxShield ?? JET_CONFIG.maxShield), 0, 1);

    // Subtle curved mini-bars below the jet (compact, zero visual clutter)
    const arcR = 42;
    const startA = Math.PI * 0.28;
    const endA = Math.PI * 0.72;
    const span = endA - startA;

    ctx.save();
    // Track background
    ctx.lineCap = 'round';
    ctx.strokeStyle = 'rgba(8, 12, 28, 0.65)';
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.arc(0, 0, arcR, startA, endA);
    ctx.stroke();

    // Hull HP arc
    if (hpRatio > 0) {
      ctx.strokeStyle = hpRatio > 0.3 ? theme.primary : '#FF3B5C';
      ctx.lineWidth = 2.8;
      ctx.beginPath();
      ctx.arc(0, 0, arcR, endA - span * hpRatio, endA);
      ctx.stroke();
    }

    // Shield energy thin outer arc
    if (shRatio > 0.01) {
      ctx.strokeStyle = '#8CF9FF';
      ctx.lineWidth = 1.8;
      ctx.globalAlpha = 0.82;
      ctx.beginPath();
      ctx.arc(0, 0, arcR + 4.5, endA - span * shRatio, endA);
      ctx.stroke();
    }

    // Crisp micro player tag ("P1" / "P2") above local/remote jet
    ctx.globalAlpha = 0.78;
    ctx.font = '700 10px "Orbitron", "Rajdhani", system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillStyle = theme.primary;
    ctx.fillText(idx === 0 ? 'P1' : 'P2', 0, -45);

    // Subtle mouse-aim heading reticle for local player
    if (isLocal && jet.aimAngle !== null && jet.aimAngle !== undefined) {
      const a = jet.aimAngle;
      const rx = Math.cos(a) * 68;
      const ry = Math.sin(a) * 68;
      ctx.strokeStyle = theme.primary;
      ctx.globalAlpha = 0.52;
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.arc(rx, ry, 6, 0, TAU);
      ctx.stroke();
    }

    ctx.restore();
  }

  // ============================================================================
  // Layer 8: Combat Weapons & Abilities VFX
  // ============================================================================
  _drawProjectiles(ctx, state) {
    const projectiles = state?.projectiles || state?.lasers || state?.bolts || [];
    if (projectiles.length === 0) return;

    ctx.save();
    ctx.globalCompositeOperation = 'lighter';

    for (const p of projectiles) {
      if (!p) continue;
      const vx = p.vx || 0;
      const vy = p.vy || 0;
      const ang = p.angle ?? Math.atan2(vy, vx);
      const reflected = Boolean(p.reflected || p.parried);
      const prism = Boolean(p.prism || p.overcharged);
      const theme = PLAYER_THEMES[p.owner ?? p.ownerId ?? 0] || PLAYER_THEMES[0];
      const mainColor = reflected ? '#FFE066' : p.color || theme.primary;
      const boltLen = reflected ? 44 : prism ? 38 : 30;
      const boltW = reflected ? 7.5 : prism ? 6.2 : 5.0;

      ctx.save();
      ctx.translate(p.x, p.y);
      ctx.rotate(ang);

      // Outer plasma bloom trail
      const trailGrad = ctx.createLinearGradient(-boltLen, 0, 10, 0);
      trailGrad.addColorStop(0, 'rgba(0,0,0,0)');
      trailGrad.addColorStop(0.55, mainColor);
      trailGrad.addColorStop(1, '#FFFFFF');

      ctx.strokeStyle = trailGrad;
      ctx.lineWidth = boltW * 2.1;
      ctx.lineCap = 'round';
      ctx.globalAlpha = 0.42;
      ctx.beginPath();
      ctx.moveTo(-boltLen * 1.2, 0);
      ctx.lineTo(8, 0);
      ctx.stroke();

      // Main saturated plasma bolt
      ctx.globalAlpha = 0.95;
      ctx.lineWidth = boltW;
      ctx.beginPath();
      ctx.moveTo(-boltLen, 0);
      ctx.lineTo(9, 0);
      ctx.stroke();

      // Intense white-hot inner core
      ctx.strokeStyle = '#FFFFFF';
      ctx.lineWidth = boltW * 0.44;
      ctx.beginPath();
      ctx.moveTo(-boltLen * 0.62, 0);
      ctx.lineTo(10, 0);
      ctx.stroke();

      ctx.restore();
    }

    ctx.restore();
  }

  _resolveRailEndpoints(beam) {
    if (beam.x2 !== undefined && beam.y2 !== undefined) {
      return { x1: beam.x1 ?? beam.x ?? 0, y1: beam.y1 ?? beam.y ?? 0, x2: beam.x2, y2: beam.y2 };
    }
    const x1 = beam.x1 ?? beam.x ?? ARENA_W * 0.5;
    const y1 = beam.y1 ?? beam.y ?? ARENA_H * 0.5;
    const ang = beam.angle ?? 0;
    const len = beam.length ?? WEAPONS.laser.railRange;
    return {
      x1,
      y1,
      x2: x1 + Math.cos(ang) * len,
      y2: y1 + Math.sin(ang) * len,
    };
  }

  _resolveEffectAlpha(eff) {
    if (eff.alpha !== undefined) return clamp(eff.alpha, 0, 1);
    if (eff.life !== undefined && eff.maxLife) {
      return clamp(eff.life / eff.maxLife, 0, 1);
    }
    return 1;
  }

  _resolveRailCharge(jet) {
    if (jet.railChargeRatio !== undefined) return clamp(jet.railChargeRatio, 0, 1);
    if (jet.railChargeProgress !== undefined) return clamp(jet.railChargeProgress, 0, 1);
    if (jet.railReady) return 1;
    const raw = jet.railCharge ?? 0;
    if (raw <= 0) return 0;
    // Handle both normalized [0..1] and raw seconds [0..railChargeTime]
    if (jet.railChargeMax) return clamp(raw / jet.railChargeMax, 0, 1);
    return clamp(raw <= WEAPONS.laser.railChargeTime && jet.chargingRail ? raw / WEAPONS.laser.railChargeTime : raw, 0, 1);
  }

  _drawRailBeams(ctx, state) {
    const rails = state?.railBeams || state?.rails || state?.beams || [];
    if (rails.length === 0) return;

    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.lineCap = 'round';

    for (const beam of rails) {
      if (!beam) continue;
      const { x1, y1, x2, y2 } = this._resolveRailEndpoints(beam);
      const alpha = this._resolveEffectAlpha(beam);
      const theme = PLAYER_THEMES[beam.owner ?? beam.ownerId ?? 0] || PLAYER_THEMES[0];
      const color = beam.color || theme.rail;
      const baseW = (beam.width || (beam.apex ? 26 : 18)) * (0.4 + 0.6 * alpha);

      // Wide outer atmospheric bloom
      ctx.strokeStyle = color;
      ctx.globalAlpha = alpha * 0.28;
      ctx.lineWidth = baseW * 3.1;
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.lineTo(x2, y2);
      ctx.stroke();

      // Primary plasma beam body
      ctx.globalAlpha = alpha * 0.85;
      ctx.lineWidth = baseW * 1.25;
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.lineTo(x2, y2);
      ctx.stroke();

      // Razor-bright white core
      ctx.strokeStyle = '#FFFFFF';
      ctx.globalAlpha = alpha;
      ctx.lineWidth = Math.max(2.5, baseW * 0.48);
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.lineTo(x2, y2);
      ctx.stroke();

      // Crackling spiral plasma filament along beam length
      const dx = x2 - x1;
      const dy = y2 - y1;
      const len = Math.hypot(dx, dy);
      if (len > 20) {
        const nx = -dy / len;
        const ny = dx / len;
        const steps = Math.min(48, Math.max(12, Math.floor(len / 28)));
        ctx.strokeStyle = '#FFFFFF';
        ctx.globalAlpha = alpha * 0.72;
        ctx.lineWidth = 1.8;
        ctx.beginPath();
        for (let s = 0; s <= steps; s++) {
          const t = s / steps;
          const amp = Math.sin(t * Math.PI) * baseW * 0.9;
          const wave = Math.sin(t * 22 - this.time * 45) * amp;
          const px = x1 + dx * t + nx * wave;
          const py = y1 + dy * t + ny * wave;
          if (s === 0) ctx.moveTo(px, py);
          else ctx.lineTo(px, py);
        }
        ctx.stroke();
      }

      // Muzzle & impact starburst flares
      for (const pt of [
        { x: x1, y: y1, r: baseW * 1.9 },
        { x: x2, y: y2, r: baseW * 2.3 },
      ]) {
        const sg = ctx.createRadialGradient(pt.x, pt.y, 1, pt.x, pt.y, pt.r);
        sg.addColorStop(0, `rgba(255,255,255,${alpha})`);
        sg.addColorStop(0.4, color);
        sg.addColorStop(1, 'rgba(0,0,0,0)');
        ctx.globalAlpha = alpha;
        ctx.fillStyle = sg;
        ctx.beginPath();
        ctx.arc(pt.x, pt.y, pt.r, 0, TAU);
        ctx.fill();
      }
    }

    ctx.restore();
  }

  _drawEmpWavesAndArcs(ctx, state) {
    const emps = state?.empWaves || state?.emps || state?.empRings || [];
    const arcs = state?.empArcs || state?.lightningArcs || state?.arcs || [];

    ctx.save();
    ctx.globalCompositeOperation = 'lighter';

    // Expanding jagged EMP shock rings
    for (const emp of emps) {
      if (!emp) continue;
      const alpha = this._resolveEffectAlpha(emp);
      const r = emp.radius ?? 100;
      const isSuper = Boolean(emp.super || emp.tempest);
      const outerColor = isSuper ? '#E0AAFF' : '#9D4EDD';

      // Inner electric violet plasma haze
      const haze = ctx.createRadialGradient(emp.x, emp.y, r * 0.55, emp.x, emp.y, r);
      haze.addColorStop(0, 'rgba(123, 44, 191, 0)');
      haze.addColorStop(0.75, `rgba(123, 44, 191, ${alpha * 0.24})`);
      haze.addColorStop(1, `rgba(199, 125, 255, ${alpha * 0.5})`);
      ctx.fillStyle = haze;
      ctx.beginPath();
      ctx.arc(emp.x, emp.y, r, 0, TAU);
      ctx.fill();

      // Jagged crackling electric perimeter (two passes: violet bloom + white core)
      const segments = 54;
      const jitter = Math.min(14, 4 + r * 0.045);
      const pts = [];
      for (let k = 0; k < segments; k++) {
        const a = (k / segments) * TAU;
        const n = Math.sin(k * 7.3 + this.time * 42) * jitter + (Math.random() - 0.5) * jitter * 0.7;
        pts.push({
          x: emp.x + Math.cos(a) * (r + n),
          y: emp.y + Math.sin(a) * (r + n),
        });
      }

      ctx.beginPath();
      for (let k = 0; k < pts.length; k++) {
        if (k === 0) ctx.moveTo(pts[k].x, pts[k].y);
        else ctx.lineTo(pts[k].x, pts[k].y);
      }
      ctx.closePath();

      ctx.strokeStyle = outerColor;
      ctx.globalAlpha = alpha * 0.75;
      ctx.lineWidth = isSuper ? 10 : 7;
      ctx.stroke();

      ctx.strokeStyle = '#FFFFFF';
      ctx.globalAlpha = alpha;
      ctx.lineWidth = 2.4;
      ctx.stroke();
    }

    // Animated forked chain-lightning arcs jumping between Arena Relay Pylons & Jets
    for (const arc of arcs) {
      if (!arc) continue;
      const alpha = this._resolveEffectAlpha(arc);
      const x1 = arc.x1 ?? arc.fromX ?? 0;
      const y1 = arc.y1 ?? arc.fromY ?? 0;
      const x2 = arc.x2 ?? arc.toX ?? 0;
      const y2 = arc.y2 ?? arc.toY ?? 0;

      // Main forked bolt + secondary parallel crackle filament
      this._drawLightningBolt(
        ctx,
        x1,
        y1,
        x2,
        y2,
        `rgba(157, 78, 221, ${alpha * 0.9})`,
        `rgba(255, 255, 255, ${alpha})`,
        3.4,
        24,
        5
      );
      this._drawLightningBolt(
        ctx,
        x1,
        y1,
        x2,
        y2,
        `rgba(199, 125, 255, ${alpha * 0.55})`,
        `rgba(235, 210, 255, ${alpha * 0.75})`,
        1.6,
        34,
        4
      );
    }

    ctx.restore();
  }

  _drawLightningBolt(ctx, x1, y1, x2, y2, glowColor, coreColor, width = 2.5, displace = 22, depth = 4) {
    const segments = [{ x1, y1, x2, y2, d: displace }];
    let current = segments;

    for (let iter = 0; iter < depth; iter++) {
      const next = [];
      for (const s of current) {
        const mx = (s.x1 + s.x2) * 0.5;
        const my = (s.y1 + s.y2) * 0.5;
        const dx = s.x2 - s.x1;
        const dy = s.y2 - s.y1;
        const len = Math.hypot(dx, dy) || 1;
        const offset = (Math.random() - 0.5) * 2 * s.d;
        const px = mx + (-dy / len) * offset;
        const py = my + (dx / len) * offset;
        next.push({ x1: s.x1, y1: s.y1, x2: px, y2: py, d: s.d * 0.52 });
        next.push({ x1: px, y1: py, x2: s.x2, y2: s.y2, d: s.d * 0.52 });
      }
      current = next;
    }

    ctx.save();
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    ctx.beginPath();
    for (let i = 0; i < current.length; i++) {
      const s = current[i];
      if (i === 0) ctx.moveTo(s.x1, s.y1);
      ctx.lineTo(s.x2, s.y2);
    }
    ctx.strokeStyle = glowColor;
    ctx.lineWidth = width * 2.8;
    ctx.stroke();

    ctx.strokeStyle = coreColor;
    ctx.lineWidth = width;
    ctx.stroke();
    ctx.restore();
  }

  _drawSonicWaves(ctx, state) {
    const sonics = state?.sonicWaves || state?.sonics || [];
    if (sonics.length === 0) return;

    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.lineCap = 'round';

    for (const sw of sonics) {
      if (!sw) continue;
      const alpha = this._resolveEffectAlpha(sw);
      const radius = sw.radius ?? 90;
      const isNova = Boolean(sw.isNova || sw.fullCircle);
      const angle = sw.angle ?? 0;
      const halfAngle = isNova ? Math.PI : sw.halfAngle ?? sw.coneHalfAngle ?? WEAPONS.sonic.coneHalfAngle;
      const startA = isNova ? 0 : angle - halfAngle;
      const endA = isNova ? TAU : angle + halfAngle;

      ctx.save();
      ctx.translate(sw.x, sw.y);

      // Soft golden-amber cone refraction wash
      const washGrad = ctx.createRadialGradient(0, 0, Math.max(8, radius * 0.25), 0, 0, radius);
      washGrad.addColorStop(0, 'rgba(255, 153, 0, 0)');
      washGrad.addColorStop(0.7, `rgba(255, 180, 50, ${alpha * 0.16})`);
      washGrad.addColorStop(1, `rgba(255, 230, 120, ${alpha * 0.28})`);
      ctx.fillStyle = washGrad;
      ctx.beginPath();
      if (!isNova) ctx.moveTo(0, 0);
      ctx.arc(0, 0, radius, startA, endA);
      if (!isNova) ctx.closePath();
      ctx.fill();

      // 4 Concentric golden-amber shockwave refraction arc bands (matching style-key.jpg!)
      const bandRatios = [1.0, 0.82, 0.64, 0.46];
      for (let b = 0; b < bandRatios.length; b++) {
        const br = radius * bandRatios[b];
        if (br < 10) continue;
        const bAlpha = alpha * (1 - b * 0.2);

        // Wide amber glow
        ctx.strokeStyle = b === 0 ? '#FFE066' : '#FF9900';
        ctx.globalAlpha = bAlpha * 0.55;
        ctx.lineWidth = (b === 0 ? 11 : 7 - b) * (0.6 + 0.4 * alpha);
        ctx.beginPath();
        ctx.arc(0, 0, br, startA, endA);
        ctx.stroke();

        // Sharp golden-white refraction crest
        ctx.strokeStyle = b === 0 ? '#FFFFFF' : '#FFE066';
        ctx.globalAlpha = bAlpha * 0.92;
        ctx.lineWidth = b === 0 ? 3.2 : 2.0;
        ctx.beginPath();
        ctx.arc(0, 0, br, startA, endA);
        ctx.stroke();
      }

      ctx.restore();
    }

    ctx.restore();
  }

  // ============================================================================
  // Layer 9: Pooled Particle Renderer
  // ============================================================================
  _drawParticles(ctx) {
    ctx.save();

    // First pass: dark explosion smoke (normal composite)
    for (let i = 0; i < PARTICLE_POOL_SIZE; i++) {
      const p = this.particles[i];
      if (!p.active || p.kind !== 'smoke') continue;
      const t = p.life / p.maxLife;
      const size = lerp(p.size, p.sizeEnd, t);
      ctx.globalAlpha = (1 - t) * p.alpha;
      ctx.fillStyle = p.color;
      ctx.beginPath();
      ctx.arc(p.x, p.y, Math.max(1, size), 0, TAU);
      ctx.fill();
    }

    // Second pass: luminous sparks, embers, shards, rings (additive blend)
    ctx.globalCompositeOperation = 'lighter';
    for (let i = 0; i < PARTICLE_POOL_SIZE; i++) {
      const p = this.particles[i];
      if (!p.active || p.kind === 'smoke') continue;
      const t = p.life / p.maxLife;
      const fade = 1 - t;
      const size = Math.max(0.5, lerp(p.size, p.sizeEnd, t));
      ctx.globalAlpha = clamp(fade * p.alpha, 0, 1);

      if (p.kind === 'spark') {
        const tailX = p.x - p.vx * 0.032;
        const tailY = p.y - p.vy * 0.032;
        ctx.strokeStyle = p.color;
        ctx.lineWidth = size;
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(tailX, tailY);
        ctx.lineTo(p.x, p.y);
        ctx.stroke();
      } else if (p.kind === 'ring') {
        ctx.strokeStyle = p.color;
        ctx.lineWidth = Math.max(1.5, 6 * fade);
        ctx.beginPath();
        ctx.arc(p.x, p.y, size, 0, TAU);
        ctx.stroke();
      } else if (p.kind === 'shard') {
        ctx.save();
        ctx.translate(p.x, p.y);
        ctx.rotate(p.rot);
        ctx.fillStyle = p.color;
        ctx.beginPath();
        ctx.moveTo(0, -size);
        ctx.lineTo(size * 0.72, 0);
        ctx.lineTo(0, size * 0.9);
        ctx.lineTo(-size * 0.65, size * 0.15);
        ctx.closePath();
        ctx.fill();
        ctx.restore();
      } else {
        // ember orb
        ctx.fillStyle = p.color;
        ctx.beginPath();
        ctx.arc(p.x, p.y, size, 0, TAU);
        ctx.fill();
      }
    }

    ctx.restore();
  }

  // ============================================================================
  // Layer 10: Sudden Death Shrinking Electric Plasma Storm Boundary
  // ============================================================================
  _drawSuddenDeathStorm(ctx, state, roundTime) {
    const maxCornerR = Math.hypot(ARENA_W * 0.5, ARENA_H * 0.5);
    const activeSD = Boolean(state?.suddenDeath || roundTime <= 0);
    const rawRadius =
      state?.suddenDeathRadius ??
      state?.stormRadius ??
      state?.safeRadius ??
      (activeSD ? Math.max(170, 920 + roundTime * 22) : null);

    if (!activeSD && (rawRadius === null || rawRadius >= maxCornerR - 4)) return;
    if (rawRadius === null || rawRadius === undefined) return;

    const cx = ARENA_W * 0.5;
    const cy = ARENA_H * 0.5;
    const r = Math.max(90, rawRadius);

    ctx.save();

    // Dark crimson-violet electric storm hazard outside the safe circle
    ctx.beginPath();
    ctx.rect(-100, -100, ARENA_W + 200, ARENA_H + 200);
    ctx.arc(cx, cy, r, 0, TAU, true);
    ctx.fillStyle = 'rgba(26, 6, 42, 0.54)';
    ctx.fill('evenodd');

    // Crackling plasma wall perimeter
    ctx.globalCompositeOperation = 'lighter';
    const segs = 96;
    ctx.beginPath();
    for (let k = 0; k <= segs; k++) {
      const a = (k / segs) * TAU;
      const jitter = Math.sin(k * 9 + this.time * 24) * 5 + Math.cos(k * 5 - this.time * 18) * 3;
      const px = cx + Math.cos(a) * (r + jitter);
      const py = cy + Math.sin(a) * (r + jitter);
      if (k === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.closePath();

    ctx.strokeStyle = 'rgba(255, 45, 95, 0.72)';
    ctx.lineWidth = 10;
    ctx.stroke();

    ctx.strokeStyle = 'rgba(185, 103, 255, 0.9)';
    ctx.lineWidth = 4;
    ctx.stroke();

    ctx.strokeStyle = '#FFFFFF';
    ctx.lineWidth = 1.6;
    ctx.stroke();

    ctx.restore();
  }

  // ============================================================================
  // Layer 12: Floating Combat Popups
  // ============================================================================
  _drawPopups(ctx) {
    if (this.popups.length === 0) return;

    ctx.save();
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    for (const pop of this.popups) {
      const t = pop.life / pop.maxLife;
      // Snappy pop-in spring scale
      const popIn = t < 0.14 ? lerp(0.55, 1.18, t / 0.14) : lerp(1.18, 1.0, clamp((t - 0.14) / 0.16, 0, 1));
      const alpha = t < 0.65 ? 1 : clamp(1 - (t - 0.65) / 0.35, 0, 1);

      ctx.save();
      ctx.translate(pop.x, pop.y);
      ctx.scale(pop.scale * popIn, pop.scale * popIn);
      ctx.globalAlpha = alpha;
      ctx.font = '800 18px "Orbitron", "Rajdhani", system-ui, sans-serif';

      // Crisp dark outline + neon glow
      ctx.lineWidth = 4;
      ctx.strokeStyle = 'rgba(6, 9, 22, 0.92)';
      ctx.strokeText(pop.text, 0, 0);

      ctx.shadowColor = pop.color;
      ctx.shadowBlur = 12;
      ctx.fillStyle = pop.color;
      ctx.fillText(pop.text, 0, 0);
      ctx.restore();
    }

    ctx.restore();
  }

  // ============================================================================
  // Tactical Corner Radar Minimap
  // ============================================================================
  renderMinimap(minimapCanvas, state) {
    if (!minimapCanvas) return;
    const ctx = minimapCanvas.getContext('2d');
    if (!ctx) return;

    const w = minimapCanvas.width;
    const h = minimapCanvas.height;
    const sx = w / ARENA_W;
    const sy = h / ARENA_H;

    ctx.save();
    ctx.clearRect(0, 0, w, h);

    // Deep radar glass backdrop
    ctx.fillStyle = 'rgba(8, 13, 30, 0.88)';
    ctx.fillRect(0, 0, w, h);

    // Radar subtle crosshairs
    ctx.strokeStyle = 'rgba(0, 240, 255, 0.14)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(w * 0.5, 0);
    ctx.lineTo(w * 0.5, h);
    ctx.moveTo(0, h * 0.5);
    ctx.lineTo(w, h * 0.5);
    ctx.stroke();

    // Concentric orbital deck rings
    for (const ring of DECK_RINGS) {
      ctx.beginPath();
      ctx.arc(ring.x * sx, ring.y * sy, ring.r * sx, 0, TAU);
      ctx.strokeStyle = 'rgba(88, 148, 220, 0.24)';
      ctx.lineWidth = 1;
      ctx.stroke();
    }

    // Sudden Death storm boundary on minimap
    const roundTime = state?.roundTimer ?? state?.roundTime ?? ROUND_DURATION;
    const activeSD = Boolean(state?.suddenDeath || roundTime <= 0);
    const sdRadius =
      state?.suddenDeathRadius ??
      state?.stormRadius ??
      state?.safeRadius ??
      (activeSD ? Math.max(170, 920 + roundTime * 22) : null);
    if (activeSD && sdRadius !== null) {
      ctx.beginPath();
      ctx.arc(w * 0.5, h * 0.5, sdRadius * sx, 0, TAU);
      ctx.strokeStyle = 'rgba(255, 59, 92, 0.85)';
      ctx.lineWidth = 1.5;
      ctx.stroke();
    }

    // Holographic barriers
    const stateBarriers = state?.barriers || [];
    for (let i = 0; i < BARRIER_DEFS.length; i++) {
      const def = BARRIER_DEFS[i];
      const sb = stateBarriers[i] || {};
      const alive =
        sb.active !== undefined ? sb.active : sb.alive !== undefined ? sb.alive : (sb.hp ?? 1) > 0;
      ctx.fillStyle = alive ? 'rgba(0, 240, 255, 0.72)' : 'rgba(100, 120, 160, 0.22)';
      ctx.fillRect(
        ((sb.x ?? def.x) - (sb.w ?? def.w) * 0.5) * sx,
        ((sb.y ?? def.y) - (sb.h ?? def.h) * 0.5) * sy,
        Math.max(2, (sb.w ?? def.w) * sx),
        Math.max(2, (sb.h ?? def.h) * sy)
      );
    }

    // Relay Pylons
    const statePylons = state?.pylons || [];
    for (let i = 0; i < PYLON_DEFS.length; i++) {
      const def = PYLON_DEFS[i];
      const sp = statePylons[i] || {};
      const excited =
        (sp.empCharge ?? sp.charge ?? 0) > 0.05 || (sp.sonicCharge ?? sp.pulseTimer ?? 0) > 0.05;
      ctx.fillStyle = excited ? '#E0AAFF' : def.isCore ? '#00F0FF' : '#FFB84D';
      ctx.beginPath();
      ctx.arc(def.x * sx, def.y * sy, Math.max(2.5, def.radius * sx * 0.9), 0, TAU);
      ctx.fill();
    }

    // Powerup Pods (pulsing diamonds)
    const powerups = state?.powerups || state?.pods || [];
    for (const pod of powerups) {
      if (!pod) continue;
      const meta = POWERUP_TYPES[pod.type] || {};
      ctx.save();
      ctx.translate(pod.x * sx, pod.y * sy);
      ctx.rotate(Math.PI * 0.25);
      ctx.fillStyle = pod.color || meta.color || '#3dff9a';
      ctx.fillRect(-3, -3, 6, 6);
      ctx.restore();
    }

    // Active EMP rings & Rail beams on radar
    const emps = state?.empWaves || state?.emps || state?.empRings || [];
    for (const emp of emps) {
      if (!emp) continue;
      ctx.beginPath();
      ctx.arc(emp.x * sx, emp.y * sy, (emp.radius || 80) * sx, 0, TAU);
      ctx.strokeStyle = 'rgba(199, 125, 255, 0.8)';
      ctx.lineWidth = 1.4;
      ctx.stroke();
    }

    const rails = state?.railBeams || state?.rails || state?.beams || [];
    for (const beam of rails) {
      if (!beam) continue;
      const ep = this._resolveRailEndpoints(beam);
      ctx.strokeStyle = '#FFFFFF';
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.moveTo(ep.x1 * sx, ep.y1 * sy);
      ctx.lineTo(ep.x2 * sx, ep.y2 * sy);
      ctx.stroke();
    }

    // Jets as crisp directional radar chevrons
    const jets = state?.jets || state?.players || [];
    for (let i = 0; i < Math.min(2, jets.length); i++) {
      const jet = jets[i];
      if (!jet) continue;
      const alive = jet.alive !== undefined ? jet.alive : (jet.hp ?? 1) > 0;
      if (!alive) continue;

      const idx = jet.id ?? i;
      const theme = PLAYER_THEMES[idx] || PLAYER_THEMES[i];
      ctx.save();
      ctx.translate(jet.x * sx, jet.y * sy);
      ctx.rotate(jet.angle ?? 0);
      ctx.fillStyle = theme.primary;
      ctx.shadowColor = theme.primary;
      ctx.shadowBlur = 6;
      ctx.beginPath();
      ctx.moveTo(6.5, 0);
      ctx.lineTo(-4.5, -4.2);
      ctx.lineTo(-2.5, 0);
      ctx.lineTo(-4.5, 4.2);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    }

    // Tactical radar border frame
    ctx.strokeStyle = 'rgba(0, 240, 255, 0.45)';
    ctx.lineWidth = 1.5;
    ctx.strokeRect(0.75, 0.75, w - 1.5, h - 1.5);

    ctx.restore();
  }

  destroy() {
    if (this._resizeObserver) {
      this._resizeObserver.disconnect();
      this._resizeObserver = null;
    }
    if (typeof window !== 'undefined' && this._onWindowResize) {
      window.removeEventListener('resize', this._onWindowResize);
      this._onWindowResize = null;
    }
    if (this.lighting) {
      this.lighting.destroy();
    }
  }
}
