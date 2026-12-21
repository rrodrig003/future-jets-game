# STRATOS DUEL — Architecture & Shared Contracts

Guided by Kevin Ngo's 9-step Nano Banana 3 asset & game-design pipeline:
1. **One Style Key**: `assets/style-key.png` drives every visual asset (jets, arena, effects, UI palette).
2. **Paint Large, Then Snap**: Crisp downsampled sprite sheets & transparent alpha cutouts (`scripts/process_assets.py`).
3. **Paint Over a Plan**: Color-coded layout map (`assets/arena-plan.png`) defines exact arena geometry (`ARENA_WIDTH = 1600`, `ARENA_HEIGHT = 1000`) so painted art and simulation hitboxes align 1:1.
4. **Seamless Continuity**: Cohesive orbital sky-citadel arena above twilight storm clouds.
5. **Frame-by-Frame Sprites**: Thruster states, banking angles, energy shards, and explosion sequences.
6. **One Sheet, Every Frame**: P1 *Valkyrie-X* (Azure/Ivory) and P2 *Obsidian-9* (Obsidian/Crimson) cutouts & sprite strips from the Style Key.
7. **Motion Pose Guides**: Centered pivot & exact bounding sizes (`64x64` render size, `22` collision radius).
8. **Normal Maps**: `assets/arena-normal.png` + jet normal lighting driven by real-time 2D WebGL2 / Canvas dynamic point lights (lasers, EMPs, sonic rings, thrusters, explosions).
9. **Paint the Sound**: `assets/sfx-spectrograms.png` painted spectrograms decoded to `.wav` files (`assets/sfx/*.wav`) via inverse-STFT (`scripts/spectrogram_to_wav.py`), layered with Web Audio API reactive battle DSP & adaptive synth score.

## Directory Layout
```
index.html                  # App shell: Access Gate, Lobby, HUD, Canvas, Round/Victory overlays
styles.css                  # Neo-arcade glass/HUD styling, responsive layout, EMP glitch FX
assets/
  style-key.png             # Master concept art guide
  arena-plan.png            # Flat color-coded spatial plan (generated from arenaPlan.js geometry)
  arena-diffuse.png         # Painted stratospheric sky-citadel arena
  arena-normal.png          # Matching normal map for dynamic battle lighting
  jet-p1.png                # Transparent sprite of P1 Valkyrie-X (facing UP, -PI/2)
  jet-p2.png                # Transparent sprite of P2 Obsidian-9 (facing UP, -PI/2)
  sfx-spectrograms.png      # Painted spectrograms (4 bands: laser, emp, sonic, shield)
  sfx/                      # Decoded WAV SFX from painted spectrograms
src/
  main.js                   # Bootstraps AccessGate -> Lobby -> MatchController -> GameLoop
  shared/
    constants.js            # Arena dimensions, jet physics, weapon specs, powerup/streak table, colors
    arenaPlan.js            # Exact pylon, relay, cover barrier & powerup pad coordinates (1:1 with plan)
    protocol.js             # Input packet, snapshot serialization, message types, room code helpers
  engine/
    simulation.js           # Deterministic 60Hz 1v1 combat engine, Best-of-3 rounds, streaks, powerups
    aiPilot.js              # Tactical AI opponent for Solo Skirmish / quick testing
  renderer/
    webglLighting.js        # WebGL2 normal-mapped arena + dynamic battle point-light pass (with Canvas2D fallback)
    gameRenderer.js         # Full visual compositor: parallax clouds, storm weather, jets, beams, EMP, forcefields, sonic waves, particles, hitstop, shake
  network/
    peerManager.js          # Serverless WebRTC P2P via PeerJS (short invite code, host-authoritative sync, client prediction)
    accessGate.js           # SHA-256 secret passcode gate + sessionStorage persistence
  audio/
    soundEngine.js          # Plays spectrogram-decoded WAVs + Web Audio procedural DSP + adaptive battle soundtrack
  ui/
    uiManager.js            # Lobby, invite code copy/join, HUD updates, streak callouts, round transitions, victory modal
```

## Key Gameplay Specs
- **Format**: Best of 3 rounds (first to 2 wins). Round timer: 90s (Sudden Death storm shrink if timer hits 0).
- **Controls** (Keyboard + Mouse Aim optional, or Pure Keyboard for Local 1v1):
  - **Online / Solo P1**: `W/S` Thrust/Brake, `A/D` Turn (or Mouse Aim toggle!), `Space` / `LMB` Hyper-Laser (hold for Charged Rail-Laser), `E` / `RMB` EMP Blast, `Q` / `Shift` Aegis Forcefield (tap to Parry/Reflect!), `F` Sonic Shockwave, `C` / `Ctrl` Afterburner Dash.
  - **Local 1v1 P2**: `Up/Down/Left/Right` fly, `Enter` / `.` Laser, `/` EMP, `RShift` Forcefield, `'` Sonic Wave, `;` Dash.
- **4 Core Futuristic Systems**:
  1. **Hyper-Lasers & Rail-Beam**: Twin rapid cyan/crimson plasma bolts; hold fire 0.55s to unleash a piercing rail-laser that lights up the whole arena.
  2. **Electromagnetic Blast (EMP)**: Expanding electric shock ring (`radius 220`) that deals shield/hull damage, scrambles opponent thrusters & HUD for 1.8s, and chains lightning through nearby Arena Relay Pylons!
  3. **Aegis Forcefield**: Translucent hexagonal energy dome (`1.1s` active). First `0.28s` is a **Perfect Parry** window that reflects enemy lasers back at 1.6x damage & speed and grants +2 Hit Streak!
  4. **Sonic Shockwave**: High-speed concentric golden sound-wave cone that pushes the opponent back hard, blasts away enemy projectiles, and causes Arena Pylons to emit resonant shock rings!
- **Hit Streaks & Powerups**:
  - Landing consecutive hits (within 4.5s window) increments `streak`.
  - **3-Hit Streak**: Unlocks *Overcharge Tier 1* (Rapid Fire + spawns an Arena Powerup Pod at a glowing Relay Pad!).
  - **5-Hit Streak**: Unlocks *Overcharge Tier 2* (*Prism Triple-Laser* + 25% speed surge + spawns a Major Powerup Pod!).
  - **8-Hit Streak**: Unlocks *APEX OVERDRIVE* (6s Super-State: supercharged Rail-Beams, auto-charging Shield, crackling aura, and storm lightning locks onto your wingtips!).
  - **Arena Powerup Pods** (also drop every 14s or on 3/5-hit streaks):
    - `OVERDRIVE` (Triple-beam + fire rate boost)
    - `AEGIS_CORE` (Full shield + reflective aura)
    - `TEMPEST_EMP` (Super-radius chain EMP)
    - `SONIC_NOVA` (360° sonic blast wave)
    - `NANITE_REPAIR` (+35 Hull integrity)
