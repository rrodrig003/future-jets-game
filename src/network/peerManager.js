// Serverless 1v1 WebRTC P2P Multiplayer Manager for AETHER VANGUARD / STRATOS DUEL
// Powered by PeerJS (loaded via CDN into window.Peer) with Google STUN servers.
// Pure ES Module — zero build step, works natively on static HTTPS GitHub Pages.

import {
  MSG_TYPES,
  generateRoomCode,
  normalizeRoomCode,
  roomCodeToPeerId,
} from '../shared/protocol.js';

const PEER_CONFIG = {
  debug: 0,
  config: {
    iceServers: [
      { urls: 'stun:stun.l.google.com:19302' },
      { urls: 'stun:stun1.l.google.com:19302' },
      { urls: 'stun:stun2.l.google.com:19302' },
    ],
  },
};

const MAX_CREATE_RETRIES = 5;
const CREATE_TIMEOUT_MS = 12000;
const JOIN_TIMEOUT_MS = 12000;
const PING_INTERVAL_MS = 2000;
const CONNECTION_STALE_MS = 10000;
const INPUT_MIN_INTERVAL_MS = 1000 / 60; // Up to 60Hz input stream
const INPUT_HEARTBEAT_MS = 120; // Periodic keepalive even if input unchanged
const DEFAULT_SNAPSHOT_HZ = 35; // 30-40Hz authoritative host snapshot broadcast
const MAX_BUFFERED_AMOUNT = 65536; // Avoid WebRTC DataChannel bufferbloat

function nowMs() {
  return typeof performance !== 'undefined' && typeof performance.now === 'function'
    ? performance.now()
    : Date.now();
}

function buildInviteUrl(roomCode) {
  if (typeof window === 'undefined' || !window.location) {
    return `?room=${roomCode}`;
  }
  try {
    const url = new URL(window.location.href);
    url.searchParams.set('room', roomCode);
    url.hash = '';
    return url.toString();
  } catch {
    return `?room=${roomCode}`;
  }
}

/**
 * Extracts and normalizes a 6-character ?room=CODE parameter from a URL (defaults to window.location.href).
 */
export function getRoomCodeFromUrl(href) {
  const rawHref =
    href ?? (typeof window !== 'undefined' && window.location ? window.location.href : '');
  if (!rawHref) return '';
  try {
    const url = new URL(rawHref);
    const code = normalizeRoomCode(url.searchParams.get('room'));
    return code.length === 6 ? code : '';
  } catch {
    return '';
  }
}

function formatPeerError(err, fallback = 'Connection error occurred.') {
  const type = err?.type || '';
  switch (type) {
    case 'peer-unavailable':
      return 'Room not found. Double-check the 6-character code.';
    case 'unavailable-id':
      return 'Room code already in use. Retrying...';
    case 'browser-incompatible':
      return 'Your browser does not support WebRTC peer-to-peer connections.';
    case 'network':
    case 'socket-error':
    case 'socket-closed':
    case 'server-error':
      return 'Signaling server unreachable. Check your internet connection and retry.';
    case 'webrtc':
      return 'WebRTC P2P connection failed (network firewall or NAT restriction).';
    default:
      return err?.message || fallback;
  }
}

function compactInputPayload(input, fallbackSeq) {
  const rawAngle = input?.aimAngle;
  const aimAngle =
    typeof rawAngle === 'number' && Number.isFinite(rawAngle)
      ? Math.round(rawAngle * 1000) / 1000
      : null;

  return {
    thrust: Boolean(input?.thrust),
    brake: Boolean(input?.brake),
    left: Boolean(input?.left),
    right: Boolean(input?.right),
    fire: Boolean(input?.fire),
    emp: Boolean(input?.emp),
    shield: Boolean(input?.shield),
    sonic: Boolean(input?.sonic),
    dash: Boolean(input?.dash),
    aimAngle,
    seq: typeof input?.seq === 'number' ? input.seq : fallbackSeq,
  };
}

function isInputStateEqual(a, b) {
  if (!a || !b) return false;
  return (
    a.thrust === b.thrust &&
    a.brake === b.brake &&
    a.left === b.left &&
    a.right === b.right &&
    a.fire === b.fire &&
    a.emp === b.emp &&
    a.shield === b.shield &&
    a.sonic === b.sonic &&
    a.dash === b.dash &&
    a.aimAngle === b.aimAngle
  );
}

function hasRisingActionEdge(prev, next) {
  if (!next) return false;
  if (!prev) {
    return next.fire || next.emp || next.shield || next.sonic || next.dash;
  }
  return (
    (next.fire && !prev.fire) ||
    (next.emp && !prev.emp) ||
    (next.shield && !prev.shield) ||
    (next.sonic && !prev.sonic) ||
    (next.dash && !prev.dash)
  );
}

export class PeerManager {
  /**
   * @param {Object} callbacks
   * @param {Function} [callbacks.onStatus] - (message, state) => void
   * @param {Function} [callbacks.onConnected] - ({ role, roomCode, peerId }) => void
   * @param {Function} [callbacks.onDisconnected] - (reason) => void
   * @param {Function} [callbacks.onInput] - (inputObj) => void
   * @param {Function} [callbacks.onSnapshot] - (snapshotObj) => void
   * @param {Function} [callbacks.onRematch] - ({ confirmed, bothReady, epoch }) => void
   * @param {Function} [callbacks.onRematchRequested] - ({ localReady, remoteReady }) => void
   * @param {Function} [callbacks.onStartMatch] - (payload) => void
   * @param {Function} [callbacks.onPing] - (pingMs) => void
   * @param {Function} [callbacks.onError] - (message, err) => void
   * @param {Object} [options]
   * @param {number} [options.snapshotHz=35] - Host snapshot broadcast rate (30-40Hz)
   */
  constructor(callbacks = {}, options = {}) {
    this.callbacks = {
      onStatus: callbacks.onStatus || null,
      onConnected: callbacks.onConnected || null,
      onDisconnected: callbacks.onDisconnected || null,
      onInput: callbacks.onInput || null,
      onSnapshot: callbacks.onSnapshot || null,
      onRematch: callbacks.onRematch || null,
      onRematchRequested: callbacks.onRematchRequested || null,
      onStartMatch: callbacks.onStartMatch || null,
      onPing: callbacks.onPing || null,
      onError: callbacks.onError || null,
    };

    const hz = Number(options.snapshotHz) || DEFAULT_SNAPSHOT_HZ;
    this.snapshotIntervalMs = 1000 / Math.max(15, Math.min(60, hz));

    this.peer = null;
    this.conn = null;
    this.role = null; // 'host' | 'guest' | null
    this.roomCode = null;
    this.inviteUrl = null;
    this.connected = false;
    this.state = 'idle';
    this.pingMs = 0;

    // Rematch coordination state
    this.localRematchReady = false;
    this.remoteRematchReady = false;
    this._rematchEpoch = 0;

    // Internal rate-limiting & lifecycle state
    this._sessionId = 0;
    this._disconnectNotified = false;
    this._pingTimer = null;
    this._initialPingTimer = null;
    this._connectTimeout = null;
    this._inputFlushTimer = null;
    this._lastMessageAt = 0;
    this._lastInputSentAt = 0;
    this._lastInputSent = null;
    this._pendingInput = null;
    this._inputSeq = 0;
    this._lastSnapshotSentAt = 0;
  }

  _getPeerConstructor() {
    const PeerCtor =
      (typeof window !== 'undefined' && window.Peer) ||
      (typeof globalThis !== 'undefined' && globalThis.Peer) ||
      null;

    if (typeof PeerCtor !== 'function') {
      const msg =
        'PeerJS multiplayer library failed to load. Check your internet connection or ad-blocker and reload the page.';
      this._emitStatus(msg, 'error');
      this._emitError(msg, new Error('PeerJS CDN unavailable'));
      return null;
    }
    return PeerCtor;
  }

  _emitStatus(message, state = this.state) {
    this.state = state;
    if (typeof this.callbacks.onStatus === 'function') {
      this.callbacks.onStatus(message, state);
    }
  }

  _emitError(message, err = null) {
    if (typeof this.callbacks.onError === 'function') {
      this.callbacks.onError(message, err);
    }
  }

  _clearTimers() {
    if (this._pingTimer) {
      clearInterval(this._pingTimer);
      this._pingTimer = null;
    }
    if (this._initialPingTimer) {
      clearTimeout(this._initialPingTimer);
      this._initialPingTimer = null;
    }
    if (this._connectTimeout) {
      clearTimeout(this._connectTimeout);
      this._connectTimeout = null;
    }
    if (this._inputFlushTimer) {
      clearTimeout(this._inputFlushTimer);
      this._inputFlushTimer = null;
    }
  }

  _teardownResources() {
    this._sessionId += 1;
    this._clearTimers();

    const conn = this.conn;
    this.conn = null;
    if (conn) {
      try {
        conn.removeAllListeners?.();
        conn.close?.();
      } catch {
        // Ignore teardown errors
      }
    }

    const peer = this.peer;
    this.peer = null;
    if (peer) {
      try {
        peer.removeAllListeners?.();
        peer.destroy?.();
      } catch {
        // Ignore teardown errors
      }
    }

    this.connected = false;
    this.role = null;
    this.roomCode = null;
    this.inviteUrl = null;
    this.pingMs = 0;
    this.localRematchReady = false;
    this.remoteRematchReady = false;
    this._rematchEpoch = 0;
    this._disconnectNotified = false;
    this._lastMessageAt = 0;
    this._lastInputSentAt = 0;
    this._lastInputSent = null;
    this._pendingInput = null;
    this._inputSeq = 0;
    this._lastSnapshotSentAt = 0;
  }

  /**
   * Host creates a new 1v1 room with a short 6-character invite code and direct invite URL.
   * Automatically retries if the generated PeerJS ID is already taken.
   * @returns {Promise<{ roomCode: string, inviteUrl: string }>}
   */
  async createRoom() {
    this._teardownResources();
    const PeerCtor = this._getPeerConstructor();
    if (!PeerCtor) {
      throw new Error('PeerJS library not loaded.');
    }

    const sessionId = this._sessionId;
    this.role = 'host';
    this._emitStatus('Creating room...', 'creating');

    let lastError = null;
    for (let attempt = 0; attempt < MAX_CREATE_RETRIES; attempt++) {
      if (sessionId !== this._sessionId) {
        throw new Error('Room creation cancelled.');
      }

      const code = generateRoomCode();
      const peerId = roomCodeToPeerId(code);

      try {
        const peer = await this._openPeerWithId(PeerCtor, peerId, sessionId, CREATE_TIMEOUT_MS);
        if (sessionId !== this._sessionId) {
          peer.destroy?.();
          throw new Error('Room creation cancelled.');
        }

        this.peer = peer;
        this.roomCode = code;
        this.inviteUrl = buildInviteUrl(code);

        this._bindHostPeerListeners(peer, sessionId);
        this._emitStatus(`Room ${code} ready — waiting for opponent...`, 'waiting');

        return {
          roomCode: this.roomCode,
          inviteUrl: this.inviteUrl,
        };
      } catch (err) {
        lastError = err;
        if (err?.type === 'unavailable-id' && attempt < MAX_CREATE_RETRIES - 1) {
          continue;
        }
        break;
      }
    }

    const msg = formatPeerError(lastError, 'Could not create room. Please try again.');
    this._teardownResources();
    this._emitStatus(msg, 'error');
    this._emitError(msg, lastError);
    throw lastError || new Error(msg);
  }

  _openPeerWithId(PeerCtor, peerId, sessionId, timeoutMs) {
    return new Promise((resolve, reject) => {
      let settled = false;
      const peer = peerId ? new PeerCtor(peerId, PEER_CONFIG) : new PeerCtor(undefined, PEER_CONFIG);

      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        try {
          peer.destroy?.();
        } catch {
          // Ignore
        }
        const err = new Error('Timed out connecting to matchmaking broker.');
        err.type = 'network';
        reject(err);
      }, timeoutMs);

      const cleanupStartup = () => {
        clearTimeout(timer);
        peer.off?.('open', onOpen);
        peer.off?.('error', onError);
      };

      const onOpen = () => {
        if (settled) return;
        settled = true;
        cleanupStartup();
        if (sessionId !== this._sessionId) {
          peer.destroy?.();
          reject(new Error('Cancelled.'));
          return;
        }
        resolve(peer);
      };

      const onError = (err) => {
        if (settled) return;
        settled = true;
        cleanupStartup();
        try {
          peer.destroy?.();
        } catch {
          // Ignore
        }
        reject(err);
      };

      peer.on('open', onOpen);
      peer.on('error', onError);
    });
  }

  _bindHostPeerListeners(peer, sessionId) {
    peer.on('connection', (conn) => {
      if (sessionId !== this._sessionId) {
        try {
          conn.close?.();
        } catch {
          // Ignore
        }
        return;
      }

      // Enforce 1v1: reject extra connections if already matched
      if (this.conn && this.connected) {
        try {
          conn.close?.();
        } catch {
          // Ignore
        }
        return;
      }

      this._attachConnection(conn, sessionId);
    });

    peer.on('disconnected', () => {
      if (sessionId !== this._sessionId) return;
      // If still waiting for a guest to arrive, attempt to reconnect to signaling broker
      if (!this.connected && this.peer && !this.peer.destroyed) {
        try {
          this.peer.reconnect();
        } catch {
          // Ignore
        }
      }
    });

    peer.on('error', (err) => {
      if (sessionId !== this._sessionId) return;
      // Ignore signaling broker blips once the direct WebRTC DataChannel is already established
      if (this.connected && err?.type !== 'webrtc') {
        return;
      }
      const msg = formatPeerError(err);
      this._emitError(msg, err);
      if (!this.connected) {
        this._emitStatus(msg, 'error');
      }
    });
  }

  /**
   * Guest joins an existing room using a 6-character room code.
   * @param {string} rawCode
   * @returns {Promise<{ roomCode: string, role: 'guest' }>}
   */
  async joinRoom(rawCode) {
    const code = normalizeRoomCode(rawCode);
    if (code.length !== 6) {
      const msg = 'Enter a valid 6-character room code.';
      this._emitStatus(msg, 'error');
      this._emitError(msg, new Error(msg));
      throw new Error(msg);
    }

    this._teardownResources();
    const PeerCtor = this._getPeerConstructor();
    if (!PeerCtor) {
      throw new Error('PeerJS library not loaded.');
    }

    const sessionId = this._sessionId;
    this.role = 'guest';
    this.roomCode = code;
    this.inviteUrl = buildInviteUrl(code);
    this._emitStatus('Connecting...', 'connecting');

    return new Promise((resolve, reject) => {
      let settled = false;
      const peer = new PeerCtor(undefined, PEER_CONFIG);
      this.peer = peer;

      const failJoin = (statusMsg, errorMsg, err) => {
        if (settled || sessionId !== this._sessionId) return;
        settled = true;
        this._teardownResources();
        this._emitStatus(statusMsg, 'error');
        this._emitError(errorMsg || statusMsg, err);
        reject(err || new Error(errorMsg || statusMsg));
      };

      this._connectTimeout = setTimeout(() => {
        failJoin(
          'Connection timed out',
          'Connection timed out after 12s. Room may be closed or blocked by a firewall.',
          new Error('Connection timed out')
        );
      }, JOIN_TIMEOUT_MS);

      peer.on('error', (err) => {
        if (sessionId !== this._sessionId) return;
        if (!settled) {
          if (err?.type === 'peer-unavailable') {
            failJoin('Room not found', 'Room not found. Double-check the 6-character code.', err);
          } else {
            const msg = formatPeerError(err, 'Failed to join room.');
            failJoin(msg, msg, err);
          }
          return;
        }
        // Once connected via WebRTC DataChannel, ignore signaling errors
        if (this.connected && err?.type !== 'webrtc') {
          return;
        }
        this._emitError(formatPeerError(err), err);
      });

      peer.on('open', () => {
        if (settled || sessionId !== this._sessionId) return;

        const targetPeerId = roomCodeToPeerId(code);
        const conn = peer.connect(targetPeerId, {
          reliable: true,
          serialization: 'json',
        });

        this._attachConnection(conn, sessionId, {
          onOpenSuccess: () => {
            if (settled || sessionId !== this._sessionId) return;
            settled = true;
            if (this._connectTimeout) {
              clearTimeout(this._connectTimeout);
              this._connectTimeout = null;
            }
            resolve({ roomCode: code, role: 'guest' });
          },
          onOpenFailure: (err) => {
            const msg = formatPeerError(err, 'Unable to connect to host.');
            failJoin(msg, msg, err);
          },
        });
      });
    });
  }

  _attachConnection(conn, sessionId, lifecycleHooks = {}) {
    this.conn = conn;
    this._disconnectNotified = false;

    const finalizeOpen = () => {
      if (sessionId !== this._sessionId || this.connected) return;
      this.connected = true;
      this._lastMessageAt = nowMs();

      // Handshake packet
      if (this.role === 'guest') {
        this._sendRaw({ t: MSG_TYPES.HELLO, v: 1, roomCode: this.roomCode });
      } else if (this.role === 'host') {
        this._sendRaw({ t: MSG_TYPES.WELCOME, v: 1, roomCode: this.roomCode });
      }

      this._startPingLoop(sessionId);
      this._emitStatus('Connected!', 'connected');

      lifecycleHooks.onOpenSuccess?.();

      if (typeof this.callbacks.onConnected === 'function') {
        this.callbacks.onConnected({
          role: this.role,
          roomCode: this.roomCode,
          peerId: conn.peer,
        });
      }
    };

    if (conn.open) {
      finalizeOpen();
    } else {
      conn.on('open', finalizeOpen);
    }

    conn.on('data', (packet) => {
      if (sessionId !== this._sessionId) return;
      this._lastMessageAt = nowMs();
      this._handleIncoming(packet);
    });

    conn.on('close', () => {
      if (sessionId !== this._sessionId) return;
      if (!this.connected && lifecycleHooks.onOpenFailure) {
        lifecycleHooks.onOpenFailure(new Error('Host closed connection.'));
        return;
      }
      this._handleDisconnect('Opponent disconnected.');
    });

    conn.on('error', (err) => {
      if (sessionId !== this._sessionId) return;
      if (!this.connected && lifecycleHooks.onOpenFailure) {
        lifecycleHooks.onOpenFailure(err);
        return;
      }
      this._emitError(formatPeerError(err, 'DataChannel error.'), err);
      this._handleDisconnect('Connection lost.');
    });

    // Monitor underlying RTCPeerConnection ICE state for fast drop detection
    const pc = conn.peerConnection;
    if (pc && typeof pc.addEventListener === 'function') {
      pc.addEventListener('iceconnectionstatechange', () => {
        if (sessionId !== this._sessionId || !this.connected) return;
        const iceState = pc.iceConnectionState;
        if (iceState === 'failed' || iceState === 'closed') {
          this._handleDisconnect('Peer connection lost.');
        }
      });
    }
  }

  _handleDisconnect(reason) {
    if (this._disconnectNotified) return;
    const wasConnected = this.connected;
    this._disconnectNotified = true;
    this.connected = false;
    this.localRematchReady = false;
    this.remoteRematchReady = false;
    this._clearTimers();

    if (wasConnected) {
      this._emitStatus(reason || 'Disconnected', 'disconnected');
      if (typeof this.callbacks.onDisconnected === 'function') {
        this.callbacks.onDisconnected(reason || 'Disconnected');
      }
    }
  }

  _sendRaw(payload) {
    if (!this.conn || !this.conn.open) return false;
    try {
      this.conn.send(payload);
      return true;
    } catch {
      return false;
    }
  }

  _getBufferedAmount() {
    try {
      return this.conn?.dataChannel?.bufferedAmount || 0;
    } catch {
      return 0;
    }
  }

  _handleIncoming(packet) {
    if (!packet || typeof packet !== 'object') return;
    const type = packet.t || packet.type;

    switch (type) {
      case MSG_TYPES.HELLO: {
        if (this.role === 'host') {
          this._sendRaw({ t: MSG_TYPES.WELCOME, v: 1, roomCode: this.roomCode });
        }
        break;
      }
      case MSG_TYPES.WELCOME: {
        break;
      }
      case MSG_TYPES.INPUT: {
        if (typeof this.callbacks.onInput === 'function' && packet.d) {
          this.callbacks.onInput(packet.d);
        }
        break;
      }
      case MSG_TYPES.SNAPSHOT: {
        if (typeof this.callbacks.onSnapshot === 'function' && packet.d) {
          this.callbacks.onSnapshot(packet.d);
        }
        break;
      }
      case MSG_TYPES.START_MATCH: {
        if (typeof this.callbacks.onStartMatch === 'function') {
          this.callbacks.onStartMatch(packet.d || {});
        }
        break;
      }
      case MSG_TYPES.REMATCH: {
        this._handleIncomingRematch(packet.d || {});
        break;
      }
      case MSG_TYPES.PING: {
        this._sendRaw({ t: MSG_TYPES.PONG, ts: packet.ts });
        break;
      }
      case MSG_TYPES.PONG: {
        if (typeof packet.ts === 'number') {
          const rtt = Math.max(0, Math.round(nowMs() - packet.ts));
          this.pingMs = rtt;
          if (typeof this.callbacks.onPing === 'function') {
            this.callbacks.onPing(rtt);
          }
        }
        break;
      }
      default:
        break;
    }
  }

  _startPingLoop(sessionId) {
    if (this._pingTimer) clearInterval(this._pingTimer);
    if (this._initialPingTimer) clearTimeout(this._initialPingTimer);

    const sendPing = () => {
      if (sessionId !== this._sessionId || !this.connected) return;
      if (this._lastMessageAt > 0 && nowMs() - this._lastMessageAt > CONNECTION_STALE_MS) {
        this._handleDisconnect('Connection timed out.');
        return;
      }
      this._sendRaw({ t: MSG_TYPES.PING, ts: nowMs() });
    };

    // Quick initial ping so HUD displays live latency right away
    this._initialPingTimer = setTimeout(sendPing, 250);
    this._pingTimer = setInterval(sendPing, PING_INTERVAL_MS);
  }

  /**
   * Guest streams latest compact input state to Host.
   * Deduplicates unchanged frames (with 120ms heartbeat) and caps stream cleanly at 60Hz,
   * while immediately flushing rising combat action edges (fire/emp/shield/sonic/dash).
   */
  sendInput(inputObj) {
    if (!this.connected || !this.conn?.open || !inputObj) return false;

    const now = nowMs();
    const compact = compactInputPayload(inputObj, ++this._inputSeq);
    const sameAsLast = isInputStateEqual(this._lastInputSent, compact);
    const elapsed = now - this._lastInputSentAt;

    if (sameAsLast && elapsed < INPUT_HEARTBEAT_MS) {
      return false;
    }

    const urgentEdge = hasRisingActionEdge(this._lastInputSent, compact);

    if (urgentEdge || elapsed >= INPUT_MIN_INTERVAL_MS) {
      if (this._inputFlushTimer) {
        clearTimeout(this._inputFlushTimer);
        this._inputFlushTimer = null;
      }
      this._pendingInput = null;
      return this._transmitInput(compact, now);
    }

    // Defer until the 60Hz slot opens so rapid updates coalesce without dropping latest state
    this._pendingInput = compact;
    if (!this._inputFlushTimer) {
      const delay = Math.max(1, Math.ceil(INPUT_MIN_INTERVAL_MS - elapsed));
      const sessionId = this._sessionId;
      this._inputFlushTimer = setTimeout(() => {
        this._inputFlushTimer = null;
        if (sessionId !== this._sessionId || !this._pendingInput) return;
        const pending = this._pendingInput;
        this._pendingInput = null;
        this._transmitInput(pending, nowMs());
      }, delay);
    }
    return false;
  }

  _transmitInput(compact, timestamp) {
    const sent = this._sendRaw({ t: MSG_TYPES.INPUT, d: compact });
    if (sent) {
      this._lastInputSent = compact;
      this._lastInputSentAt = timestamp;
    }
    return sent;
  }

  /**
   * Host broadcasts authoritative simulation snapshot to Guest (~30-40Hz).
   * Pass force=true for immediate phase/round/victory state transitions.
   */
  sendSnapshot(snapshotObj, force = false) {
    if (!this.connected || !this.conn?.open || !snapshotObj) return false;

    const now = nowMs();
    if (!force && now - this._lastSnapshotSentAt < this.snapshotIntervalMs) {
      return false;
    }

    // Backpressure protection: skip non-critical snapshot if WebRTC send buffer is backed up
    if (!force && this._getBufferedAmount() > MAX_BUFFERED_AMOUNT) {
      return false;
    }

    const sent = this._sendRaw({ t: MSG_TYPES.SNAPSHOT, d: snapshotObj });
    if (sent) {
      this._lastSnapshotSentAt = now;
    }
    return sent;
  }

  /**
   * Optional host signal to start/sync match configuration.
   */
  sendStartMatch(payload = {}) {
    if (!this.connected || !this.conn?.open) return false;
    return this._sendRaw({ t: MSG_TYPES.START_MATCH, d: payload });
  }

  /**
   * Coordinates a synchronized Best-of-3 rematch between both peers.
   * Safe against simultaneous clicks via epoch tracking: onRematch fires once on both peers
   * as soon as both have requested a rematch.
   */
  sendRematch() {
    if (!this.connected || !this.conn?.open) {
      return { localReady: false, remoteReady: false, confirmed: false };
    }

    this.localRematchReady = true;
    const epoch = this._rematchEpoch;

    if (this.remoteRematchReady) {
      // Opponent was already waiting — confirm and start simultaneously on both peers
      this._sendRaw({ t: MSG_TYPES.REMATCH, d: { ready: true, confirmed: true, epoch } });
      this._completeRematch(epoch);
      return { localReady: true, remoteReady: true, confirmed: true, epoch };
    }

    this._sendRaw({ t: MSG_TYPES.REMATCH, d: { ready: true, confirmed: false, epoch } });
    this._emitStatus('Rematch requested — waiting for opponent...', 'connected');
    return { localReady: true, remoteReady: false, confirmed: false, epoch };
  }

  _handleIncomingRematch(data) {
    const incomingEpoch = typeof data.epoch === 'number' ? data.epoch : this._rematchEpoch;

    // Ignore duplicate confirmation packets for an already-completed rematch epoch
    if (incomingEpoch < this._rematchEpoch) {
      return;
    }

    if (data.confirmed) {
      this._completeRematch(incomingEpoch);
      return;
    }

    if (data.ready) {
      this.remoteRematchReady = true;
      if (this.localRematchReady) {
        // Simultaneous click! Confirm and trigger once.
        this._sendRaw({
          t: MSG_TYPES.REMATCH,
          d: { ready: true, confirmed: true, epoch: this._rematchEpoch },
        });
        this._completeRematch(this._rematchEpoch);
      } else {
        this._emitStatus('Opponent wants a rematch!', 'rematch_requested');
        if (typeof this.callbacks.onRematchRequested === 'function') {
          this.callbacks.onRematchRequested({
            localReady: false,
            remoteReady: true,
            epoch: this._rematchEpoch,
          });
        }
      }
    }
  }

  _completeRematch(epoch) {
    this._rematchEpoch = Math.max(this._rematchEpoch, epoch) + 1;
    this.localRematchReady = false;
    this.remoteRematchReady = false;
    this._emitStatus('Rematch starting!', 'connected');
    if (typeof this.callbacks.onRematch === 'function') {
      this.callbacks.onRematch({
        confirmed: true,
        bothReady: true,
        epoch: this._rematchEpoch,
      });
    }
  }

  resetRematchState() {
    this.localRematchReady = false;
    this.remoteRematchReady = false;
  }

  getRematchState() {
    return {
      localReady: this.localRematchReady,
      remoteReady: this.remoteRematchReady,
    };
  }

  /**
   * Cleanly closes all WebRTC connections, stops timers, and destroys the PeerJS instance.
   */
  destroy() {
    this._teardownResources();
    this.state = 'idle';
  }
}
