// Spectrogram-Driven + Procedural Web Audio DSP Sound Engine for AETHER VANGUARD
// Implements Kevin Ngo's Ch. 9 ("Paint the sound"): plays spectrogram-decoded WAV clips
// (assets/sfx/laser.wav, emp.wav, sonic.wav, shield.wav) layered with crisp Web Audio synthesis
// and an adaptive dark-synth battle pulse that escalates with state.stormIntensity.

const SFX_FILES = {
  laser: './assets/sfx/laser.wav',
  emp: './assets/sfx/emp.wav',
  sonic: './assets/sfx/sonic.wav',
  shield: './assets/sfx/shield.wav',
};

// Dark stratospheric synth bass / arp scale (D minor / Phrygian neo-arcade feel)
const BASS_NOTES = [73.42, 73.42, 87.31, 73.42, 110.0, 98.0, 82.41, 65.41]; // D2, F2, A2, G2, E2, C2
const ARP_NOTES = [293.66, 349.23, 440.0, 523.25, 587.33, 440.0, 392.0, 329.63];

export class SoundEngine {
  constructor() {
    this.ctx = null;
    this.masterGain = null;
    this.sfxGain = null;
    this.musicGain = null;
    this.compressor = null;
    this.noiseBuffer = null;

    this.buffers = new Map();
    this._loadingStarted = false;
    this._muted = false;
    this._unlocked = false;

    // Anti-spam per-event throttle timestamps (AudioContext time)
    this._lastPlayTime = new Map();

    // Adaptive battle synth pulse state
    this._musicActive = false;
    this._stormIntensity = 0;
    this._stepIndex = 0;
    this._nextStepTime = 0;
    this._musicTimer = null;

    // Restore mute preference
    try {
      const saved = localStorage.getItem('aether_vanguard_muted');
      if (saved === '1') this._muted = true;
    } catch {
      // Ignore storage errors
    }
  }

  isMuted() {
    return this._muted;
  }

  setMuted(muted) {
    this._muted = Boolean(muted);
    try {
      localStorage.setItem('aether_vanguard_muted', this._muted ? '1' : '0');
    } catch {
      // Ignore
    }
    if (this.masterGain && this.ctx) {
      const now = this.ctx.currentTime;
      this.masterGain.gain.cancelScheduledValues(now);
      this.masterGain.gain.setTargetAtTime(this._muted ? 0.0001 : 0.85, now, 0.02);
    }
    return this._muted;
  }

  toggleMute() {
    return this.setMuted(!this._muted);
  }

  /**
   * Must be called inside a user gesture (click / keydown) to unlock Web Audio.
   */
  unlock() {
    if (!this.ctx) {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return false;

      this.ctx = new AudioCtx();

      this.compressor = this.ctx.createDynamicsCompressor();
      this.compressor.threshold.value = -14;
      this.compressor.knee.value = 18;
      this.compressor.ratio.value = 6;
      this.compressor.attack.value = 0.004;
      this.compressor.release.value = 0.14;

      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.value = this._muted ? 0.0001 : 0.85;

      this.sfxGain = this.ctx.createGain();
      this.sfxGain.gain.value = 0.95;

      this.musicGain = this.ctx.createGain();
      this.musicGain.gain.value = 0.24;

      this.sfxGain.connect(this.compressor);
      this.musicGain.connect(this.compressor);
      this.compressor.connect(this.masterGain);
      this.masterGain.connect(this.ctx.destination);

      this.noiseBuffer = this._createNoiseBuffer(2.0);
    }

    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }

    this._unlocked = true;

    if (!this._loadingStarted) {
      this._loadingStarted = true;
      this._loadSpectrogramClips();
    }

    return true;
  }

  async _loadSpectrogramClips() {
    if (!this.ctx || typeof fetch !== 'function') return;
    const entries = Object.entries(SFX_FILES);
    await Promise.all(
      entries.map(async ([key, url]) => {
        try {
          const res = await fetch(url);
          if (!res.ok) return;
          const arr = await res.arrayBuffer();
          const decoded = await this.ctx.decodeAudioData(arr);
          this.buffers.set(key, decoded);
        } catch {
          // Gracefully ignore missing/undecodable WAVs — procedural DSP layer always plays
        }
      })
    );
  }

  _createNoiseBuffer(durationSec) {
    const sampleRate = this.ctx.sampleRate;
    const length = Math.floor(sampleRate * durationSec);
    const buf = this.ctx.createBuffer(1, length, sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < length; i++) {
      data[i] = Math.random() * 2 - 1;
    }
    return buf;
  }

  _canPlay(key, minGapSec = 0.025) {
    if (!this.ctx || this.ctx.state !== 'running' || this._muted) return false;
    const now = this.ctx.currentTime;
    const prev = this._lastPlayTime.get(key) || 0;
    if (now - prev < minGapSec) return false;
    this._lastPlayTime.set(key, now);
    return true;
  }

  /**
   * Plays a spectrogram-decoded WAV clip (if loaded) with optional pitch shift & band shaping.
   */
  _playSample(key, { gain = 0.35, rate = 1.0, detune = 0, duration = null, filterFreq = null } = {}) {
    const buf = this.buffers.get(key);
    if (!buf || !this.ctx) return;

    const now = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = buf;
    src.playbackRate.value = rate;
    if (detune) src.detune.value = detune;

    const g = this.ctx.createGain();
    g.gain.setValueAtTime(gain, now);
    const clipDur = duration ? Math.min(duration, buf.duration / rate) : buf.duration / rate;
    g.gain.exponentialRampToValueAtTime(0.001, now + Math.max(0.06, clipDur));

    if (filterFreq) {
      const filter = this.ctx.createBiquadFilter();
      filter.type = 'bandpass';
      filter.frequency.value = filterFreq;
      filter.Q.value = 1.2;
      src.connect(filter);
      filter.connect(g);
    } else {
      src.connect(g);
    }

    g.connect(this.sfxGain);
    src.start(now);
    if (duration) {
      src.stop(now + duration + 0.02);
    }
  }

  // =========================================================================
  // ADAPTIVE BATTLE SYNTH PULSE (ESCALATES WITH stormIntensity)
  // =========================================================================
  setBattleMusic(active, stormIntensity = 0) {
    this._stormIntensity = Math.max(0, Math.min(1, Number(stormIntensity) || 0));
    const shouldPlay = Boolean(active);

    if (shouldPlay && !this._musicActive) {
      this._musicActive = true;
      if (this.ctx) {
        this._nextStepTime = this.ctx.currentTime + 0.05;
        this._stepIndex = 0;
      }
      if (!this._musicTimer) {
        this._musicTimer = setInterval(() => this._scheduleMusicSteps(), 45);
      }
    } else if (!shouldPlay && this._musicActive) {
      this._musicActive = false;
      if (this._musicTimer) {
        clearInterval(this._musicTimer);
        this._musicTimer = null;
      }
    }
  }

  _scheduleMusicSteps() {
    if (!this._musicActive || !this.ctx || this.ctx.state !== 'running') return;

    const intensity = this._stormIntensity;
    // Tempo subtly accelerates from 124 BPM to 142 BPM as storm intensifies
    const bpm = 124 + intensity * 18;
    const stepDur = 60 / bpm / 2; // eighth-note pulse

    const lookahead = 0.14;
    if (this._nextStepTime < this.ctx.currentTime) {
      this._nextStepTime = this.ctx.currentTime + 0.02;
    }

    while (this._nextStepTime < this.ctx.currentTime + lookahead) {
      this._playSynthPulseStep(this._nextStepTime, this._stepIndex, stepDur, intensity);
      this._nextStepTime += stepDur;
      this._stepIndex = (this._stepIndex + 1) % 16;
    }
  }

  _playSynthPulseStep(time, step, stepDur, intensity) {
    // 1. Deep sawtooth sub-bass pulse
    const bassFreq = BASS_NOTES[step % BASS_NOTES.length];
    const osc = this.ctx.createOscillator();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(bassFreq, time);

    const filter = this.ctx.createBiquadFilter();
    filter.type = 'lowpass';
    const baseCutoff = 260 + intensity * 780 + (step % 4 === 0 ? 180 : 0);
    filter.frequency.setValueAtTime(baseCutoff, time);
    filter.frequency.exponentialRampToValueAtTime(140 + intensity * 240, time + stepDur * 0.85);
    filter.Q.value = 3.2 + intensity * 3.5;

    const gain = this.ctx.createGain();
    const amp = 0.22 + intensity * 0.14;
    gain.gain.setValueAtTime(0.0001, time);
    gain.gain.linearRampToValueAtTime(amp, time + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.0008, time + stepDur * 0.9);

    osc.connect(filter);
    filter.connect(gain);
    gain.connect(this.musicGain);
    osc.start(time);
    osc.stop(time + stepDur);

    // 2. Kick thump on beats 0, 4, 8, 12
    if (step % 4 === 0) {
      const kOsc = this.ctx.createOscillator();
      kOsc.type = 'sine';
      kOsc.frequency.setValueAtTime(118 + intensity * 24, time);
      kOsc.frequency.exponentialRampToValueAtTime(38, time + 0.12);

      const kGain = this.ctx.createGain();
      kGain.gain.setValueAtTime(0.32 + intensity * 0.16, time);
      kGain.gain.exponentialRampToValueAtTime(0.001, time + 0.14);

      kOsc.connect(kGain);
      kGain.connect(this.musicGain);
      kOsc.start(time);
      kOsc.stop(time + 0.15);
    }

    // 3. Ethereal high-altitude cyber arp shimmer (opens up with stormIntensity)
    if (intensity > 0.12 || step % 2 === 1) {
      const arpFreq = ARP_NOTES[(step + Math.floor(step / 4)) % ARP_NOTES.length];
      const aOsc = this.ctx.createOscillator();
      aOsc.type = 'triangle';
      aOsc.frequency.setValueAtTime(arpFreq * (intensity > 0.65 && step % 4 === 3 ? 2 : 1), time);

      const aGain = this.ctx.createGain();
      const aAmp = 0.045 + intensity * 0.085;
      aGain.gain.setValueAtTime(0.0001, time);
      aGain.gain.linearRampToValueAtTime(aAmp, time + 0.008);
      aGain.gain.exponentialRampToValueAtTime(0.0006, time + stepDur * 0.72);

      aOsc.connect(aGain);
      aGain.connect(this.musicGain);
      aOsc.start(time);
      aOsc.stop(time + stepDur * 0.78);
    }

    // 4. Crisp hi-hat tick on off-beats when intensity rises
    if (intensity > 0.25 && step % 2 === 1 && this.noiseBuffer) {
      const nSrc = this.ctx.createBufferSource();
      nSrc.buffer = this.noiseBuffer;
      const hp = this.ctx.createBiquadFilter();
      hp.type = 'highpass';
      hp.frequency.value = 7200;

      const hGain = this.ctx.createGain();
      hGain.gain.setValueAtTime(0.03 + intensity * 0.05, time);
      hGain.gain.exponentialRampToValueAtTime(0.0005, time + 0.045);

      nSrc.connect(hp);
      hp.connect(hGain);
      hGain.connect(this.musicGain);
      nSrc.start(time, Math.random() * 1.2, 0.05);
    }
  }

  // =========================================================================
  // COMBAT EVENT DISPATCHER
  // =========================================================================
  processEvents(events, stormIntensity = 0, localPlayerId = 0) {
    this._stormIntensity = Math.max(0, Math.min(1, Number(stormIntensity) || 0));
    if (!Array.isArray(events) || events.length === 0) return;
    if (!this.ctx || this.ctx.state !== 'running' || this._muted) return;

    for (const ev of events) {
      if (!ev || !ev.type) continue;
      const actorId = ev.jetId ?? ev.ownerId ?? ev.playerId ?? ev.owner ?? 0;
      const isLocal = actorId === localPlayerId;
      switch (ev.type) {
        case 'laser_fire':
          this._playLaser(actorId, isLocal);
          break;
        case 'rail_fire':
          this._playRail(actorId);
          break;
        case 'emp_blast':
        case 'emp_cast':
          this._playEmp();
          break;
        case 'sonic_wave':
        case 'sonic_cast':
        case 'pylon_resonate':
          this._playSonic();
          break;
        case 'shield_up':
        case 'shield_activate':
          this._playShieldUp();
          break;
        case 'shield_block':
          this._playHit({ damage: 8, kind: 'shield' });
          break;
        case 'parry_reflect':
          this._playParryReflect();
          break;
        case 'dash':
          this._playDash(isLocal);
          break;
        case 'hit':
        case 'jet_hit':
        case 'emp_hit':
        case 'sonic_hit':
          this._playHit(ev);
          break;
        case 'pylon_chain':
        case 'emp_chain':
          this._playPylonChain();
          break;
        case 'powerup_spawn':
          this._playPowerupSpawn();
          break;
        case 'powerup_pickup':
          this._playPowerupPickup();
          break;
        case 'streak_milestone':
        case 'streak_tier':
          this._playStreakMilestone(ev.tier || ev.streak || 1);
          break;
        case 'barrier_break':
        case 'barrier_shatter':
          this._playBarrierBreak();
          break;
        case 'lightning_strike':
        case 'storm_lightning':
          this._playLightningStrike();
          break;
        case 'round_ko':
        case 'jet_ko':
          this._playRoundKo();
          break;
        case 'countdown_tick':
          this.playCountdown(ev.value);
          break;
        case 'fight_start':
          this.playCountdown('ENGAGE');
          break;
        case 'sudden_death':
          this._playLightningStrike();
          break;
        case 'match_end':
          this.playVictory();
          break;
        default:
          break;
      }
    }
  }

  // =========================================================================
  // INDIVIDUAL DSP + SPECTROGRAM SOUND SYNTHESIZERS
  // =========================================================================
  _playLaser(playerId = 0, isLocal = true) {
    if (!this._canPlay(`laser_${playerId}`, 0.04)) return;
    const now = this.ctx.currentTime;
    const pitchJitter = 0.96 + Math.random() * 0.08;
    const pOffset = playerId === 0 ? 1.06 : 0.92;

    // Layer 1: Spectrogram-decoded WAV clip
    this._playSample('laser', {
      gain: isLocal ? 0.28 : 0.18,
      rate: 1.15 * pitchJitter * pOffset,
      duration: 0.22,
    });

    // Layer 2: Crisp FM hyper-laser chirp
    const osc = this.ctx.createOscillator();
    osc.type = playerId === 0 ? 'sawtooth' : 'square';
    const startFreq = (playerId === 0 ? 1480 : 1220) * pitchJitter;
    osc.frequency.setValueAtTime(startFreq, now);
    osc.frequency.exponentialRampToValueAtTime(240 * pOffset, now + 0.11);

    const bp = this.ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(1600, now);
    bp.Q.value = 1.4;

    const g = this.ctx.createGain();
    g.gain.setValueAtTime(isLocal ? 0.2 : 0.12, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.12);

    osc.connect(bp);
    bp.connect(g);
    g.connect(this.sfxGain);
    osc.start(now);
    osc.stop(now + 0.13);
  }

  _playRail(playerId = 0) {
    if (!this._canPlay('rail', 0.1)) return;
    const now = this.ctx.currentTime;

    // Spectrogram laser pitched deep & wide
    this._playSample('laser', {
      gain: 0.42,
      rate: 0.68,
      duration: 0.5,
    });

    // Thunderous sub-bass rail punch
    const sub = this.ctx.createOscillator();
    sub.type = 'sine';
    sub.frequency.setValueAtTime(190, now);
    sub.frequency.exponentialRampToValueAtTime(34, now + 0.42);
    const subG = this.ctx.createGain();
    subG.gain.setValueAtTime(0.55, now);
    subG.gain.exponentialRampToValueAtTime(0.001, now + 0.45);
    sub.connect(subG);
    subG.connect(this.sfxGain);
    sub.start(now);
    sub.stop(now + 0.46);

    // High-energy metallic crack + harmonic sweep
    const beam = this.ctx.createOscillator();
    beam.type = 'sawtooth';
    beam.frequency.setValueAtTime(playerId === 0 ? 2200 : 1850, now);
    beam.frequency.exponentialRampToValueAtTime(140, now + 0.36);

    const beamG = this.ctx.createGain();
    beamG.gain.setValueAtTime(0.28, now);
    beamG.gain.exponentialRampToValueAtTime(0.001, now + 0.38);
    beam.connect(beamG);
    beamG.connect(this.sfxGain);
    beam.start(now);
    beam.stop(now + 0.4);

    // Snap noise burst
    this._playNoiseBurst(0.24, 0.34, 'highpass', 1800);
  }

  _playEmp() {
    if (!this._canPlay('emp', 0.08)) return;
    const now = this.ctx.currentTime;

    // Layer 1: Spectrogram-decoded EMP clip
    this._playSample('emp', { gain: 0.48, rate: 1.0, duration: 0.65 });

    // Layer 2: Heavy seismic sub-drop
    const sub = this.ctx.createOscillator();
    sub.type = 'sine';
    sub.frequency.setValueAtTime(160, now);
    sub.frequency.exponentialRampToValueAtTime(26, now + 0.58);
    const subG = this.ctx.createGain();
    subG.gain.setValueAtTime(0.6, now);
    subG.gain.exponentialRampToValueAtTime(0.001, now + 0.62);
    sub.connect(subG);
    subG.connect(this.sfxGain);
    sub.start(now);
    sub.stop(now + 0.64);

    // Layer 3: High-voltage electric arc stutter
    for (let i = 0; i < 4; i++) {
      const t = now + i * 0.045;
      const zOsc = this.ctx.createOscillator();
      zOsc.type = 'sawtooth';
      zOsc.frequency.setValueAtTime(700 + Math.random() * 1400, t);
      zOsc.frequency.exponentialRampToValueAtTime(180, t + 0.055);
      const zG = this.ctx.createGain();
      zG.gain.setValueAtTime(0.14, t);
      zG.gain.exponentialRampToValueAtTime(0.001, t + 0.06);
      zOsc.connect(zG);
      zG.connect(this.sfxGain);
      zOsc.start(t);
      zOsc.stop(t + 0.065);
    }

    this._playNoiseBurst(0.28, 0.26, 'bandpass', 2400);
  }

  _playSonic() {
    if (!this._canPlay('sonic', 0.08)) return;
    const now = this.ctx.currentTime;

    // Layer 1: Spectrogram-decoded Sonic Wave clip
    this._playSample('sonic', { gain: 0.44, rate: 1.02, duration: 0.52 });

    // Layer 2: Supersonic Doppler Boom (FM resonant sweep)
    const carrier = this.ctx.createOscillator();
    const mod = this.ctx.createOscillator();
    const modGain = this.ctx.createGain();

    carrier.type = 'sine';
    mod.type = 'triangle';

    carrier.frequency.setValueAtTime(420, now);
    carrier.frequency.exponentialRampToValueAtTime(75, now + 0.42);
    mod.frequency.setValueAtTime(52, now);
    modGain.gain.setValueAtTime(180, now);
    modGain.gain.exponentialRampToValueAtTime(10, now + 0.4);

    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.38, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.46);

    mod.connect(modGain);
    modGain.connect(carrier.frequency);
    carrier.connect(g);
    g.connect(this.sfxGain);

    carrier.start(now);
    mod.start(now);
    carrier.stop(now + 0.48);
    mod.stop(now + 0.48);

    // Swept bandpass air blast
    if (this.noiseBuffer) {
      const n = this.ctx.createBufferSource();
      n.buffer = this.noiseBuffer;
      const bp = this.ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.Q.value = 3.2;
      bp.frequency.setValueAtTime(2200, now);
      bp.frequency.exponentialRampToValueAtTime(280, now + 0.36);

      const ng = this.ctx.createGain();
      ng.gain.setValueAtTime(0.32, now);
      ng.gain.exponentialRampToValueAtTime(0.001, now + 0.38);

      n.connect(bp);
      bp.connect(ng);
      ng.connect(this.sfxGain);
      n.start(now, Math.random(), 0.4);
    }
  }

  _playShieldUp() {
    if (!this._canPlay('shield_up', 0.08)) return;
    const now = this.ctx.currentTime;

    // Layer 1: Spectrogram-decoded Shield clip
    this._playSample('shield', { gain: 0.42, rate: 1.0, duration: 0.55 });

    // Layer 2: Crystalline hex-dome activation chord
    const freqs = [440, 659.25, 880];
    freqs.forEach((f, idx) => {
      const osc = this.ctx.createOscillator();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(f * 0.85, now);
      osc.frequency.exponentialRampToValueAtTime(f, now + 0.14);

      const g = this.ctx.createGain();
      g.gain.setValueAtTime(0.0001, now);
      g.gain.linearRampToValueAtTime(0.11 / (idx + 1), now + 0.03);
      g.gain.exponentialRampToValueAtTime(0.001, now + 0.38);

      osc.connect(g);
      g.connect(this.sfxGain);
      osc.start(now);
      osc.stop(now + 0.4);
    });
  }

  _playParryReflect() {
    if (!this._canPlay('parry', 0.04)) return;
    const now = this.ctx.currentTime;

    this._playSample('shield', { gain: 0.36, rate: 1.45, duration: 0.35 });

    // Super-satisfying crystalline resonant chime!
    const notes = [880, 1318.5, 1760, 2637];
    notes.forEach((freq, i) => {
      const t = now + i * 0.018;
      const osc = this.ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, t);

      const g = this.ctx.createGain();
      g.gain.setValueAtTime(0.22 / (i * 0.45 + 1), t);
      g.gain.exponentialRampToValueAtTime(0.0008, t + 0.48);

      osc.connect(g);
      g.connect(this.sfxGain);
      osc.start(t);
      osc.stop(t + 0.5);
    });
  }

  _playDash(isLocal = true) {
    if (!this._canPlay('dash', 0.06)) return;
    const now = this.ctx.currentTime;

    // Afterburner turbine whoosh
    if (this.noiseBuffer) {
      const src = this.ctx.createBufferSource();
      src.buffer = this.noiseBuffer;

      const bp = this.ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.Q.value = 1.8;
      bp.frequency.setValueAtTime(420, now);
      bp.frequency.exponentialRampToValueAtTime(2600, now + 0.14);
      bp.frequency.exponentialRampToValueAtTime(520, now + 0.3);

      const g = this.ctx.createGain();
      g.gain.setValueAtTime(isLocal ? 0.34 : 0.2, now);
      g.gain.exponentialRampToValueAtTime(0.001, now + 0.32);

      src.connect(bp);
      bp.connect(g);
      g.connect(this.sfxGain);
      src.start(now, Math.random(), 0.34);
    }

    const jet = this.ctx.createOscillator();
    jet.type = 'sawtooth';
    jet.frequency.setValueAtTime(130, now);
    jet.frequency.exponentialRampToValueAtTime(340, now + 0.16);
    jet.frequency.exponentialRampToValueAtTime(95, now + 0.28);

    const jg = this.ctx.createGain();
    jg.gain.setValueAtTime(0.14, now);
    jg.gain.exponentialRampToValueAtTime(0.001, now + 0.28);
    jet.connect(jg);
    jg.connect(this.sfxGain);
    jet.start(now);
    jet.stop(now + 0.3);
  }

  _playHit(ev = {}) {
    if (!this._canPlay('hit', 0.03)) return;
    const now = this.ctx.currentTime;
    const heavy = (ev.damage || 0) >= 18 || ev.kind === 'rail';

    const osc = this.ctx.createOscillator();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(heavy ? 320 : 480, now);
    osc.frequency.exponentialRampToValueAtTime(heavy ? 52 : 90, now + (heavy ? 0.22 : 0.12));

    const g = this.ctx.createGain();
    g.gain.setValueAtTime(heavy ? 0.42 : 0.24, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + (heavy ? 0.24 : 0.13));

    osc.connect(g);
    g.connect(this.sfxGain);
    osc.start(now);
    osc.stop(now + 0.25);

    this._playNoiseBurst(heavy ? 0.14 : 0.07, heavy ? 0.24 : 0.14, 'bandpass', heavy ? 1200 : 2100);
  }

  _playPylonChain() {
    if (!this._canPlay('pylon_chain', 0.06)) return;
    const now = this.ctx.currentTime;
    const notes = [620, 930, 1240, 1680];
    notes.forEach((f, idx) => {
      const t = now + idx * 0.028;
      const osc = this.ctx.createOscillator();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(f, t);
      osc.frequency.exponentialRampToValueAtTime(f * 0.65, t + 0.07);
      const g = this.ctx.createGain();
      g.gain.setValueAtTime(0.13, t);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.08);
      osc.connect(g);
      g.connect(this.sfxGain);
      osc.start(t);
      osc.stop(t + 0.085);
    });
  }

  _playPowerupSpawn() {
    if (!this._canPlay('powerup_spawn', 0.2)) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(320, now);
    osc.frequency.exponentialRampToValueAtTime(960, now + 0.32);

    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.001, now);
    g.gain.linearRampToValueAtTime(0.18, now + 0.06);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.36);

    osc.connect(g);
    g.connect(this.sfxGain);
    osc.start(now);
    osc.stop(now + 0.38);
  }

  _playPowerupPickup() {
    if (!this._canPlay('powerup_pickup', 0.1)) return;
    const now = this.ctx.currentTime;
    const chord = [523.25, 659.25, 783.99, 1046.5];
    chord.forEach((f, idx) => {
      const t = now + idx * 0.045;
      const osc = this.ctx.createOscillator();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(f, t);

      const g = this.ctx.createGain();
      g.gain.setValueAtTime(0.18, t);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.32);

      osc.connect(g);
      g.connect(this.sfxGain);
      osc.start(t);
      osc.stop(t + 0.34);
    });
  }

  _playStreakMilestone(tier = 1) {
    if (!this._canPlay('streak', 0.2)) return;
    const now = this.ctx.currentTime;
    const mult = tier >= 3 ? 1.25 : tier === 2 ? 1.12 : 1.0;
    const fanfare = [440, 554.37, 659.25, 880, 1108.73];
    fanfare.forEach((f, idx) => {
      const t = now + idx * 0.055;
      const osc = this.ctx.createOscillator();
      osc.type = idx >= 3 ? 'sawtooth' : 'triangle';
      osc.frequency.setValueAtTime(f * mult, t);

      const lp = this.ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.value = 2800;

      const g = this.ctx.createGain();
      g.gain.setValueAtTime(0.16, t);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.42);

      osc.connect(lp);
      lp.connect(g);
      g.connect(this.sfxGain);
      osc.start(t);
      osc.stop(t + 0.45);
    });
  }

  _playBarrierBreak() {
    if (!this._canPlay('barrier_break', 0.1)) return;
    const now = this.ctx.currentTime;
    this._playNoiseBurst(0.26, 0.26, 'highpass', 2400);
    [1400, 1950, 2600].forEach((f, i) => {
      const t = now + i * 0.03;
      const osc = this.ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(f, t);
      osc.frequency.exponentialRampToValueAtTime(f * 0.55, t + 0.16);
      const g = this.ctx.createGain();
      g.gain.setValueAtTime(0.12, t);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.18);
      osc.connect(g);
      g.connect(this.sfxGain);
      osc.start(t);
      osc.stop(t + 0.19);
    });
  }

  _playLightningStrike() {
    if (!this._canPlay('lightning', 0.2)) return;
    const now = this.ctx.currentTime;
    this._playNoiseBurst(0.45, 0.36, 'bandpass', 950);

    const rumble = this.ctx.createOscillator();
    rumble.type = 'sawtooth';
    rumble.frequency.setValueAtTime(92, now);
    rumble.frequency.exponentialRampToValueAtTime(30, now + 0.55);

    const lp = this.ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 260;

    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.38, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.6);

    rumble.connect(lp);
    lp.connect(g);
    g.connect(this.sfxGain);
    rumble.start(now);
    rumble.stop(now + 0.62);
  }

  _playRoundKo() {
    if (!this._canPlay('round_ko', 0.3)) return;
    const now = this.ctx.currentTime;

    // Massive detonation sub-boom
    const boom = this.ctx.createOscillator();
    boom.type = 'sine';
    boom.frequency.setValueAtTime(140, now);
    boom.frequency.exponentialRampToValueAtTime(22, now + 0.95);
    const bg = this.ctx.createGain();
    bg.gain.setValueAtTime(0.72, now);
    bg.gain.exponentialRampToValueAtTime(0.001, now + 1.0);
    boom.connect(bg);
    bg.connect(this.sfxGain);
    boom.start(now);
    boom.stop(now + 1.02);

    // Filtered explosion roar
    this._playNoiseBurst(0.85, 0.45, 'lowpass', 980);

    // Secondary turbine power-down whine
    const whine = this.ctx.createOscillator();
    whine.type = 'sawtooth';
    whine.frequency.setValueAtTime(640, now + 0.08);
    whine.frequency.exponentialRampToValueAtTime(60, now + 0.8);
    const wg = this.ctx.createGain();
    wg.gain.setValueAtTime(0.14, now + 0.08);
    wg.gain.exponentialRampToValueAtTime(0.001, now + 0.82);
    whine.connect(wg);
    wg.connect(this.sfxGain);
    whine.start(now + 0.08);
    whine.stop(now + 0.84);
  }

  _playNoiseBurst(duration, amp, filterType = 'bandpass', freq = 1400) {
    if (!this.noiseBuffer || !this.ctx) return;
    const now = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;

    const filter = this.ctx.createBiquadFilter();
    filter.type = filterType;
    filter.frequency.value = freq;

    const g = this.ctx.createGain();
    g.gain.setValueAtTime(amp, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + duration);

    src.connect(filter);
    filter.connect(g);
    g.connect(this.sfxGain);
    src.start(now, Math.random() * 0.9, duration + 0.02);
  }

  // =========================================================================
  // UI & MATCH TRANSITION CUES
  // =========================================================================
  playUiClick() {
    if (!this._canPlay('ui_click', 0.03)) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(760, now);
    osc.frequency.exponentialRampToValueAtTime(1080, now + 0.055);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.11, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.065);
    osc.connect(g);
    g.connect(this.sfxGain);
    osc.start(now);
    osc.stop(now + 0.07);
  }

  playUnlock() {
    if (!this._canPlay('ui_unlock', 0.1)) return;
    const now = this.ctx.currentTime;
    [523.25, 659.25, 1046.5].forEach((f, i) => {
      const t = now + i * 0.065;
      const osc = this.ctx.createOscillator();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(f, t);
      const g = this.ctx.createGain();
      g.gain.setValueAtTime(0.16, t);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.28);
      osc.connect(g);
      g.connect(this.sfxGain);
      osc.start(t);
      osc.stop(t + 0.3);
    });
  }

  playError() {
    if (!this._canPlay('ui_error', 0.1)) return;
    const now = this.ctx.currentTime;
    [220, 175].forEach((f, i) => {
      const t = now + i * 0.09;
      const osc = this.ctx.createOscillator();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(f, t);
      const g = this.ctx.createGain();
      g.gain.setValueAtTime(0.15, t);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.12);
      osc.connect(g);
      g.connect(this.sfxGain);
      osc.start(t);
      osc.stop(t + 0.13);
    });
  }

  playCountdown(stepNum) {
    if (!this._canPlay(`cd_${stepNum}`, 0.15)) return;
    const now = this.ctx.currentTime;
    const isEngage = stepNum === 0 || stepNum === 'ENGAGE';
    const osc = this.ctx.createOscillator();
    osc.type = isEngage ? 'sawtooth' : 'triangle';
    osc.frequency.setValueAtTime(isEngage ? 880 : 440, now);
    if (isEngage) {
      osc.frequency.exponentialRampToValueAtTime(1320, now + 0.25);
    }
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(isEngage ? 0.22 : 0.16, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + (isEngage ? 0.42 : 0.22));
    osc.connect(g);
    g.connect(this.sfxGain);
    osc.start(now);
    osc.stop(now + 0.45);
  }

  playVictory() {
    if (!this._canPlay('victory', 0.4)) return;
    const now = this.ctx.currentTime;
    const notes = [440, 554.37, 659.25, 880, 1318.5];
    notes.forEach((f, i) => {
      const t = now + i * 0.085;
      const osc = this.ctx.createOscillator();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(f, t);
      const g = this.ctx.createGain();
      g.gain.setValueAtTime(0.18, t);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.6);
      osc.connect(g);
      g.connect(this.sfxGain);
      osc.start(t);
      osc.stop(t + 0.65);
    });
  }
}
