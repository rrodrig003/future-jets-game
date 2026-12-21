# AETHER VANGUARD

Futuristic 2D 1v1 aerial dogfight browser game featuring real-time WebGL2 normal-mapped dynamic battle lighting, serverless WebRTC invite-code multiplayer, Best-of-3 rounds, hit-streak overdrive powerups, and spectrogram-painted sound effects.

![Aether Vanguard Concept Art](assets/style-key.jpg)

## Highlights
- **1v1 Online Multiplayer via Invite Code**: Create a room to generate a 6-character code & direct invite link (`?room=XXXXXX`), powered by PeerJS WebRTC DataChannels (plus **Solo vs AI Ace** and **Local 1v1** modes).
- **Private Access Gate**: SHA-256 verified clearance gate required before entering the flight deck.
- **4 Futuristic Combat Systems**:
  - **Twin Hyper-Lasers & Charged Rail-Beam**: Rapid wingtip plasma bolts; hold fire to unleash an arena-spanning piercing rail-laser.
  - **Electromagnetic Blast (EMP)**: Expanding shock ring that drains shields, scrambles enemy controls/HUD, and chains lightning across Arena Relay Pylons.
  - **Hex Aegis Forcefield & Perfect Parry**: Geodesic energy dome that absorbs fire—time activation right before impact to **Perfect Parry** enemy lasers back at 1.65x damage and gain +2 Hit Streak!
  - **Sonic Shockwave**: Supersonic golden cone that blasts opponents back, clears incoming fire, and causes Arena Relay Pylons to emit resonant shock rings.
- **Best of 3 Rounds + Hit Streaks & Powerups**: Build 3 / 5 / 8-hit streaks to unlock Overcharge Tiers (`Rapid Pulse`, `Prism Triple-Laser`, `Apex Overdrive`) and warp in orbital Powerup Pods (`Prism Overdrive`, `Aegis Reflector`, `Tempest Arc`, `Sonic Nova`, `Nanite Repair`).
- **Responsive Stratospheric World**: Built following Kevin Ngo's Nano Banana 3 game pipeline—a master Style Key, pixel-aligned painted arena over a spatial plan, tangent-space **normal map** dynamically lit in real time by every laser, EMP arc, thruster, and explosion in WebGL2, and **spectrogram-painted WAV sound effects** layered with reactive Web Audio synthesis.

## Controls
| Action | Online / Solo / P1 | Local 1v1 P2 |
|---|---|---|
| Thrust / Brake | `W` / `S` | `↑` / `↓` |
| Turn (or Mouse Aim) | `A` / `D` | `←` / `→` |
| Hyper-Laser / Hold Rail | `Space` or `LMB` | `Enter` or `.` |
| EMP Blast | `E` or `RMB` | `/` |
| Hex Forcefield (Parry) | `Q` or `Shift` | `Right Shift` |
| Sonic Shockwave | `F` | `'` |
| Afterburner Dash | `C` or `Ctrl` | `;` |
