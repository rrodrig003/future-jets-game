// Lightweight zero-dependency MQTT 3.1.1 over TLS WebSocket (WSS) Relay
// Provides NAT-proof, firewall-safe 1v1 multiplayer fallback when WebRTC P2P is blocked
// by symmetric NAT, cellular CGNAT, or strict Wi-Fi firewalls.

export const DEFAULT_BROKERS = [
  'wss://broker.emqx.io:8084/mqtt',
  'wss://broker.hivemq.com:8884/mqtt',
  'wss://mqtt-dashboard.com:8884/mqtt',
];

const TOPIC_PREFIX = 'aether-vanguard/v2/r/';
const BROKER_CONNECT_TIMEOUT_MS = 4500;
const KEEPALIVE_INTERVAL_MS = 25000;

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

function encodeVarInt(len) {
  const out = [];
  let x = len;
  do {
    let b = x % 128;
    x = Math.floor(x / 128);
    if (x > 0) b |= 0x80;
    out.push(b);
  } while (x > 0);
  return out;
}

function encodeMqttString(str) {
  const bytes = textEncoder.encode(str);
  return [(bytes.length >> 8) & 0xff, bytes.length & 0xff, ...bytes];
}

function buildConnectPacket(clientId) {
  // Protocol Name "MQTT", Level 4 (3.1.1), Clean Session (0x02), Keepalive 60s
  const vh = [0x00, 0x04, 0x4d, 0x51, 0x54, 0x54, 0x04, 0x02, 0x00, 0x3c];
  const payload = encodeMqttString(clientId);
  return new Uint8Array([0x10, ...encodeVarInt(vh.length + payload.length), ...vh, ...payload]);
}

function buildSubscribePacket(packetId, topic) {
  const vh = [(packetId >> 8) & 0xff, packetId & 0xff];
  const payload = [...encodeMqttString(topic), 0x00]; // QoS 0
  return new Uint8Array([0x82, ...encodeVarInt(vh.length + payload.length), ...vh, ...payload]);
}

function buildPublishPacket(topic, utf8Payload) {
  const topicBytes = encodeMqttString(topic);
  const payloadBytes = textEncoder.encode(utf8Payload);
  const remLen = topicBytes.length + payloadBytes.length;
  const header = encodeVarInt(remLen);
  const out = new Uint8Array(1 + header.length + remLen);
  let o = 0;
  out[o++] = 0x30; // PUBLISH QoS 0
  for (let i = 0; i < header.length; i++) out[o++] = header[i];
  out.set(topicBytes, o);
  o += topicBytes.length;
  out.set(payloadBytes, o);
  return out;
}

const PACKET_PINGREQ = new Uint8Array([0xc0, 0x00]);
const PACKET_DISCONNECT = new Uint8Array([0xe0, 0x00]);

function concatUint8(a, b) {
  if (!a || a.length === 0) return b;
  if (!b || b.length === 0) return a;
  const out = new Uint8Array(a.length + b.length);
  out.set(a, 0);
  out.set(b, a.length);
  return out;
}

/**
 * Room-scoped MQTT-over-WSS relay channel for 1v1 host/guest messaging.
 */
export class MqttWssRelay {
  /**
   * @param {Object} opts
   * @param {string} opts.roomCode - Normalized 6-char room code
   * @param {'host'|'guest'} opts.role
   * @param {Function} [opts.onMessage] - (packetObj) => void
   * @param {Function} [opts.onClose] - (reason) => void
   * @param {string[]} [opts.brokers]
   */
  constructor({ roomCode, role, onMessage, onClose, brokers = DEFAULT_BROKERS }) {
    this.roomCode = roomCode;
    this.role = role;
    this.onMessage = onMessage || null;
    this.onClose = onClose || null;
    this.brokers = brokers;

    this.clientId = `av-${role[0]}-${roomCode}-${Math.random().toString(36).slice(2, 8)}`;
    this.subTopic = `${TOPIC_PREFIX}${roomCode}/${role === 'host' ? 'g2h' : 'h2g'}`;
    this.pubTopic = `${TOPIC_PREFIX}${roomCode}/${role === 'host' ? 'h2g' : 'g2h'}`;

    this.ws = null;
    this.brokerUrl = null;
    this.open = false;
    this.destroyed = false;
    this._rxBuf = new Uint8Array(0);
    this._keepaliveTimer = null;
  }

  /**
   * Connects to the first reachable public WSS MQTT broker and subscribes to the room topic.
   * @returns {Promise<string>} connected broker URL
   */
  async connect() {
    let lastErr = null;
    for (const url of this.brokers) {
      if (this.destroyed) throw new Error('Relay cancelled.');
      try {
        await this._connectSingleBroker(url);
        this.brokerUrl = url;
        return url;
      } catch (err) {
        lastErr = err;
      }
    }
    throw lastErr || new Error('All cloud relay brokers unreachable.');
  }

  _connectSingleBroker(url) {
    return new Promise((resolve, reject) => {
      if (typeof WebSocket === 'undefined') {
        reject(new Error('WebSocket API unavailable.'));
        return;
      }

      let settled = false;
      const ws = new WebSocket(url, ['mqtt']);
      ws.binaryType = 'arraybuffer';
      let rxBuf = new Uint8Array(0);

      const fail = (err) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        try {
          ws.onopen = ws.onmessage = ws.onerror = ws.onclose = null;
          ws.close();
        } catch {
          // Ignore
        }
        reject(err instanceof Error ? err : new Error(String(err)));
      };

      const timer = setTimeout(() => {
        fail(new Error(`Relay timeout (${url})`));
      }, BROKER_CONNECT_TIMEOUT_MS);

      ws.onopen = () => {
        if (this.destroyed) {
          fail(new Error('Relay cancelled.'));
          return;
        }
        try {
          ws.send(buildConnectPacket(this.clientId));
        } catch (err) {
          fail(err);
        }
      };

      ws.onerror = () => {
        fail(new Error(`Relay socket error (${url})`));
      };

      ws.onclose = () => {
        if (!settled) {
          fail(new Error(`Relay closed during handshake (${url})`));
        }
      };

      ws.onmessage = (evt) => {
        if (settled || this.destroyed) return;
        const chunk = new Uint8Array(evt.data);
        rxBuf = concatUint8(rxBuf, chunk);

        const parsed = this._drainPackets(rxBuf, (pktType, flags, body) => {
          if (pktType === 2) {
            // CONNACK: body[1] === 0 means accepted
            if (body.length >= 2 && body[1] === 0) {
              ws.send(buildSubscribePacket(1, this.subTopic));
            } else {
              fail(new Error('Relay rejected CONNECT.'));
            }
          } else if (pktType === 9) {
            // SUBACK — ready!
            settled = true;
            clearTimeout(timer);
            this.ws = ws;
            this.open = true;
            this._rxBuf = new Uint8Array(0);
            this._attachLiveHandlers(ws);
            resolve(url);
          }
        });
        rxBuf = parsed;
      };
    });
  }

  _attachLiveHandlers(ws) {
    this._keepaliveTimer = setInterval(() => {
      if (this.open && this.ws && this.ws.readyState === WebSocket.OPEN) {
        try {
          this.ws.send(PACKET_PINGREQ);
        } catch {
          // Ignore
        }
      }
    }, KEEPALIVE_INTERVAL_MS);

    ws.onmessage = (evt) => {
      if (this.destroyed || !this.open) return;
      const chunk = new Uint8Array(evt.data);
      this._rxBuf = concatUint8(this._rxBuf, chunk);
      this._rxBuf = this._drainPackets(this._rxBuf, (pktType, flags, body) => {
        if (pktType === 3) {
          // PUBLISH
          if (body.length < 2) return;
          const topicLen = (body[0] << 8) | body[1];
          let pos = 2 + topicLen;
          const qos = (flags >> 1) & 0x03;
          if (qos > 0) pos += 2; // Skip packet identifier if QoS > 0
          if (pos > body.length) return;
          const payloadStr = textDecoder.decode(body.subarray(pos));
          try {
            const envelope = JSON.parse(payloadStr);
            if (envelope && envelope._from !== this.clientId && envelope.p !== undefined) {
              this.onMessage?.(envelope.p);
            }
          } catch {
            // Ignore malformed messages
          }
        }
      });
    };

    ws.onerror = () => {
      // onclose will handle notification
    };

    ws.onclose = () => {
      const wasOpen = this.open;
      this.open = false;
      if (this._keepaliveTimer) {
        clearInterval(this._keepaliveTimer);
        this._keepaliveTimer = null;
      }
      if (wasOpen && !this.destroyed) {
        this.onClose?.('Cloud relay connection closed.');
      }
    };
  }

  _drainPackets(buf, onPacket) {
    let offset = 0;
    while (offset + 2 <= buf.length) {
      const byte0 = buf[offset];
      const pktType = byte0 >> 4;
      const flags = byte0 & 0x0f;

      // Decode MQTT variable-length remaining length
      let mult = 1;
      let remLen = 0;
      let idx = offset + 1;
      let completeLen = false;
      while (idx < buf.length && idx < offset + 5) {
        const b = buf[idx++];
        remLen += (b & 0x7f) * mult;
        if ((b & 0x80) === 0) {
          completeLen = true;
          break;
        }
        mult *= 128;
      }
      if (!completeLen) break;
      if (idx + remLen > buf.length) break;

      const body = buf.subarray(idx, idx + remLen);
      offset = idx + remLen;
      onPacket(pktType, flags, body);
    }
    return offset === 0 ? buf : buf.slice(offset);
  }

  send(payload) {
    if (!this.open || !this.ws || this.ws.readyState !== WebSocket.OPEN) {
      return false;
    }
    try {
      const json = JSON.stringify({ _from: this.clientId, p: payload });
      this.ws.send(buildPublishPacket(this.pubTopic, json));
      return true;
    } catch {
      return false;
    }
  }

  getBufferedAmount() {
    try {
      return this.ws?.bufferedAmount || 0;
    } catch {
      return 0;
    }
  }

  close() {
    this.destroyed = true;
    this.open = false;
    if (this._keepaliveTimer) {
      clearInterval(this._keepaliveTimer);
      this._keepaliveTimer = null;
    }
    if (this.ws) {
      const ws = this.ws;
      this.ws = null;
      try {
        ws.onopen = ws.onmessage = ws.onerror = ws.onclose = null;
        if (ws.readyState === WebSocket.OPEN) {
          ws.send(PACKET_DISCONNECT);
        }
        ws.close();
      } catch {
        // Ignore
      }
    }
  }
}
