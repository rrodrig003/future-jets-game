// Dual-Transport 1v1 Multiplayer Manager for AETHER VANGUARD
// Primary: Direct WebRTC P2P via PeerJS (STUN + TURN ICE servers for lowest latency).
// Automatic Fallback: Firewall/NAT-proof TLS WebSocket Cloud Relay (MqttWssRelay)
// so two players on ANY router, cellular hotspot, VPN, or symmetric NAT always connect!

import {
  MSG_TYPES,
  generateRoomCode,
  normalizeRoomCode,
  roomCodeToPeerId,
} from '../shared/protocol.js';
import { MqttWssRelay, DEFAULT_BROKERS } from './wssRelay.js?v=22';

const PEER_CONFIG = {
  debug: 0,
  config: {
    iceServers: [
      { urls: 'stun:stun.l.google.com:19302' },
      { urls: 'stun:stun1.l.google.com:19302' },
      { urls: 'stun:stun2.l.google.com:19302' },
      { urls: 'stun:stun3.l.google.com:19302' },
      { urls: 'stun:stun.relay.metered.ca:80' },
      {
        urls: [
          'turn:standard.relay.metered.ca:80',
          'turn:standard.relay.metered.ca:80?transport=tcp',
          'turn:standard.relay.metered.ca:443',
          'turns:standard.relay.metered.ca:443?transport=tcp',
        ],
        username: 'openrelayproject',
        credential: 'openrelayproject',
      },
    ],
    iceCandidatePoolSize: 4,
  },
};

const MAX_CREATE_RETRIES = 5;
const CREATE_TIMEOUT_MS = 8000;
const WEBRTC_FAST_FALLBACK_MS = 2800; // Switch to Cloud Relay quickly if WebRTC NAT traversal stalls >2.8s
const RELAY_HANDSHAKE_TIMEOUT_MS = 9000;
const RELAY_HELLO_INTERVAL_MS = 550;
const PING_INTERVAL_MS = 2000;
const CONNECTION_STALE_MS = 12000;
const INPUT_MIN_INTERVAL_MS = 1000 / 60; // Up to 60Hz on WebRTC
const RELAY_INPUT_MIN_INTERVAL_MS = 1000 / 35; // Clean 35Hz cap on Cloud Relay
const INPUT_HEARTBEAT_MS = 140;
const DEFAULT_SNAPSHOT_HZ = 35;
const RELAY_SNAPSHOT_HZ = 24;
const MAX_BUFFERED_AMOUNT = 65536;

const MSG_BYE = 'BYE';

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
      return 'Signaling server unreachable. Trying cloud relay...';
    case 'webrtc':
      return 'Direct WebRTC blocked by NAT/firewall. Switching to cloud relay...';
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
    this.webrtcSnapshotIntervalMs = 1000 / Math.max(15, Math.min(60, hz));
    this.relaySnapshotIntervalMs = 1000 / RELAY_SNAPSHOT_HZ;
    this.snapshotIntervalMs = this.webrtcSnapshotIntervalMs;

    this.peer = null;
    this.conn = null;
    this.relay = null;
    this.standbyRelays = [];
    this.transport = null; // 'webrtc' | 'relay' | null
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
    this._relayHelloTimer = null;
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
    return typeof PeerCtor === 'function' ? PeerCtor : null;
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
    if (this._relayHelloTimer) {
      clearInterval(this._relayHelloTimer);
      this._relayHelloTimer = null;
    }
    if (this._inputFlushTimer) {
      clearTimeout(this._inputFlushTimer);
      this._inputFlushTimer = null;
    }
  }

  _closeWebRtcOnly() {
    const conn = this.conn;
    this.conn = null;
    if (conn) {
      try {
        conn.removeAllListeners?.();
        conn.close?.();
      } catch {
        // Ignore
      }
    }
    const peer = this.peer;
    this.peer = null;
    if (peer) {
      try {
        peer.removeAllListeners?.();
        peer.destroy?.();
      } catch {
        // Ignore
      }
    }
  }

  _closeRelayOnly(sendBye = false) {
    const allRelays = [this.relay, ...this.standbyRelays].filter(Boolean);
    this.relay = null;
    this.standbyRelays = [];
    const seen = new Set();
    for (const relay of allRelays) {
      if (seen.has(relay)) continue;
      seen.add(relay);
      if (sendBye && relay.open) {
        try {
          relay.send({ t: MSG_BYE });
        } catch {
          // Ignore
        }
      }
      relay.close();
    }
  }

  _teardownResources(sendBye = false) {
    this._sessionId += 1;
    this._clearTimers();

    if (sendBye && this.connected) {
      this._sendRaw({ t: MSG_BYE });
    }

    this._closeWebRtcOnly();
    this._closeRelayOnly(false);

    this.connected = false;
    this.transport = null;
    this.snapshotIntervalMs = this.webrtcSnapshotIntervalMs;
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

  _isTransportOpen() {
    if (this.transport === 'webrtc') {
      return Boolean(this.conn && this.conn.open);
    }
    if (this.transport === 'relay') {
      return Boolean(this.relay && this.relay.open);
    }
    return false;
  }

  /**
   * Host creates a new 1v1 room with a 6-char invite code.
   * Listens on BOTH direct WebRTC P2P (PeerJS) AND Cloud WSS Relay simultaneously
   * so guests can connect even through strict NAT / cellular / corporate firewalls!
   */
  async createRoom() {
    this._teardownResources();
    const sessionId = this._sessionId;
    this.role = 'host';
    this._emitStatus('Creating room...', 'creating');

    const code = generateRoomCode();
    this.roomCode = code;
    this.inviteUrl = buildInviteUrl(code);

    const PeerCtor = this._getPeerConstructor();

    // Start PeerJS WebRTC listener and Cloud WSS Relay listener in parallel
    const peerPromise = PeerCtor
      ? this._startHostPeer(PeerCtor, code, sessionId)
      : Promise.resolve({ ok: false, code });

    const relayPromise = this._startHostRelay(code, sessionId);

    const [peerRes, relayRes] = await Promise.all([peerPromise, relayPromise]);

    if (sessionId !== this._sessionId) {
      throw new Error('Room creation cancelled.');
    }

    if (!peerRes.ok && !relayRes.ok) {
      const msg = 'Could not reach matchmaking or cloud relay servers. Check your internet connection.';
      this._teardownResources();
      this._emitStatus(msg, 'error');
      this._emitError(msg);
      throw new Error(msg);
    }

    // If PeerJS retried with a different code, re-sync relay to that final code
    if (peerRes.ok && peerRes.code && peerRes.code !== code) {
      this.roomCode = peerRes.code;
      this.inviteUrl = buildInviteUrl(peerRes.code);
      this._closeRelayOnly(false);
      await this._startHostRelay(peerRes.code, sessionId);
    }

    const modeTag = peerRes.ok && relayRes.ok
      ? 'P2P + Cloud Relay active'
      : relayRes.ok
        ? 'Cloud Relay active'
        : 'P2P active';

    const readyStatus = `Awaiting challenger on channel ${this.roomCode} (${modeTag})...`;
    this._emitStatus(readyStatus, 'waiting');
    return {
      roomCode: this.roomCode,
      inviteUrl: this.inviteUrl,
      status: readyStatus,
    };
  }

  async _startHostPeer(PeerCtor, initialCode, sessionId) {
    let code = initialCode;
    for (let attempt = 0; attempt < MAX_CREATE_RETRIES; attempt++) {
      if (sessionId !== this._sessionId) return { ok: false, code };
      const peerId = roomCodeToPeerId(code);
      try {
        const peer = await this._openPeerWithId(PeerCtor, peerId, sessionId, CREATE_TIMEOUT_MS);
        if (sessionId !== this._sessionId) {
          peer.destroy?.();
          return { ok: false, code };
        }
        this.peer = peer;
        this._bindHostPeerListeners(peer, sessionId);
        return { ok: true, code };
      } catch (err) {
        if (err?.type === 'unavailable-id' && attempt < MAX_CREATE_RETRIES - 1) {
          code = generateRoomCode();
          continue;
        }
        return { ok: false, code };
      }
    }
    return { ok: false, code };
  }

  async _startHostRelay(code, sessionId) {
    // Connect to the top 2 public WSS brokers in parallel so host & guest always meet
    // even if one player's ISP/firewall blocks a specific broker!
    const hostBrokers = DEFAULT_BROKERS.slice(0, 2);
    const attempts = hostBrokers.map(async (brokerUrl) => {
      try {
        const relay = new MqttWssRelay({
          roomCode: code,
          role: 'host',
          brokers: [brokerUrl],
          onMessage: (packet) => {
            if (sessionId !== this._sessionId) return;
            this._handleHostRelayMessage(packet, sessionId, relay);
          },
          onClose: (reason) => {
            if (sessionId !== this._sessionId) return;
            if (this.connected && this.transport === 'relay' && this.relay === relay) {
              this._handleDisconnect(reason || 'Cloud relay disconnected.');
            }
          },
        });
        await relay.connect();
        if (sessionId !== this._sessionId) {
          relay.close();
          return null;
        }
        return relay;
      } catch {
        return null;
      }
    });

    const connectedRelays = (await Promise.all(attempts)).filter(Boolean);
    if (sessionId !== this._sessionId) {
      for (const r of connectedRelays) r.close();
      return { ok: false };
    }
    this.standbyRelays = connectedRelays;
    this.relay = connectedRelays[0] || null;
    return { ok: connectedRelays.length > 0 };
  }

  _handleHostRelayMessage(packet, sessionId, sourceRelay) {
    if (!packet || typeof packet !== 'object') return;
    const type = packet.t || packet.type;

    // Guest initiated connection via Cloud Relay!
    if (!this.connected && type === MSG_TYPES.HELLO) {
      this.relay = sourceRelay || this.relay;
      // Close any other unused standby relays
      for (const r of this.standbyRelays) {
        if (r && r !== this.relay) r.close();
      }
      this.standbyRelays = [];

      this.transport = 'relay';
      this.snapshotIntervalMs = this.relaySnapshotIntervalMs;
      this.connected = true;
      this._lastMessageAt = nowMs();
      this._disconnectNotified = false;

      // Close unused WebRTC listener cleanly now that Relay won
      this._closeWebRtcOnly();

      // Reply WELCOME immediately
      this._sendRaw({ t: MSG_TYPES.WELCOME, v: 2, roomCode: this.roomCode, transport: 'relay' });
      this._startPingLoop(sessionId);
      this._emitStatus('Connected via Cloud Relay!', 'connected');

      if (typeof this.callbacks.onConnected === 'function') {
        this.callbacks.onConnected({
          role: 'host',
          roomCode: this.roomCode,
          peerId: 'cloud-relay',
          transport: 'relay',
        });
      }
      return;
    }

    if (this.connected && this.transport === 'relay' && (!sourceRelay || sourceRelay === this.relay)) {
      this._lastMessageAt = nowMs();
      this._handleIncoming(packet);
    }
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
      if (this.connected) {
        try {
          conn.close?.();
        } catch {
          // Ignore
        }
        return;
      }

      this._attachWebRtcConnection(conn, sessionId);
    });

    peer.on('disconnected', () => {
      if (sessionId !== this._sessionId) return;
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
      // Ignore signaling errors if already connected OR if Cloud Relay is alive as backup
      if (this.connected || (this.relay && this.relay.open)) {
        return;
      }
      const msg = formatPeerError(err);
      this._emitError(msg, err);
      this._emitStatus(msg, 'error');
    });
  }

  /**
   * Guest joins an existing room using a 6-character code.
   * Tries direct WebRTC P2P first (4.5s window), then automatically fails over to
   * NAT/firewall-proof Cloud WSS Relay so connections succeed on every network!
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
    const sessionId = this._sessionId;
    this.role = 'guest';
    this.roomCode = code;
    this.inviteUrl = buildInviteUrl(code);
    this._emitStatus(`Connecting to ${code} via WebRTC P2P...`, 'connecting');

    const PeerCtor = this._getPeerConstructor();

    // 1) Try fast direct WebRTC P2P first (up to 4.5s)
    if (PeerCtor) {
      const webrtcResult = await this._tryGuestWebRtc(PeerCtor, code, sessionId);
      if (sessionId !== this._sessionId) {
        throw new Error('Connection cancelled.');
      }
      if (webrtcResult.connected) {
        return { roomCode: code, role: 'guest', transport: 'webrtc' };
      }
    }

    // 2) Automatic NAT-proof Cloud WSS Relay fallback!
    if (sessionId !== this._sessionId) {
      throw new Error('Connection cancelled.');
    }
    this._closeWebRtcOnly();
    this._emitStatus(`NAT/firewall detected — connecting to ${code} via Cloud Relay...`, 'connecting');

    try {
      await this._joinViaCloudRelay(code, sessionId);
      return { roomCode: code, role: 'guest', transport: 'relay' };
    } catch (err) {
      if (sessionId !== this._sessionId) throw err;
      const msg = err?.message || `Room ${code} not found or host left. Check the code and retry.`;
      this._teardownResources();
      this._emitStatus(msg, 'error');
      this._emitError(msg, err);
      throw err;
    }
  }

  _tryGuestWebRtc(PeerCtor, code, sessionId) {
    return new Promise((resolve) => {
      let settled = false;
      const finish = (connected, reason = '') => {
        if (settled) return;
        settled = true;
        if (this._connectTimeout) {
          clearTimeout(this._connectTimeout);
          this._connectTimeout = null;
        }
        resolve({ connected, reason });
      };

      const peer = new PeerCtor(undefined, PEER_CONFIG);
      this.peer = peer;

      this._connectTimeout = setTimeout(() => {
        finish(false, 'webrtc_timeout');
      }, WEBRTC_FAST_FALLBACK_MS);

      peer.on('error', (err) => {
        if (sessionId !== this._sessionId) {
          finish(false, 'cancelled');
          return;
        }
        if (!settled) {
          finish(false, err?.type || 'webrtc_error');
        } else if (this.connected && this.transport === 'webrtc' && err?.type === 'webrtc') {
          this._emitError(formatPeerError(err), err);
        }
      });

      peer.on('open', () => {
        if (settled || sessionId !== this._sessionId) return;
        const targetPeerId = roomCodeToPeerId(code);
        const conn = peer.connect(targetPeerId, {
          reliable: true,
          serialization: 'json',
        });

        this._attachWebRtcConnection(conn, sessionId, {
          onOpenSuccess: () => finish(true),
          onOpenFailure: (err) => finish(false, err?.message || 'open_failed'),
        });
      });
    });
  }

  _joinViaCloudRelay(code, sessionId) {
    return new Promise(async (resolve, reject) => {
      let settled = false;

      const fail = (msg) => {
        if (settled) return;
        settled = true;
        if (this._connectTimeout) {
          clearTimeout(this._connectTimeout);
          this._connectTimeout = null;
        }
        if (this._relayHelloTimer) {
          clearInterval(this._relayHelloTimer);
          this._relayHelloTimer = null;
        }
        reject(new Error(msg));
      };

      const relay = new MqttWssRelay({
        roomCode: code,
        role: 'guest',
        onMessage: (packet) => {
          if (sessionId !== this._sessionId) return;
          if (!packet || typeof packet !== 'object') return;
          const type = packet.t || packet.type;

          if (!settled && type === MSG_TYPES.WELCOME) {
            settled = true;
            if (this._connectTimeout) {
              clearTimeout(this._connectTimeout);
              this._connectTimeout = null;
            }
            if (this._relayHelloTimer) {
              clearInterval(this._relayHelloTimer);
              this._relayHelloTimer = null;
            }

            this.transport = 'relay';
            this.snapshotIntervalMs = this.relaySnapshotIntervalMs;
            this.connected = true;
            this._lastMessageAt = nowMs();
            this._disconnectNotified = false;
            this._startPingLoop(sessionId);
            this._emitStatus('Connected via Cloud Relay!', 'connected');

            if (typeof this.callbacks.onConnected === 'function') {
              this.callbacks.onConnected({
                role: 'guest',
                roomCode: this.roomCode,
                peerId: 'cloud-relay',
                transport: 'relay',
              });
            }
            resolve();
            return;
          }

          if (this.connected && this.transport === 'relay') {
            this._lastMessageAt = nowMs();
            this._handleIncoming(packet);
          }
        },
        onClose: (reason) => {
          if (sessionId !== this._sessionId) return;
          if (!settled) {
            fail(reason || 'Cloud relay connection dropped.');
          } else if (this.connected && this.transport === 'relay') {
            this._handleDisconnect(reason || 'Cloud relay disconnected.');
          }
        },
      });

      this.relay = relay;

      try {
        await relay.connect();
      } catch {
        fail('Could not reach Cloud Relay servers. Check your internet connection.');
        return;
      }

      if (sessionId !== this._sessionId) {
        relay.close();
        fail('Connection cancelled.');
        return;
      }

      // Send HELLO immediately and pulse every 650ms until Host replies WELCOME
      const sendHello = () => {
        if (settled || sessionId !== this._sessionId || !relay.open) return;
        relay.send({ t: MSG_TYPES.HELLO, v: 2, roomCode: code });
      };
      sendHello();
      this._relayHelloTimer = setInterval(sendHello, RELAY_HELLO_INTERVAL_MS);

      this._connectTimeout = setTimeout(() => {
        fail(`Room ${code} not found or host is no longer waiting. Ask host to confirm the code.`);
      }, RELAY_HANDSHAKE_TIMEOUT_MS);
    });
  }

  _attachWebRtcConnection(conn, sessionId, lifecycleHooks = {}) {
    this.conn = conn;
    this._disconnectNotified = false;

    const finalizeOpen = () => {
      if (sessionId !== this._sessionId || this.connected) return;
      this.transport = 'webrtc';
      this.snapshotIntervalMs = this.webrtcSnapshotIntervalMs;
      this.connected = true;
      this._lastMessageAt = nowMs();

      // Close standby Cloud Relay cleanly now that direct WebRTC P2P succeeded!
      this._closeRelayOnly(false);

      if (this.role === 'guest') {
        this._sendRaw({ t: MSG_TYPES.HELLO, v: 2, roomCode: this.roomCode, transport: 'webrtc' });
      } else if (this.role === 'host') {
        this._sendRaw({ t: MSG_TYPES.WELCOME, v: 2, roomCode: this.roomCode, transport: 'webrtc' });
      }

      this._startPingLoop(sessionId);
      this._emitStatus('Connected via WebRTC P2P!', 'connected');

      lifecycleHooks.onOpenSuccess?.();

      if (typeof this.callbacks.onConnected === 'function') {
        this.callbacks.onConnected({
          role: this.role,
          roomCode: this.roomCode,
          peerId: conn.peer,
          transport: 'webrtc',
        });
      }
    };

    if (conn.open) {
      finalizeOpen();
    } else {
      conn.on('open', finalizeOpen);
    }

    conn.on('data', (packet) => {
      if (sessionId !== this._sessionId || this.transport !== 'webrtc') return;
      this._lastMessageAt = nowMs();
      this._handleIncoming(packet);
    });

    conn.on('close', () => {
      if (sessionId !== this._sessionId) return;
      if (!this.connected && lifecycleHooks.onOpenFailure) {
        lifecycleHooks.onOpenFailure(new Error('Host closed connection.'));
        return;
      }
      if (this.transport === 'webrtc') {
        this._handleDisconnect('Opponent disconnected.');
      }
    });

    conn.on('error', (err) => {
      if (sessionId !== this._sessionId) return;
      if (!this.connected && lifecycleHooks.onOpenFailure) {
        lifecycleHooks.onOpenFailure(err);
        return;
      }
      if (this.transport === 'webrtc') {
        this._emitError(formatPeerError(err, 'DataChannel error.'), err);
        this._handleDisconnect('Connection lost.');
      }
    });

    const pc = conn.peerConnection;
    if (pc && typeof pc.addEventListener === 'function') {
      pc.addEventListener('iceconnectionstatechange', () => {
        if (sessionId !== this._sessionId) return;
        const iceState = pc.iceConnectionState;
        if (!this.connected && iceState === 'failed' && lifecycleHooks.onOpenFailure) {
          lifecycleHooks.onOpenFailure(new Error('WebRTC ICE failed'));
          return;
        }
        if (this.connected && this.transport === 'webrtc' && (iceState === 'failed' || iceState === 'closed')) {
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
    if (this.transport === 'webrtc') {
      if (!this.conn || !this.conn.open) return false;
      try {
        this.conn.send(payload);
        return true;
      } catch {
        return false;
      }
    }
    if (this.transport === 'relay') {
      if (!this.relay || !this.relay.open) return false;
      return this.relay.send(payload);
    }
    return false;
  }

  _getBufferedAmount() {
    try {
      if (this.transport === 'webrtc') {
        return this.conn?.dataChannel?.bufferedAmount || 0;
      }
      if (this.transport === 'relay') {
        return this.relay?.getBufferedAmount() || 0;
      }
      return 0;
    } catch {
      return 0;
    }
  }

  _handleIncoming(packet) {
    if (!packet || typeof packet !== 'object') return;
    const type = packet.t || packet.type;

    switch (type) {
      case MSG_BYE: {
        this._handleDisconnect('Opponent left the match.');
        break;
      }
      case MSG_TYPES.HELLO: {
        if (this.role === 'host') {
          this._sendRaw({ t: MSG_TYPES.WELCOME, v: 2, roomCode: this.roomCode, transport: this.transport });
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

    this._initialPingTimer = setTimeout(sendPing, 250);
    this._pingTimer = setInterval(sendPing, PING_INTERVAL_MS);
  }

  sendInput(inputObj) {
    if (!this.connected || !this._isTransportOpen() || !inputObj) return false;

    const now = nowMs();
    const minInterval = this.transport === 'relay' ? RELAY_INPUT_MIN_INTERVAL_MS : INPUT_MIN_INTERVAL_MS;
    const compact = compactInputPayload(inputObj, ++this._inputSeq);
    const sameAsLast = isInputStateEqual(this._lastInputSent, compact);
    const elapsed = now - this._lastInputSentAt;

    if (sameAsLast && elapsed < INPUT_HEARTBEAT_MS) {
      return false;
    }

    const urgentEdge = hasRisingActionEdge(this._lastInputSent, compact);

    if (urgentEdge || elapsed >= minInterval) {
      if (this._inputFlushTimer) {
        clearTimeout(this._inputFlushTimer);
        this._inputFlushTimer = null;
      }
      this._pendingInput = null;
      return this._transmitInput(compact, now);
    }

    this._pendingInput = compact;
    if (!this._inputFlushTimer) {
      const delay = Math.max(1, Math.ceil(minInterval - elapsed));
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

  sendSnapshot(snapshotObj, force = false) {
    if (!this.connected || !this._isTransportOpen() || !snapshotObj) return false;

    const now = nowMs();
    if (!force && now - this._lastSnapshotSentAt < this.snapshotIntervalMs) {
      return false;
    }

    if (!force && this._getBufferedAmount() > MAX_BUFFERED_AMOUNT) {
      return false;
    }

    const sent = this._sendRaw({ t: MSG_TYPES.SNAPSHOT, d: snapshotObj });
    if (sent) {
      this._lastSnapshotSentAt = now;
    }
    return sent;
  }

  sendStartMatch(payload = {}) {
    if (!this.connected || !this._isTransportOpen()) return false;
    return this._sendRaw({ t: MSG_TYPES.START_MATCH, d: payload });
  }

  sendRematch() {
    if (!this.connected || !this._isTransportOpen()) {
      return { localReady: false, remoteReady: false, confirmed: false };
    }

    this.localRematchReady = true;
    const epoch = this._rematchEpoch;

    if (this.remoteRematchReady) {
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

  destroy() {
    this._teardownResources(true);
    this.state = 'idle';
  }
}
