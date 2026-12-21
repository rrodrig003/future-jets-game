// Main Application Bootstrapper & Match Orchestrator for AETHER VANGUARD
// Wires AccessGate -> Lobby -> GameSimulation + AiPilot + GameRenderer + PeerManager + SoundEngine + UIManager

import { ARENA_W, ARENA_H, FIXED_DT } from './shared/constants.js';
import { createEmptyInput, normalizeRoomCode } from './shared/protocol.js';
import { GameSimulation } from './engine/simulation.js';
import { AiPilot } from './engine/aiPilot.js';
import { GameRenderer } from './renderer/gameRenderer.js';
import { PeerManager, getRoomCodeFromUrl } from './network/peerManager.js?v=22';
import { verifyAccessCode, isGateUnlocked, markGateUnlocked, getGateLockoutRemainingMs } from './network/accessGate.js';
import { SoundEngine } from './audio/soundEngine.js';
import { UIManager } from './ui/uiManager.js';

const MOUSE_AIM_STORAGE_KEY = 'aether_vanguard_mouse_aim';

const IMPORTANT_NET_EVENTS = new Set([
  'round_start',
  'countdown_tick',
  'fight_start',
  'sudden_death',
  'round_end',
  'match_end',
  'jet_ko',
  'parry_reflect',
  'streak_tier',
  'emp_cast',
  'rail_fire',
  'sonic_cast',
  'barrier_shatter',
  'powerup_spawn',
  'powerup_pickup',
]);

function clamp(v, min, max) {
  return v < min ? min : v > max ? max : v;
}

class AetherVanguardApp {
  constructor() {
    this.canvas = document.getElementById('game-canvas');
    this.sound = new SoundEngine();
    this.renderer = new GameRenderer(this.canvas);
    this.sim = new GameSimulation({ mode: 'ai', seed: Date.now() & 0xffff });
    this.aiPilot = new AiPilot({ skill: 0.82 });

    // App screen & match state
    this.screen = 'gate'; // 'gate' | 'lobby' | 'match'
    this.mode = 'ai'; // 'ai' | 'local' | 'online'
    this.localPlayerId = 0; // 0 = P1 (Host / Solo / Local), 1 = P2 (Guest)
    this.matchActive = false;

    // Online peer state
    this.peer = null;
    this.remoteInput = createEmptyInput();
    this.pendingNetEvents = [];
    this.guestRenderEvents = [];
    this._guestTimeSinceSnap = 0;
    this._lastNetPhase = null;
    this._localInputSeq = 0;

    // Input state
    this.keys = new Set();
    this.mouseButtons = { left: false, right: false };
    this.mouseClient = { x: window.innerWidth * 0.5, y: window.innerHeight * 0.5, active: false };
    this.mouseAimEnabled = this._loadMouseAimPref();

    // Detect ?room=XXXXXX in URL
    this.pendingInviteRoom = getRoomCodeFromUrl();

    // Fixed-timestep loop state
    this._lastFrameTime = performance.now();
    this._accumulator = 0;

    // Initialize UI Manager with all action handlers
    this.ui = new UIManager({
      onGateSubmit: (code) => this.handleGateSubmit(code),
      onCreateRoom: () => this.handleCreateRoom(),
      onCancelRoom: () => this.handleCancelRoom(),
      onJoinRoom: (code) => this.handleJoinRoom(code),
      onStartAi: () => this.startOfflineMatch('ai'),
      onStartLocal: () => this.startOfflineMatch('local'),
      onToggleMouseAim: (enabled) => this.setMouseAim(enabled),
      onToggleMute: () => this.handleToggleMute(),
      onExitMatch: () => this.returnToLobby(),
      onRematch: () => this.handleRematch(),
    });

    this.ui.setMuted(this.sound.isMuted());
    this.ui.setMouseAimEnabled(this.mouseAimEnabled);

    this._bindGlobalListeners();
    this._initScreen();
    this._startLoop();
  }

  _loadMouseAimPref() {
    try {
      return localStorage.getItem(MOUSE_AIM_STORAGE_KEY) === '1';
    } catch {
      return false;
    }
  }

  setMouseAim(enabled) {
    this.mouseAimEnabled = Boolean(enabled);
    this.ui.setMouseAimEnabled(this.mouseAimEnabled);
    try {
      localStorage.setItem(MOUSE_AIM_STORAGE_KEY, this.mouseAimEnabled ? '1' : '0');
    } catch {
      // Ignore storage errors
    }
    this.sound.unlock();
    this.sound.playUiClick();
  }

  handleToggleMute() {
    this.sound.unlock();
    const muted = this.sound.toggleMute();
    this.ui.setMuted(muted);
  }

  // =========================================================================
  // INITIALIZATION & ACCESS GATE
  // =========================================================================
  _initScreen() {
    if (isGateUnlocked()) {
      this.screen = 'lobby';
      this.ui.showLobby(this.pendingInviteRoom);
    } else {
      this.screen = 'gate';
      this.ui.showGate();
    }
  }

  async handleGateSubmit(rawCode) {
    this.sound.unlock();
    this.ui.clearGateError();
    const waitMs = getGateLockoutRemainingMs();
    if (waitMs > 0) {
      this.sound.playError();
      this.ui.showGateError(`TOO MANY ATTEMPTS — WAIT ${Math.ceil(waitMs / 1000)}S`);
      return;
    }
    const ok = await verifyAccessCode(rawCode);
    if (ok) {
      markGateUnlocked();
      this.sound.playUnlock();
      this.screen = 'lobby';
      this.ui.showLobby(this.pendingInviteRoom);
      this.ui.showToast('CLEARANCE GRANTED — WELCOME TO AETHER VANGUARD');
    } else {
      this.sound.playError();
      const lockoutMs = getGateLockoutRemainingMs();
      this.ui.showGateError(
        lockoutMs > 0
          ? `ACCESS DENIED — RETRY IN ${Math.ceil(lockoutMs / 1000)}S`
          : 'INVALID CLEARANCE CODE — ACCESS DENIED'
      );
    }
  }

  // =========================================================================
  // PEERJS ONLINE MULTIPLAYER FLOW
  // =========================================================================
  _ensurePeerManager() {
    if (this.peer) {
      this.peer.destroy();
    }

    this.peer = new PeerManager(
      {
        onStatus: (message, state) => {
          if (this.peer?.role === 'host') {
            this.ui.setHostStatus(message);
          } else if (this.peer?.role === 'guest') {
            this.ui.setJoinStatus(message, state === 'error');
          }
        },
        onConnected: ({ role, roomCode }) => {
          this.sound.playUnlock();
          this.ui.setJoinBusy(false);
          this.ui.resetHostPanel();
          this.startOnlineMatch(role, roomCode);
        },
        onDisconnected: (reason) => {
          if (this.mode === 'online' && this.matchActive) {
            this.ui.showToast(reason || 'OPPONENT DISCONNECTED');
            this.returnToLobby(true);
          } else {
            this.ui.resetHostPanel();
            this.ui.setJoinBusy(false);
            if (reason) this.ui.setJoinStatus(reason, true);
          }
        },
        onInput: (inputObj) => {
          // Host receives Guest (P2) input stream — strictly sanitize remote fields
          if (this.mode === 'online' && this.localPlayerId === 0 && inputObj && typeof inputObj === 'object') {
            const clean = createEmptyInput();
            clean.thrust = Boolean(inputObj.thrust);
            clean.brake = Boolean(inputObj.brake);
            clean.left = Boolean(inputObj.left);
            clean.right = Boolean(inputObj.right);
            clean.fire = Boolean(inputObj.fire);
            clean.emp = Boolean(inputObj.emp);
            clean.shield = Boolean(inputObj.shield);
            clean.sonic = Boolean(inputObj.sonic);
            clean.dash = Boolean(inputObj.dash);
            clean.aimAngle = typeof inputObj.aimAngle === 'number' && Number.isFinite(inputObj.aimAngle)
              ? inputObj.aimAngle
              : null;
            clean.seq = typeof inputObj.seq === 'number' && Number.isFinite(inputObj.seq) ? inputObj.seq : 0;
            this.remoteInput = clean;
          }
        },
        onSnapshot: (snap) => {
          // Guest receives authoritative state snapshot from Host
          if (this.mode === 'online' && this.localPlayerId === 1) {
            const prevRound = this.sim.state?.round;
            this.sim.applySnapshot(snap);
            this._guestTimeSinceSnap = 0;

            if (snap.round && prevRound && snap.round !== prevRound) {
              this.renderer.resetRoundEffects?.();
            }

            if (Array.isArray(snap.events) && snap.events.length > 0) {
              this.sound.processEvents(snap.events, this.sim.state.stormIntensity, 1);
              this.ui.processEvents(snap.events, this.sim.state);
              this.guestRenderEvents.push(...snap.events);
            }
          }
        },
        onStartMatch: (payload) => {
          if (this.mode === 'online' && this.localPlayerId === 1) {
            this.sim = new GameSimulation({ mode: 'online', seed: payload?.seed || 1337 });
            this.renderer.resetRoundEffects?.();
            this.ui.hideVictoryModal();
            this.ui.showHud({
              mode: 'online',
              localPlayerId: 1,
              roomCode: this.peer?.roomCode || '',
            });
          }
        },
        onRematchRequested: () => {
          this.ui.setRematchStatus('OPPONENT WANTS A REMATCH! CLICK REMATCH TO ACCEPT.', false);
          this.sound.playUiClick();
        },
        onRematch: () => {
          this._beginRematch();
        },
        onPing: (pingMs) => {
          this.ui.updatePing(pingMs);
        },
        onError: (msg) => {
          if (this.peer?.role === 'host') {
            this.ui.setHostStatus(msg);
          } else {
            this.ui.setJoinStatus(msg, true);
            this.ui.setJoinBusy(false);
          }
        },
      },
      { snapshotHz: 35 }
    );

    return this.peer;
  }

  async handleCreateRoom() {
    if (!isGateUnlocked()) return;
    this.sound.unlock();
    this.sound.playUiClick();
    this.ui.setJoinStatus('');
    const peer = this._ensurePeerManager();
    this.ui.showHostWaiting({
      roomCode: '......',
      inviteUrl: '',
      status: 'Contacting orbital signaling relay...',
    });

    try {
      const { roomCode, inviteUrl, status } = await peer.createRoom();
      this.ui.showHostWaiting({
        roomCode,
        inviteUrl,
        status: status || `Awaiting challenger on channel ${roomCode}...`,
      });
    } catch (err) {
      this.ui.resetHostPanel();
      this.ui.showToast(err?.message || 'COULD NOT CREATE ROOM');
    }
  }

  handleCancelRoom() {
    this.sound.unlock();
    this.sound.playUiClick();
    if (this.peer) {
      this.peer.destroy();
      this.peer = null;
    }
    this.ui.resetHostPanel();
  }

  async handleJoinRoom(rawCode) {
    if (!isGateUnlocked()) return;
    this.sound.unlock();
    this.sound.playUiClick();
    const code = normalizeRoomCode(rawCode);
    if (code.length !== 6) {
      this.sound.playError();
      this.ui.setJoinStatus('Enter a valid 6-character invite code.', true);
      return;
    }

    this.ui.resetHostPanel();
    this.ui.setJoinBusy(true);
    this.ui.setJoinStatus(`Connecting to room ${code}...`, false);

    const peer = this._ensurePeerManager();
    try {
      await peer.joinRoom(code);
    } catch (err) {
      this.ui.setJoinBusy(false);
      this.ui.setJoinStatus(err?.message || 'Failed to connect.', true);
    }
  }

  // =========================================================================
  // MATCH LIFECYCLE
  // =========================================================================
  startOfflineMatch(mode) {
    if (!isGateUnlocked()) return;
    this.sound.unlock();
    this.sound.playUnlock();

    if (this.peer) {
      this.peer.destroy();
      this.peer = null;
    }
    this.ui.resetHostPanel();
    this.ui.setJoinBusy(false);

    this.mode = mode; // 'ai' | 'local'
    this.localPlayerId = 0;
    this.screen = 'match';
    this.matchActive = true;
    this._accumulator = 0;
    this.keys.clear();
    this.mouseButtons.left = false;
    this.mouseButtons.right = false;

    const seed = (Date.now() ^ Math.floor(Math.random() * 0xffff)) >>> 0;
    this.sim = new GameSimulation({ mode, seed });
    this.aiPilot = new AiPilot({ skill: 0.82, seed: seed + 17 });
    this.renderer.resetRoundEffects?.();

    this.ui.showHud({ mode, localPlayerId: 0 });
    this.ui.processEvents(this.sim.state.events, this.sim.state);
  }

  startOnlineMatch(role, roomCode) {
    this.mode = 'online';
    this.localPlayerId = role === 'host' ? 0 : 1;
    this.screen = 'match';
    this.matchActive = true;
    this._accumulator = 0;
    this.remoteInput = createEmptyInput();
    this.pendingNetEvents = [];
    this.guestRenderEvents = [];
    this._guestTimeSinceSnap = 0;
    this._lastNetPhase = null;
    this.keys.clear();
    this.mouseButtons.left = false;
    this.mouseButtons.right = false;

    const seed = (Date.now() & 0xffff) || 1337;
    this.sim = new GameSimulation({ mode: 'online', seed });
    this.renderer.resetRoundEffects?.();

    if (role === 'host' && this.peer) {
      this.peer.sendStartMatch({ seed, roomCode });
      this.peer.sendSnapshot(this.sim.getCompactSnapshot(), true);
    }

    this.ui.showHud({
      mode: 'online',
      localPlayerId: this.localPlayerId,
      roomCode,
    });
  }

  handleRematch() {
    this.sound.unlock();
    this.sound.playUiClick();

    if (this.mode === 'online' && this.peer?.connected) {
      const res = this.peer.sendRematch();
      if (!res.confirmed) {
        this.ui.setRematchStatus('Rematch requested — waiting for opponent...', true);
      }
      return;
    }

    this._beginRematch();
  }

  _beginRematch() {
    const seed = (Date.now() ^ Math.floor(Math.random() * 0xffff)) >>> 0;
    this.sim = new GameSimulation({ mode: this.mode, seed });
    if (this.mode === 'ai') {
      this.aiPilot = new AiPilot({ skill: 0.84, seed: seed + 31 });
    }
    this.renderer.resetRoundEffects?.();
    this.pendingNetEvents = [];
    this.guestRenderEvents = [];
    this._lastNetPhase = null;
    this.ui.hideVictoryModal();

    if (this.mode === 'online' && this.localPlayerId === 0 && this.peer?.connected) {
      this.peer.sendStartMatch({ seed, roomCode: this.peer.roomCode });
      this.peer.sendSnapshot(this.sim.getCompactSnapshot(), true);
    }
  }

  returnToLobby(skipPeerDestroy = false) {
    this.sound.unlock();
    this.sound.playUiClick();
    this.sound.setBattleMusic(false, 0);

    this.matchActive = false;
    this.screen = 'lobby';
    this.keys.clear();
    this.mouseButtons.left = false;
    this.mouseButtons.right = false;

    if (!skipPeerDestroy && this.peer) {
      this.peer.destroy();
      this.peer = null;
    }

    this.ui.resetHostPanel();
    this.ui.setJoinBusy(false);
    this.ui.hideVictoryModal();
    this.ui.showLobby();
  }

  // =========================================================================
  // INPUT HANDLING (KEYBOARD + OPTIONAL MOUSE AIM)
  // =========================================================================
  _bindGlobalListeners() {
    window.addEventListener('resize', () => {
      this.renderer.resize();
    });

    window.addEventListener('blur', () => {
      this.keys.clear();
      this.mouseButtons.left = false;
      this.mouseButtons.right = false;
    });

    window.addEventListener('keydown', (e) => {
      // Unlock Web Audio on any gesture
      this.sound.unlock();

      const tag = document.activeElement?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA') {
        return;
      }

      if (this.matchActive) {
        if (
          e.code === 'Space' ||
          e.code === 'ArrowUp' ||
          e.code === 'ArrowDown' ||
          e.code === 'ArrowLeft' ||
          e.code === 'ArrowRight'
        ) {
          e.preventDefault();
        }
        if (e.code === 'KeyM') {
          this.handleToggleMute();
          return;
        }
      }

      this.keys.add(e.code);
    });

    window.addEventListener('keyup', (e) => {
      this.keys.delete(e.code);
    });

    this.canvas.addEventListener('mousemove', (e) => {
      this.mouseClient.x = e.clientX;
      this.mouseClient.y = e.clientY;
      this.mouseClient.active = true;
    });

    this.canvas.addEventListener('mousedown', (e) => {
      this.sound.unlock();
      if (!this.matchActive) return;
      if (e.button === 0) this.mouseButtons.left = true;
      if (e.button === 2) this.mouseButtons.right = true;
    });

    window.addEventListener('mouseup', (e) => {
      if (e.button === 0) this.mouseButtons.left = false;
      if (e.button === 2) this.mouseButtons.right = false;
    });

    this.canvas.addEventListener('contextmenu', (e) => {
      if (this.matchActive) e.preventDefault();
    });
  }

  _readSinglePlayerInput(jetIndex) {
    const k = this.keys;
    const input = createEmptyInput();
    input.seq = ++this._localInputSeq;

    // Allow both WASD and Arrow keys when playing Online or Solo vs AI
    input.thrust = k.has('KeyW') || k.has('ArrowUp');
    input.brake = k.has('KeyS') || k.has('ArrowDown');
    input.left = k.has('KeyA') || k.has('ArrowLeft');
    input.right = k.has('KeyD') || k.has('ArrowRight');

    input.fire = k.has('Space') || this.mouseButtons.left;
    input.emp = k.has('KeyE') || this.mouseButtons.right;
    input.shield = k.has('KeyQ') || k.has('ShiftLeft') || k.has('ShiftRight');
    input.sonic = k.has('KeyF');
    input.dash = k.has('KeyC') || k.has('ControlLeft') || k.has('ControlRight');

    // Optional Mouse Aim Assist
    if (this.mouseAimEnabled && this.mouseClient.active) {
      const jet = this.sim.state?.jets?.[jetIndex];
      if (jet && jet.alive) {
        const worldPt = this.renderer.screenToArena(this.mouseClient.x, this.mouseClient.y);
        const dx = worldPt.x - jet.x;
        const dy = worldPt.y - jet.y;
        if (dx * dx + dy * dy > 16) {
          input.aimAngle = Math.atan2(dy, dx);
        }
      }
    }

    return input;
  }

  _readLocalP1Input() {
    const k = this.keys;
    const input = createEmptyInput();
    input.thrust = k.has('KeyW');
    input.brake = k.has('KeyS');
    input.left = k.has('KeyA');
    input.right = k.has('KeyD');
    input.fire = k.has('Space');
    input.emp = k.has('KeyE');
    input.shield = k.has('KeyQ') || k.has('ShiftLeft');
    input.sonic = k.has('KeyF');
    input.dash = k.has('KeyC') || k.has('ControlLeft');
    return input;
  }

  _readLocalP2Input() {
    const k = this.keys;
    const input = createEmptyInput();
    input.thrust = k.has('ArrowUp');
    input.brake = k.has('ArrowDown');
    input.left = k.has('ArrowLeft');
    input.right = k.has('ArrowRight');
    input.fire = k.has('Enter') || k.has('Period');
    input.emp = k.has('Slash');
    input.shield = k.has('ShiftRight');
    input.sonic = k.has('Quote');
    input.dash = k.has('Semicolon');
    return input;
  }

  // =========================================================================
  // MAIN 60HZ FIXED-TIMESTEP & RENDER LOOP
  // =========================================================================
  _startLoop() {
    const tick = (now) => {
      const rawDt = (now - this._lastFrameTime) / 1000;
      this._lastFrameTime = now;
      const dt = clamp(rawDt, 0.001, 0.05);

      this._update(dt);
      this._render(dt);

      requestAnimationFrame(tick);
    };

    requestAnimationFrame(tick);
  }

  _update(dt) {
    if (!this.matchActive) {
      this.sound.setBattleMusic(false, 0);
      return;
    }

    // ONLINE GUEST PATH: stream input to host, smoothly extrapolate slightly between snapshots
    if (this.mode === 'online' && this.localPlayerId === 1) {
      const guestInput = this._readSinglePlayerInput(1);
      if (this.peer?.connected) {
        this.peer.sendInput(guestInput);
      }

      this._guestTimeSinceSnap += dt;
      if (this.sim.state.phase === 'FIGHT' && this._guestTimeSinceSnap < 0.045) {
        for (const jet of this.sim.state.jets) {
          if (!jet.alive) continue;
          jet.x = clamp(jet.x + jet.vx * dt * 0.55, 36, ARENA_W - 36);
          jet.y = clamp(jet.y + jet.vy * dt * 0.55, 36, ARENA_H - 36);
        }
      }

      this.sound.setBattleMusic(this.sim.state.phase === 'FIGHT', this.sim.state.stormIntensity);
      this.ui.updateHud(this.sim.state, 1, 'online');
      return;
    }

    // AUTHORITATIVE SIMULATION PATH (Solo AI, Local 1v1, Online Host)
    this._accumulator += dt;
    const frameEvents = [];
    let steps = 0;

    while (this._accumulator >= FIXED_DT && steps < 4) {
      this._accumulator -= FIXED_DT;
      steps++;

      let in0;
      let in1;

      if (this.mode === 'local') {
        in0 = this._readLocalP1Input();
        in1 = this._readLocalP2Input();
      } else if (this.mode === 'ai') {
        in0 = this._readSinglePlayerInput(0);
        in1 = this.aiPilot.computeInput(this.sim.state, 1, FIXED_DT);
      } else {
        // Online Host (P1)
        in0 = this._readSinglePlayerInput(0);
        in1 = this.remoteInput;
      }

      const prevRound = this.sim.state.round;
      this.sim.step(FIXED_DT, [in0, in1]);

      if (this.sim.state.round !== prevRound) {
        this.renderer.resetRoundEffects?.();
      }

      if (this.sim.state.events.length > 0) {
        frameEvents.push(...this.sim.state.events);
      }
    }

    // Restore combined frame events so GameRenderer sees every event that happened this frame
    this.sim.state.events = frameEvents;

    if (frameEvents.length > 0) {
      this.sound.processEvents(frameEvents, this.sim.state.stormIntensity, this.localPlayerId);
      this.ui.processEvents(frameEvents, this.sim.state);
    }

    // Online Host snapshot broadcasting (~35Hz, forced immediately on phase/critical event)
    if (this.mode === 'online' && this.localPlayerId === 0 && this.peer?.connected) {
      if (frameEvents.length > 0) {
        this.pendingNetEvents.push(...frameEvents);
      }
      const phaseChanged = this.sim.state.phase !== this._lastNetPhase;
      const hasCriticalEvent = this.pendingNetEvents.some((ev) => IMPORTANT_NET_EVENTS.has(ev.type));
      const snap = this.sim.getCompactSnapshot();
      snap.events = this.pendingNetEvents;

      const sent = this.peer.sendSnapshot(snap, phaseChanged || hasCriticalEvent);
      if (sent) {
        this.pendingNetEvents = [];
        this._lastNetPhase = this.sim.state.phase;
      }
    }

    // Adaptive battle soundtrack & HUD telemetry update
    this.sound.setBattleMusic(this.sim.state.phase === 'FIGHT', this.sim.state.stormIntensity);
    this.ui.updateHud(this.sim.state, this.localPlayerId, this.mode);
  }

  _render(dt) {
    if (this.mode === 'online' && this.localPlayerId === 1) {
      this.sim.state.events = this.guestRenderEvents;
      this.renderer.render(this.sim.state, dt, 1);
      this.guestRenderEvents = [];
      this.sim.state.events = [];
      return;
    }

    this.renderer.render(this.sim.state, dt, this.localPlayerId);
    // Prevent re-triggering same frame events if a frame renders without a sim step
    this.sim.state.events = [];
  }
}

// Bootstrap once DOM is ready
if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', () => {
    window.__aetherVanguard = new AetherVanguardApp();
  });
} else {
  window.__aetherVanguard = new AetherVanguardApp();
}
