// UI Manager for AETHER VANGUARD
// Coordinates Access Gate, Battle Hangar / Lobby, In-Match Cockpit HUD,
// Tactical Minimap, Center Callouts, EMP Glitch Overlay, and Match Victory Modal.

import {
  ARENA_W,
  ARENA_H,
  JET_CONFIG,
  WEAPONS,
  STREAK_CONFIG,
  POWERUP_TYPES,
  PLAYER_THEMES,
} from '../shared/constants.js';
import { normalizeRoomCode } from '../shared/protocol.js';

function $(id) {
  return document.getElementById(id);
}

function clamp(v, min, max) {
  return v < min ? min : v > max ? max : v;
}

function formatClock(seconds) {
  const s = Math.max(0, Math.ceil(seconds));
  const mins = Math.floor(s / 60);
  const secs = s % 60;
  return `${mins}:${secs.toString().padStart(2, '0')}`;
}

export class UIManager {
  constructor(handlers = {}) {
    this.handlers = handlers;

    // Cached DOM references (verified 1:1 with index.html)
    this.el = {
      // Screens
      gateScreen: $('gate-screen'),
      gatePanel: $('gate-panel'),
      gateForm: $('gate-form'),
      gateInput: $('gate-input'),
      gateToggleVis: $('gate-toggle-vis'),
      gateError: $('gate-error'),
      gateSubmitBtn: $('gate-submit-btn'),

      lobbyScreen: $('lobby-screen'),
      btnCreateRoom: $('btn-create-room'),
      hostRoomPanel: $('host-room-panel'),
      roomCodeDisplay: $('room-code-display'),
      btnCopyCode: $('btn-copy-code'),
      btnCopyLink: $('btn-copy-link'),
      hostStatusText: $('host-status-text'),
      btnCancelRoom: $('btn-cancel-room'),

      joinRoomForm: $('join-room-form'),
      joinCodeInput: $('join-code-input'),
      btnJoinRoom: $('btn-join-room'),
      joinStatusText: $('join-status-text'),

      btnPlayAi: $('btn-play-ai'),
      btnPlayLocal: $('btn-play-local'),
      toggleMouseAim: $('toggle-mouse-aim'),
      lobbyMuteBtn: $('lobby-mute-btn'),
      lobbyMuteIcon: $('lobby-mute-icon'),
      lobbyMuteText: $('lobby-mute-text'),

      // HUD
      hud: $('hud'),
      p1Name: $('p1-name'),
      p2Name: $('p2-name'),
      p2BadgeLabel: $('p2-badge-label'),
      p1Pips: [$('p1-pip-0'), $('p1-pip-1')],
      p2Pips: [$('p2-pip-0'), $('p2-pip-1')],
      p1HpBar: $('p1-hp-bar'),
      p1HpVal: $('p1-hp-val'),
      p1ShieldBar: $('p1-shield-bar'),
      p1ShieldVal: $('p1-shield-val'),
      p2HpBar: $('p2-hp-bar'),
      p2HpVal: $('p2-hp-val'),
      p2ShieldBar: $('p2-shield-bar'),
      p2ShieldVal: $('p2-shield-val'),
      p1StreakChip: $('p1-streak-chip'),
      p1PowerupChip: $('p1-powerup-chip'),
      p1EmpChip: $('p1-emp-chip'),
      p2StreakChip: $('p2-streak-chip'),
      p2PowerupChip: $('p2-powerup-chip'),
      p2EmpChip: $('p2-emp-chip'),

      hudRound: $('hud-round'),
      hudTimer: $('hud-timer'),
      hudModeBadge: $('hud-mode-badge'),
      hudStormAlert: $('hud-storm-alert'),

      hudPing: $('hud-ping'),
      hudPingVal: $('hud-ping-val'),
      hudMouseAimBtn: $('hud-mouse-aim-btn'),
      hudMouseAimLabel: $('hud-mouse-aim-label'),
      hudMuteBtn: $('hud-mute-btn'),
      hudMuteIcon: $('hud-mute-icon'),
      hudExitBtn: $('hud-exit-btn'),

      hudPowerupBanner: $('hud-powerup-banner'),
      hudPowerupLabel: $('hud-powerup-label'),
      hudPowerupTimer: $('hud-powerup-timer'),
      hudStreakCount: $('hud-streak-count'),
      hudStreakTier: $('hud-streak-tier'),
      hudStreakBar: $('hud-streak-bar'),
      hudRailWrap: $('hud-rail-wrap'),
      hudRailBar: $('hud-rail-bar'),

      abilities: {
        laser: $('ability-laser'),
        emp: $('ability-emp'),
        shield: $('ability-shield'),
        sonic: $('ability-sonic'),
        dash: $('ability-dash'),
      },

      minimapCanvas: $('minimap-canvas'),
      empGlitch: $('emp-glitch'),

      centerBanner: $('center-banner'),
      centerBannerKicker: $('center-banner-kicker'),
      centerBannerTitle: $('center-banner-title'),
      centerBannerSub: $('center-banner-sub'),

      // Victory Modal
      victoryModal: $('victory-modal'),
      victoryKicker: $('victory-kicker'),
      victoryTitle: $('victory-title'),
      victoryScore: $('victory-score'),
      statP1Hits: $('stat-p1-hits'),
      statP2Hits: $('stat-p2-hits'),
      statP1Streak: $('stat-p1-streak'),
      statP2Streak: $('stat-p2-streak'),
      statP1Parries: $('stat-p1-parries'),
      statP2Parries: $('stat-p2-parries'),
      statP1Emp: $('stat-p1-emp'),
      statP2Emp: $('stat-p2-emp'),
      rematchStatus: $('rematch-status'),
      btnRematch: $('btn-rematch'),
      btnReturnHangar: $('btn-return-hangar'),

      toast: $('toast'),
    };

    this.minimapCtx = this.el.minimapCanvas ? this.el.minimapCanvas.getContext('2d') : null;

    this._bannerTimeout = null;
    this._toastTimeout = null;
    this._currentInviteCode = '';
    this._currentInviteUrl = '';
    this._victoryShownForMatch = false;

    this._bindEvents();
  }

  _bindEvents() {
    // Access Gate Submit
    this.el.gateForm?.addEventListener('submit', (e) => {
      e.preventDefault();
      const raw = this.el.gateInput?.value || '';
      this.handlers.onGateSubmit?.(raw);
    });

    this.el.gateToggleVis?.addEventListener('click', () => {
      if (!this.el.gateInput) return;
      this.el.gateInput.type = this.el.gateInput.type === 'password' ? 'text' : 'password';
      this.el.gateInput.focus();
    });

    // Lobby: Host Create Room
    this.el.btnCreateRoom?.addEventListener('click', () => {
      this.handlers.onCreateRoom?.();
    });

    this.el.btnCancelRoom?.addEventListener('click', () => {
      this.handlers.onCancelRoom?.();
    });

    this.el.btnCopyCode?.addEventListener('click', () => {
      if (this._currentInviteCode) {
        this._copyToClipboard(this._currentInviteCode, `CODE ${this._currentInviteCode} COPIED`);
      }
    });

    this.el.btnCopyLink?.addEventListener('click', () => {
      if (this._currentInviteUrl) {
        this._copyToClipboard(this._currentInviteUrl, 'INVITE LINK COPIED TO CLIPBOARD');
      }
    });

    // Lobby: Join Room
    this.el.joinCodeInput?.addEventListener('input', () => {
      if (!this.el.joinCodeInput) return;
      const clean = normalizeRoomCode(this.el.joinCodeInput.value);
      if (this.el.joinCodeInput.value !== clean) {
        this.el.joinCodeInput.value = clean;
      }
    });

    this.el.joinRoomForm?.addEventListener('submit', (e) => {
      e.preventDefault();
      const code = normalizeRoomCode(this.el.joinCodeInput?.value || '');
      this.handlers.onJoinRoom?.(code);
    });

    // Lobby: Quick Modes
    this.el.btnPlayAi?.addEventListener('click', () => {
      this.handlers.onStartAi?.();
    });

    this.el.btnPlayLocal?.addEventListener('click', () => {
      this.handlers.onStartLocal?.();
    });

    // Mouse Aim Toggle (Lobby + HUD)
    this.el.toggleMouseAim?.addEventListener('change', () => {
      this.handlers.onToggleMouseAim?.(Boolean(this.el.toggleMouseAim.checked));
    });

    this.el.hudMouseAimBtn?.addEventListener('click', () => {
      const next = !this.el.toggleMouseAim?.checked;
      this.setMouseAimEnabled(next);
      this.handlers.onToggleMouseAim?.(next);
    });

    // Audio Mute Toggle (Lobby + HUD)
    this.el.lobbyMuteBtn?.addEventListener('click', () => {
      this.handlers.onToggleMute?.();
    });

    this.el.hudMuteBtn?.addEventListener('click', () => {
      this.handlers.onToggleMute?.();
    });

    // Exit Match -> Return to Hangar
    this.el.hudExitBtn?.addEventListener('click', () => {
      this.handlers.onExitMatch?.();
    });

    // Victory Modal Buttons
    this.el.btnRematch?.addEventListener('click', () => {
      this.handlers.onRematch?.();
    });

    this.el.btnReturnHangar?.addEventListener('click', () => {
      this.handlers.onExitMatch?.();
    });
  }

  async _copyToClipboard(text, toastMsg) {
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(text);
      } else {
        const ta = document.createElement('textarea');
        ta.value = text;
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        document.execCommand('copy');
        ta.remove();
      }
      this.showToast(toastMsg);
    } catch {
      this.showToast('COPY FAILED — SELECT MANUALLY');
    }
  }

  // =========================================================================
  // SCREEN NAVIGATION
  // =========================================================================
  showGate() {
    this.el.gateScreen?.classList.remove('hidden');
    this.el.lobbyScreen?.classList.add('hidden');
    this.el.hud?.classList.add('hidden');
    this.el.victoryModal?.classList.add('hidden');
    this.el.empGlitch?.classList.remove('active');
    this.hideBanner();
    setTimeout(() => this.el.gateInput?.focus(), 60);
  }

  showGateError(message = 'INVALID CLEARANCE CODE — ACCESS DENIED') {
    if (this.el.gateError) {
      this.el.gateError.textContent = message;
    }
    if (this.el.gatePanel) {
      this.el.gatePanel.classList.remove('shake');
      void this.el.gatePanel.offsetWidth; // trigger reflow for repeat shake
      this.el.gatePanel.classList.add('shake');
    }
    if (this.el.gateInput) {
      this.el.gateInput.select();
    }
  }

  clearGateError() {
    if (this.el.gateError) this.el.gateError.textContent = '';
  }

  showLobby(prefillRoomCode = '') {
    this.el.gateScreen?.classList.add('hidden');
    this.el.lobbyScreen?.classList.remove('hidden');
    this.el.hud?.classList.add('hidden');
    this.el.victoryModal?.classList.add('hidden');
    this.el.empGlitch?.classList.remove('active');
    this.hideBanner();
    this._victoryShownForMatch = false;

    if (prefillRoomCode && this.el.joinCodeInput) {
      const clean = normalizeRoomCode(prefillRoomCode);
      this.el.joinCodeInput.value = clean;
      if (clean.length === 6) {
        this.setJoinStatus(`Invite code ${clean} detected — click CONNECT to join!`, false);
      }
    }
  }

  showHud({ mode = 'ai', localPlayerId = 0, roomCode = '' } = {}) {
    this.el.gateScreen?.classList.add('hidden');
    this.el.lobbyScreen?.classList.add('hidden');
    this.el.victoryModal?.classList.add('hidden');
    this.el.hud?.classList.remove('hidden');
    this._victoryShownForMatch = false;

    if (this.el.p1Name) this.el.p1Name.textContent = PLAYER_THEMES[0].callsign;
    if (this.el.p2Name) this.el.p2Name.textContent = PLAYER_THEMES[1].callsign;
    if (this.el.p2BadgeLabel) {
      this.el.p2BadgeLabel.textContent = mode === 'ai' ? 'AI' : 'P2';
    }

    if (this.el.hudModeBadge) {
      if (mode === 'online') {
        const tag = localPlayerId === 0 ? 'HOST · P1' : 'GUEST · P2';
        this.el.hudModeBadge.textContent = roomCode ? `ONLINE ${roomCode} · ${tag}` : `ONLINE · ${tag}`;
      } else if (mode === 'local') {
        this.el.hudModeBadge.textContent = 'LOCAL 1V1 DUEL';
      } else {
        this.el.hudModeBadge.textContent = 'SOLO VS AI ACE';
      }
    }

    // Show/hide ping pill and mouse aim button depending on mode
    if (this.el.hudPing) {
      this.el.hudPing.classList.toggle('hidden', mode !== 'online');
    }
    if (this.el.hudMouseAimBtn) {
      this.el.hudMouseAimBtn.classList.toggle('hidden', mode === 'local');
    }
  }

  // =========================================================================
  // LOBBY ROOM STATE HELPERS
  // =========================================================================
  showHostWaiting({ roomCode, inviteUrl, status }) {
    this._currentInviteCode = roomCode || '';
    this._currentInviteUrl = inviteUrl || '';
    this.el.hostRoomPanel?.classList.remove('hidden');
    if (this.el.roomCodeDisplay) {
      this.el.roomCodeDisplay.textContent = roomCode || '------';
    }
    if (this.el.hostStatusText && status) {
      this.el.hostStatusText.textContent = status;
    }
    if (this.el.btnCreateRoom) {
      this.el.btnCreateRoom.disabled = true;
      this.el.btnCreateRoom.textContent = 'ROOM ACTIVE';
    }
  }

  setHostStatus(message) {
    if (this.el.hostStatusText) {
      this.el.hostStatusText.textContent = message;
    }
  }

  resetHostPanel() {
    this._currentInviteCode = '';
    this._currentInviteUrl = '';
    this.el.hostRoomPanel?.classList.add('hidden');
    if (this.el.btnCreateRoom) {
      this.el.btnCreateRoom.disabled = false;
      this.el.btnCreateRoom.textContent = 'CREATE ROOM';
    }
  }

  setJoinStatus(message, isError = false) {
    if (!this.el.joinStatusText) return;
    this.el.joinStatusText.textContent = message || '';
    this.el.joinStatusText.style.color = isError ? '#ff624a' : '#ffb84d';
  }

  setJoinBusy(busy) {
    if (this.el.btnJoinRoom) {
      this.el.btnJoinRoom.disabled = busy;
      this.el.btnJoinRoom.textContent = busy ? 'CONNECTING...' : 'CONNECT';
    }
  }

  // =========================================================================
  // SETTINGS SYNC (AUDIO MUTE & MOUSE AIM)
  // =========================================================================
  setMuted(muted) {
    const icon = muted ? '🔇' : '🔊';
    if (this.el.hudMuteIcon) this.el.hudMuteIcon.textContent = icon;
    if (this.el.lobbyMuteIcon) this.el.lobbyMuteIcon.textContent = icon;
    if (this.el.lobbyMuteText) this.el.lobbyMuteText.textContent = muted ? 'AUDIO OFF' : 'AUDIO ON';
  }

  setMouseAimEnabled(enabled) {
    const on = Boolean(enabled);
    if (this.el.toggleMouseAim) this.el.toggleMouseAim.checked = on;
    if (this.el.hudMouseAimLabel) {
      this.el.hudMouseAimLabel.textContent = on ? 'MOUSE AIM: ON' : 'MOUSE AIM: OFF';
    }
    if (this.el.hudMouseAimBtn) {
      this.el.hudMouseAimBtn.classList.toggle('active', on);
    }
  }

  updatePing(pingMs) {
    if (!this.el.hudPing || !this.el.hudPingVal) return;
    const ms = Math.max(0, Math.round(Number(pingMs) || 0));
    this.el.hudPingVal.textContent = `${ms} ms`;
    this.el.hudPing.classList.remove('warn', 'bad');
    if (ms >= 130) {
      this.el.hudPing.classList.add('bad');
    } else if (ms >= 70) {
      this.el.hudPing.classList.add('warn');
    }
  }

  // =========================================================================
  // LIVE HUD UPDATE FROM SIMULATION STATE
  // =========================================================================
  updateHud(state, localPlayerId = 0, mode = 'ai') {
    if (!state || !Array.isArray(state.jets) || state.jets.length < 2) return;

    const p1 = state.jets[0];
    const p2 = state.jets[1];
    const localJet = state.jets[localPlayerId] || p1;

    // 1. P1 & P2 Hull / Shield Bars
    this._updatePilotBars(p1, this.el.p1HpBar, this.el.p1HpVal, this.el.p1ShieldBar, this.el.p1ShieldVal);
    this._updatePilotBars(p2, this.el.p2HpBar, this.el.p2HpVal, this.el.p2ShieldBar, this.el.p2ShieldVal);

    // 2. Round Pips
    const scores = state.scores || [0, 0];
    this.el.p1Pips.forEach((pip, idx) => pip?.classList.toggle('won', scores[0] > idx));
    this.el.p2Pips.forEach((pip, idx) => pip?.classList.toggle('won', scores[1] > idx));

    // 3. Pilot Status Chips
    this._updatePilotChips(p1, this.el.p1StreakChip, this.el.p1PowerupChip, this.el.p1EmpChip);
    this._updatePilotChips(p2, this.el.p2StreakChip, this.el.p2PowerupChip, this.el.p2EmpChip);

    // 4. Round & Timer + Sudden Death
    if (this.el.hudRound) {
      this.el.hudRound.textContent = `ROUND ${state.round || 1} / 3`;
    }
    if (this.el.hudTimer) {
      this.el.hudTimer.textContent = state.suddenDeath ? '0:00' : formatClock(state.roundTimer ?? 90);
      this.el.hudTimer.classList.toggle('urgent', state.suddenDeath || (state.roundTimer ?? 90) <= 15);
    }
    if (this.el.hudStormAlert) {
      this.el.hudStormAlert.classList.toggle('hidden', !state.suddenDeath);
    }

    // 5. Local Pilot Ability Cooldowns
    this._updateAbilityDeck(localJet);

    // 6. Local Pilot Streak, Overdrive Tier & Rail Charge
    this._updateStreakAndRail(localJet);

    // 7. Local Pilot Active Powerup Banner
    this._updatePowerupBanner(localJet);

    // 8. EMP Scramble Full-Screen Glitch Overlay
    const scrambled =
      mode === 'local'
        ? (p1.empScrambleTimer > 0 && p1.alive) || (p2.empScrambleTimer > 0 && p2.alive)
        : localJet.empScrambleTimer > 0 && localJet.alive;
    this.el.empGlitch?.classList.toggle('active', Boolean(scrambled));

    // 9. Tactical Corner Minimap
    this._renderMinimap(state, localPlayerId);

    // 10. Match Victory Modal Trigger
    if (state.phase === 'MATCH_END' && !this._victoryShownForMatch) {
      this._victoryShownForMatch = true;
      this.showVictoryModal(state, mode);
    }
  }

  _updatePilotBars(jet, hpBar, hpVal, shieldBar, shieldVal) {
    const maxHp = jet.maxHp || JET_CONFIG.maxHp;
    const maxShd = jet.maxShield || JET_CONFIG.maxShield;
    const hpPct = clamp((jet.hp / maxHp) * 100, 0, 100);
    const shdPct = clamp((jet.shield / maxShd) * 100, 0, 100);

    if (hpBar) {
      hpBar.style.width = `${hpPct.toFixed(1)}%`;
      hpBar.classList.toggle('critical', hpPct > 0 && hpPct <= 28);
    }
    if (hpVal) hpVal.textContent = String(Math.max(0, Math.ceil(jet.hp)));

    if (shieldBar) shieldBar.style.width = `${shdPct.toFixed(1)}%`;
    if (shieldVal) shieldVal.textContent = String(Math.max(0, Math.ceil(jet.shield)));
  }

  _updatePilotChips(jet, streakChip, powerupChip, empChip) {
    if (streakChip) {
      const showStreak = (jet.streak || 0) >= 2;
      streakChip.classList.toggle('hidden', !showStreak);
      if (showStreak) streakChip.textContent = `${jet.streak}x STREAK`;
    }
    if (powerupChip) {
      const buff = jet.activeBuff;
      powerupChip.classList.toggle('hidden', !buff);
      if (buff) {
        const def = POWERUP_TYPES[buff.type];
        powerupChip.textContent = `${def?.short || buff.label || buff.type} ${Math.max(0, buff.remaining || 0).toFixed(1)}s`;
      }
    }
    if (empChip) {
      empChip.classList.toggle('hidden', !((jet.empScrambleTimer || 0) > 0));
    }
  }

  _updateAbilityDeck(jet) {
    const cds = jet.cooldowns || {};
    const maxMap = {
      laser: WEAPONS.laser.railCooldown,
      emp: WEAPONS.emp.cooldown,
      shield: WEAPONS.shield.cooldown,
      sonic: WEAPONS.sonic.cooldown,
      dash: WEAPONS.dash.cooldown,
    };

    for (const key of Object.keys(this.el.abilities)) {
      const pill = this.el.abilities[key];
      if (!pill) continue;
      const cd = Math.max(0, cds[key] || 0);
      const maxCd = maxMap[key] || 1;
      const sweep = pill.querySelector('.ability-cd-sweep');
      const txt = pill.querySelector('.ability-cd-text');

      // Laser rapid-fire cooldown is tiny (0.16s); only show sweep for longer rail cooldowns
      const showCd = key === 'laser' ? cd > 0.2 : cd > 0.05;
      const pct = showCd ? clamp((cd / maxCd) * 100, 0, 100) : 0;

      if (sweep) sweep.style.height = `${pct.toFixed(1)}%`;
      if (txt) txt.textContent = showCd ? `${cd.toFixed(1)}` : '';

      pill.classList.toggle('ready', !showCd);
      pill.classList.toggle('on-cooldown', showCd);

      const activeNow =
        (key === 'shield' && (jet.shieldActiveTimer || 0) > 0) ||
        (key === 'dash' && (jet.dashTimer || 0) > 0) ||
        (key === 'laser' && (jet.railCharge || 0) > 0.15);
      pill.classList.toggle('active-skill', activeNow);
    }
  }

  _updateStreakAndRail(jet) {
    const streak = jet.streak || 0;
    const tier = jet.overdriveTier || 0;

    if (this.el.hudStreakCount) {
      this.el.hudStreakCount.textContent = `${streak}x`;
    }
    if (this.el.hudStreakBar) {
      const pct = clamp((streak / 8) * 100, 0, 100);
      this.el.hudStreakBar.style.width = `${pct.toFixed(1)}%`;
    }
    if (this.el.hudStreakTier) {
      const tierDef = STREAK_CONFIG.tiers.find((t) => t.id === tier);
      if (tierDef) {
        this.el.hudStreakTier.textContent = tierDef.name;
        this.el.hudStreakTier.style.color = tierDef.color;
      } else {
        this.el.hudStreakTier.textContent = 'STANDARD CORE';
        this.el.hudStreakTier.style.color = '';
      }
    }

    const railCharge = clamp(jet.railCharge || 0, 0, 1);
    if (this.el.hudRailBar) {
      this.el.hudRailBar.style.width = `${(railCharge * 100).toFixed(1)}%`;
    }
    if (this.el.hudRailWrap) {
      this.el.hudRailWrap.classList.toggle('charging', railCharge > 0.04);
    }
  }

  _updatePowerupBanner(jet) {
    const banner = this.el.hudPowerupBanner;
    if (!banner) return;

    const buff = jet.activeBuff;
    const isApex = (jet.apexTimer || 0) > 0;

    if (!buff && !isApex) {
      banner.classList.add('hidden');
      return;
    }

    banner.classList.remove('hidden');
    if (isApex) {
      const color = '#ff3b7f';
      banner.style.borderColor = color;
      banner.style.color = color;
      if (this.el.hudPowerupLabel) this.el.hudPowerupLabel.textContent = 'APEX OVERDRIVE ACTIVE';
      if (this.el.hudPowerupTimer) this.el.hudPowerupTimer.textContent = `${jet.apexTimer.toFixed(1)}s`;
    } else if (buff) {
      const def = POWERUP_TYPES[buff.type] || {};
      const color = buff.color || def.color || '#ff9d2e';
      banner.style.borderColor = color;
      banner.style.color = color;
      if (this.el.hudPowerupLabel) this.el.hudPowerupLabel.textContent = def.label || buff.label || buff.type;
      if (this.el.hudPowerupTimer) this.el.hudPowerupTimer.textContent = `${Math.max(0, buff.remaining || 0).toFixed(1)}s`;
    }
  }

  // =========================================================================
  // TACTICAL CORNER MINIMAP RENDERER
  // =========================================================================
  _renderMinimap(state, localPlayerId) {
    const ctx = this.minimapCtx;
    const canvas = this.el.minimapCanvas;
    if (!ctx || !canvas) return;

    const w = canvas.width;
    const h = canvas.height;
    const sx = w / ARENA_W;
    const sy = h / ARENA_H;

    ctx.clearRect(0, 0, w, h);

    // Subtle radar grid
    ctx.strokeStyle = 'rgba(0, 240, 255, 0.1)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(w * 0.5, 0);
    ctx.lineTo(w * 0.5, h);
    ctx.moveTo(0, h * 0.5);
    ctx.lineTo(w, h * 0.5);
    ctx.stroke();

    // Sudden Death storm ring
    if (state.suddenDeath && state.suddenDeathRadius) {
      ctx.strokeStyle = 'rgba(255, 68, 34, 0.85)';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.ellipse(
        w * 0.5,
        h * 0.5,
        state.suddenDeathRadius * sx,
        state.suddenDeathRadius * sy,
        0,
        0,
        Math.PI * 2
      );
      ctx.stroke();
    }

    // Barriers
    if (Array.isArray(state.barriers)) {
      ctx.fillStyle = 'rgba(100, 195, 255, 0.45)';
      for (const b of state.barriers) {
        if (!b.active) continue;
        ctx.fillRect((b.x - b.w * 0.5) * sx, (b.y - b.h * 0.5) * sy, Math.max(2, b.w * sx), Math.max(2, b.h * sy));
      }
    }

    // Relay Pylons
    if (Array.isArray(state.pylons)) {
      for (const p of state.pylons) {
        ctx.fillStyle = p.glowTimer > 0 ? '#d88aff' : 'rgba(130, 170, 220, 0.55)';
        ctx.beginPath();
        ctx.arc(p.x * sx, p.y * sy, Math.max(2.5, p.radius * sx), 0, Math.PI * 2);
        ctx.fill();
      }
    }

    // Powerup Pods
    if (Array.isArray(state.powerups)) {
      for (const pod of state.powerups) {
        ctx.fillStyle = pod.color || '#ffe066';
        ctx.beginPath();
        ctx.arc(pod.x * sx, pod.y * sy, 3.2, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    // Projectiles (tiny dots)
    if (Array.isArray(state.projectiles)) {
      for (const proj of state.projectiles) {
        ctx.fillStyle = proj.ownerId === 0 ? 'rgba(0,240,255,0.7)' : 'rgba(255,140,40,0.7)';
        ctx.fillRect(proj.x * sx - 1, proj.y * sy - 1, 2, 2);
      }
    }

    // Jets (directional triangles)
    for (let i = 0; i < state.jets.length; i++) {
      const jet = state.jets[i];
      if (!jet || !jet.alive) continue;
      const x = jet.x * sx;
      const y = jet.y * sy;
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(jet.angle);
      ctx.fillStyle = i === 0 ? '#00F0FF' : '#FF6622';
      ctx.beginPath();
      ctx.moveTo(6, 0);
      ctx.lineTo(-4.5, -4);
      ctx.lineTo(-2.5, 0);
      ctx.lineTo(-4.5, 4);
      ctx.closePath();
      ctx.fill();
      if (i === localPlayerId) {
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 1;
        ctx.stroke();
      }
      ctx.restore();
    }
  }

  // =========================================================================
  // COMBAT EVENT CALLOUTS (COUNTDOWN / STREAKS / PARRIES / ROUND END)
  // =========================================================================
  processEvents(events, state) {
    if (!Array.isArray(events) || events.length === 0) return;

    for (const ev of events) {
      if (!ev || !ev.type) continue;
      switch (ev.type) {
        case 'countdown_tick':
          this.showBanner({
            kicker: `ROUND ${ev.round || state?.round || 1} OF 3`,
            title: String(ev.value),
            sub: 'PREPARE FOR INTERCEPT',
            tone: 'cyan',
            durationMs: 920,
          });
          break;
        case 'fight_start':
          this.showBanner({
            kicker: `ROUND ${ev.round || state?.round || 1}`,
            title: 'ENGAGE!',
            sub: 'WEAPONS FREE',
            tone: 'amber',
            durationMs: 1100,
          });
          break;
        case 'sudden_death':
          this.showBanner({
            kicker: 'STORM COLLAPSE',
            title: 'SUDDEN DEATH',
            sub: 'STAY INSIDE THE ORBITAL RING!',
            tone: 'crimson',
            durationMs: 2100,
          });
          break;
        case 'streak_tier': {
          const pilot = PLAYER_THEMES[ev.jetId]?.callsign || 'PILOT';
          const tierDef = STREAK_CONFIG.tiers.find((t) => t.id === ev.tier);
          this.showBanner({
            kicker: `${pilot} · ${ev.streak} HIT STREAK`,
            title: tierDef?.name || 'OVERCHARGE!',
            sub: tierDef?.subtitle || 'SYSTEMS SUPERCHARGED',
            tone: ev.tier >= 3 ? 'crimson' : ev.tier === 2 ? 'amber' : 'cyan',
            durationMs: 1600,
          });
          break;
        }
        case 'parry_reflect': {
          const pilot = PLAYER_THEMES[ev.jetId]?.callsign || 'PILOT';
          this.showBanner({
            kicker: pilot,
            title: 'PERFECT PARRY!',
            sub: '1.65x REFLECTED COUNTER-BEAM',
            tone: 'cyan',
            durationMs: 950,
          });
          break;
        }
        case 'round_end': {
          const winnerName =
            ev.winnerId === 0 || ev.winnerId === 1
              ? `${PLAYER_THEMES[ev.winnerId].callsign} TAKES ROUND ${ev.round}`
              : `ROUND ${ev.round} DRAW`;
          const s = ev.scores || state?.scores || [0, 0];
          this.showBanner({
            kicker: `SCORE ${s[0]} — ${s[1]}`,
            title: ev.winnerId === 0 || ev.winnerId === 1 ? 'ROUND VICTORY' : 'DOUBLE KO',
            sub: winnerName,
            tone: ev.winnerId === 1 ? 'amber' : 'cyan',
            durationMs: 2400,
          });
          break;
        }
        default:
          break;
      }
    }
  }

  showBanner({ kicker = '', title = '', sub = '', tone = 'cyan', durationMs = 1400 } = {}) {
    if (!this.el.centerBanner) return;
    if (this._bannerTimeout) {
      clearTimeout(this._bannerTimeout);
      this._bannerTimeout = null;
    }

    if (this.el.centerBannerKicker) this.el.centerBannerKicker.textContent = kicker;
    if (this.el.centerBannerTitle) this.el.centerBannerTitle.textContent = title;
    if (this.el.centerBannerSub) this.el.centerBannerSub.textContent = sub;

    this.el.centerBanner.classList.remove('tone-cyan', 'tone-amber', 'tone-crimson', 'tone-violet');
    this.el.centerBanner.classList.add(`tone-${tone}`, 'visible');

    if (durationMs > 0) {
      this._bannerTimeout = setTimeout(() => {
        this.hideBanner();
      }, durationMs);
    }
  }

  hideBanner() {
    if (this._bannerTimeout) {
      clearTimeout(this._bannerTimeout);
      this._bannerTimeout = null;
    }
    this.el.centerBanner?.classList.remove('visible');
  }

  // =========================================================================
  // MATCH VICTORY STATS MODAL
  // =========================================================================
  showVictoryModal(state, mode = 'ai') {
    if (!this.el.victoryModal || !state) return;

    const winnerId = state.matchWinner;
    const scores = state.scores || [0, 0];
    const st0 = state.stats?.[0] || {};
    const st1 = state.stats?.[1] || {};

    if (this.el.victoryKicker) {
      this.el.victoryKicker.textContent =
        mode === 'online' ? 'ONLINE MATCH COMPLETE // BEST OF 3' : 'MATCH COMPLETE // BEST OF 3';
    }

    if (this.el.victoryTitle) {
      if (winnerId === 0) {
        this.el.victoryTitle.textContent = 'P1 INTERCEPTOR WINS';
        this.el.victoryTitle.classList.remove('p2-win');
      } else if (winnerId === 1) {
        this.el.victoryTitle.textContent = mode === 'ai' ? 'AI ACE STRIKER WINS' : 'P2 STRIKER WINS';
        this.el.victoryTitle.classList.add('p2-win');
      } else {
        this.el.victoryTitle.textContent = 'STALEMATE';
        this.el.victoryTitle.classList.remove('p2-win');
      }
    }

    if (this.el.victoryScore) {
      const s0 = Number.isFinite(Number(scores[0])) ? Number(scores[0]) : 0;
      const s1 = Number.isFinite(Number(scores[1])) ? Number(scores[1]) : 0;
      const p1Span = document.createElement('span');
      p1Span.className = 'score-p1';
      p1Span.textContent = String(s0);
      const sepSpan = document.createElement('span');
      sepSpan.className = 'score-sep';
      sepSpan.textContent = '—';
      const p2Span = document.createElement('span');
      p2Span.className = 'score-p2';
      p2Span.textContent = String(s1);
      this.el.victoryScore.replaceChildren(p1Span, sepSpan, p2Span);
    }

    if (this.el.statP1Hits) this.el.statP1Hits.textContent = String(st0.hits ?? 0);
    if (this.el.statP2Hits) this.el.statP2Hits.textContent = String(st1.hits ?? 0);
    if (this.el.statP1Streak) this.el.statP1Streak.textContent = String(st0.maxStreak ?? 0);
    if (this.el.statP2Streak) this.el.statP2Streak.textContent = String(st1.maxStreak ?? 0);
    if (this.el.statP1Parries) this.el.statP1Parries.textContent = String(st0.parries ?? 0);
    if (this.el.statP2Parries) this.el.statP2Parries.textContent = String(st1.parries ?? 0);
    if (this.el.statP1Emp) this.el.statP1Emp.textContent = String(st0.empChains ?? 0);
    if (this.el.statP2Emp) this.el.statP2Emp.textContent = String(st1.empChains ?? 0);

    this.setRematchStatus('');
    if (this.el.btnRematch) {
      this.el.btnRematch.disabled = false;
      this.el.btnRematch.textContent = 'REMATCH';
    }

    this.el.victoryModal.classList.remove('hidden');
  }

  hideVictoryModal() {
    this.el.victoryModal?.classList.add('hidden');
    this._victoryShownForMatch = false;
  }

  setRematchStatus(msg, waiting = false) {
    if (this.el.rematchStatus) {
      this.el.rematchStatus.textContent = msg || '';
    }
    if (this.el.btnRematch) {
      this.el.btnRematch.disabled = Boolean(waiting);
      this.el.btnRematch.textContent = waiting ? 'WAITING FOR RIVAL...' : 'REMATCH';
    }
  }

  showToast(message, durationMs = 2400) {
    if (!this.el.toast) return;
    if (this._toastTimeout) {
      clearTimeout(this._toastTimeout);
    }
    this.el.toast.textContent = message;
    this.el.toast.classList.remove('hidden');
    this._toastTimeout = setTimeout(() => {
      this.el.toast?.classList.add('hidden');
    }, durationMs);
  }
}
