// Network & Input Protocol for STRATOS DUEL

export const MSG_TYPES = {
  HELLO: 'HELLO',
  WELCOME: 'WELCOME',
  INPUT: 'INPUT',
  SNAPSHOT: 'SNAPSHOT',
  REMATCH: 'REMATCH',
  PING: 'PING',
  PONG: 'PONG',
  START_MATCH: 'START_MATCH',
};

export function createEmptyInput() {
  return {
    thrust: false,
    brake: false,
    left: false,
    right: false,
    fire: false,
    emp: false,
    shield: false,
    sonic: false,
    dash: false,
    aimAngle: null, // optional mouse-aim target angle (radians)
    seq: 0,
  };
}

// Generate short human-friendly 6-char room code (no ambiguous O/0/I/1)
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

export function generateRoomCode() {
  let code = '';
  for (let i = 0; i < 6; i++) {
    code += CODE_ALPHABET[Math.floor(Math.random() * CODE_ALPHABET.length)];
  }
  return code;
}

export function normalizeRoomCode(raw) {
  return String(raw || '')
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
    .slice(0, 6);
}

// Prefix PeerJS IDs to prevent collisions on the public PeerJS broker
export const PEER_PREFIX = 'stratos-duel-v1-';

export function roomCodeToPeerId(code) {
  return PEER_PREFIX + normalizeRoomCode(code);
}
