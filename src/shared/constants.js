// Shared constants for STRATOS DUEL (2D Futuristic 1v1 Fighter Jet Game)

export const ARENA_W = 1600;
export const ARENA_H = 1000;
export const TICK_RATE = 60;
export const FIXED_DT = 1 / TICK_RATE;
export const ROUNDS_TO_WIN = 2; // Best of 3
export const ROUND_DURATION = 90; // seconds before Sudden Death storm closes in

export const JET_CONFIG = {
  radius: 22,
  spriteSize: 78,
  maxHp: 100,
  maxShield: 100,
  shieldRegenRate: 7.5, // per sec after delay
  shieldRegenDelay: 3.4,
  accel: 920,
  reverseAccel: 420,
  maxSpeed: 520,
  dashSpeed: 980,
  dashDuration: 0.24,
  drag: 0.984, // smooth high-G space/stratospheric drift
  turnSpeed: 4.15, // rad/sec
  empSlowFactor: 0.52,
  empScrambleDuration: 2.0,
};

export const WEAPONS = {
  laser: {
    cooldown: 0.16,
    speed: 1120,
    damage: 9,
    life: 1.15,
    radius: 6,
    railChargeTime: 0.52,
    railDamage: 26,
    railRange: 1150,
    railCooldown: 0.55,
  },
  emp: {
    cooldown: 5.5,
    radius: 245,
    damage: 14,
    shieldDamage: 38,
    pylonChainRange: 440,
    pylonChainDamage: 12,
  },
  shield: {
    cooldown: 4.2,
    duration: 1.15,
    parryWindow: 0.30,
    reflectSpeedMult: 1.55,
    reflectDamageMult: 1.65,
  },
  sonic: {
    cooldown: 4.8,
    maxRadius: 310,
    coneHalfAngle: Math.PI * 0.34, // ~61 deg half-angle cone
    damage: 13,
    knockback: 760,
    life: 0.42,
  },
  dash: {
    cooldown: 2.6,
  },
};

export const STREAK_CONFIG = {
  decayTime: 4.8,
  tiers: [
    { hits: 3, id: 1, name: 'OVERCHARGE I', subtitle: 'RAPID PULSE + POD DROP', color: '#38f9ff' },
    { hits: 5, id: 2, name: 'PRISM SURGE II', subtitle: 'TRIPLE LASER + TURBO', color: '#ffb84d' },
    { hits: 8, id: 3, name: 'APEX OVERDRIVE', subtitle: 'MAXIMUM STRATOS CORE', color: '#ff3b7f' },
  ],
};

export const POWERUP_TYPES = {
  OVERDRIVE: {
    id: 'OVERDRIVE',
    label: 'PRISM OVERDRIVE',
    short: 'PRISM',
    duration: 8.5,
    color: '#ff9d2e',
    glow: 'rgba(255, 157, 46, 0.9)',
  },
  AEGIS_CORE: {
    id: 'AEGIS_CORE',
    label: 'AEGIS REFLECTOR',
    short: 'AEGIS',
    duration: 7.5,
    color: '#38f9ff',
    glow: 'rgba(56, 249, 255, 0.9)',
  },
  TEMPEST_EMP: {
    id: 'TEMPEST_EMP',
    label: 'TEMPEST ARC',
    short: 'TEMPEST',
    duration: 8.0,
    color: '#b967ff',
    glow: 'rgba(185, 103, 255, 0.9)',
  },
  SONIC_NOVA: {
    id: 'SONIC_NOVA',
    label: 'SONIC NOVA',
    short: 'SONIC',
    duration: 7.5,
    color: '#ffe066',
    glow: 'rgba(255, 224, 102, 0.9)',
  },
  NANITE_REPAIR: {
    id: 'NANITE_REPAIR',
    label: 'NANITE HULL +35',
    short: 'REPAIR',
    duration: 0,
    healAmount: 35,
    color: '#3dff9a',
    glow: 'rgba(61, 255, 154, 0.9)',
  },
};

export const PLAYER_THEMES = [
  {
    id: 0,
    callsign: 'INTERCEPTOR',
    subtitle: 'P1 // FORWARD-SWEPT STEALTH',
    primary: '#00F0FF',
    secondary: '#FFFFFF',
    accent: '#0088FF',
    hullDark: '#102B4C',
    thruster: '#00F0FF',
    rail: '#8CF9FF',
  },
  {
    id: 1,
    callsign: 'STRIKER',
    subtitle: 'P2 // SPLIT-DELTA PLASMA',
    primary: '#FF3300',
    secondary: '#FF9900',
    accent: '#7B2CBF',
    hullDark: '#15151A',
    thruster: '#FF9900',
    rail: '#FF6B3D',
  },
];
