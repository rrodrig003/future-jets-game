// Exact spatial layout plan for AETHER VANGUARD arena (1600 x 1000)
// Follows Kevin Ngo's Ch. 3 "Paint over a plan": pixel-verified 1:1 alignment
// with assets/arena-diffuse.png and assets/arena-normal.png.

export const SPAWN_POINTS = [
  { x: 211, y: 520, angle: 0 },        // P1 Left Cyan Launch Pad
  { x: 1407, y: 520, angle: Math.PI }, // P2 Right Crimson Launch Pad
];

// Reactive Electromagnetic / Sonic Relay Pylons
// Hitting these with EMP chains lightning; hitting with Sonic emits a resonant wave!
export const PYLON_DEFS = [
  { id: 'pylon-nw', x: 438, y: 276, radius: 42 },
  { id: 'pylon-ne', x: 1161, y: 276, radius: 42 },
  { id: 'pylon-sw', x: 438, y: 768, radius: 42 },
  { id: 'pylon-se', x: 1161, y: 768, radius: 42 },
  { id: 'pylon-core', x: 800, y: 520, radius: 54, isCore: true },
];

// Destructible Floating Holographic Energy Cover Barriers
// Absorb lasers, crack with hit flashes, shatter into glowing shards, and rebuild after 12s.
export const BARRIER_DEFS = [
  { id: 'bar-top', x: 800, y: 196, w: 170, h: 24, angle: 0, maxHp: 65 },
  { id: 'bar-bot', x: 800, y: 846, w: 170, h: 24, angle: 0, maxHp: 65 },
  { id: 'bar-left', x: 294, y: 520, w: 24, h: 152, angle: 0, maxHp: 65 },
  { id: 'bar-right', x: 1306, y: 520, w: 24, h: 152, angle: 0, maxHp: 65 },
];

// Orbital Powerup Drop Pads (glow when powerup warps in after hit streaks or intervals)
export const POWERUP_PADS = [
  { id: 'pad-n', x: 800, y: 327, radius: 30 },
  { id: 'pad-s', x: 800, y: 718, radius: 30 },
  { id: 'pad-w', x: 600, y: 521, radius: 30 },
  { id: 'pad-e', x: 1001, y: 521, radius: 30 },
];

// Visual deck rings (used by fallback procedural renderer & sudden death center)
export const DECK_RINGS = [
  { x: 800, y: 520, r: 445 },
  { x: 800, y: 520, r: 245 },
  { x: 800, y: 520, r: 96 },
];
