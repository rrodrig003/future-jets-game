#!/usr/bin/env python3
"""
Generates assets/arena-plan.png — exact 1600x1000 color-coded spatial layout plan
matching src/shared/arenaPlan.js 1:1 (Kevin Ngo Ch. 3: "Paint over a plan").
Pure numpy + zlib (no PIL dependency required).
"""
import os, struct, zlib
import numpy as np

W, H = 1600, 1000
img = np.zeros((H, W, 3), dtype=np.uint8)

# Base stratospheric storm cloud void: deep indigo (#16122B)
img[:, :] = [22, 18, 43]

yy, xx = np.ogrid[:H, :W]
cx, cy = 800, 500
dist_c = np.sqrt((xx - cx) ** 2 + (yy - cy) ** 2)

# Outer orbital sky-citadel steel ring (r 380..450): steel slate (#2F3E5C)
ring_outer = (dist_c >= 380) & (dist_c <= 450)
img[ring_outer] = [47, 62, 92]
# Cyan conduit trim on outer ring
img[(dist_c >= 412) & (dist_c <= 422)] = [0, 200, 235]

# Mid orbital ring (r 210..250): dark titanium (#3A4563)
ring_mid = (dist_c >= 210) & (dist_c <= 250)
img[ring_mid] = [58, 69, 99]
img[(dist_c >= 227) & (dist_c <= 233)] = [123, 44, 191]

# Radial sky-bridges connecting center to pylons and spawn wings
def draw_line(x1, y1, x2, y2, half_w, color):
    dx, dy = x2 - x1, y2 - y1
    length = np.hypot(dx, dy)
    ux, uy = dx / length, dy / length
    px = xx - x1
    py = yy - y1
    proj = px * ux + py * uy
    perp = np.abs(px * (-uy) + py * ux)
    mask = (proj >= 0) & (proj <= length) & (perp <= half_w)
    img[mask] = color

# Horizontal runway struts to spawn zones
draw_line(180, 500, 1420, 500, 22, [45, 56, 82])
draw_line(800, 140, 800, 860, 20, [45, 56, 82])
# Diagonal conduits to 4 corner relay pylons
for px, py in [(470, 270), (1130, 270), (470, 730), (1130, 730)]:
    draw_line(800, 500, px, py, 16, [52, 62, 92])
    draw_line(800, 500, px, py, 4, [123, 44, 191])

# Center Core Reactor Hub (800, 500, r=88 deck, r=44 core pylon)
img[dist_c <= 92] = [55, 68, 98]
img[dist_c <= 44] = [0, 240, 255]  # Bright cyan core marker

# 4 Corner Relay Pylons (matching PYLON_DEFS exactly)
for px, py in [(470, 270), (1130, 270), (470, 730), (1130, 730)]:
    d = np.sqrt((xx - px) ** 2 + (yy - py) ** 2)
    img[d <= 68] = [50, 62, 92]
    img[(d > 56) & (d <= 62)] = [123, 44, 191]
    img[d <= 34] = [255, 153, 0]  # Amber relay pylon core

# 4 Powerup Drop Pads (matching POWERUP_PADS exactly)
for px, py in [(800, 315), (800, 685), (615, 500), (985, 500)]:
    d = np.sqrt((xx - px) ** 2 + (yy - py) ** 2)
    img[d <= 36] = [38, 72, 96]
    img[(d >= 24) & (d <= 30)] = [61, 255, 154]  # Green orbital drop pad

# 4 Energy Cover Barriers (matching BARRIER_DEFS exactly)
for bx, by, bw, bh in [(800, 195, 170, 24), (800, 805, 170, 24), (340, 500, 24, 150), (1260, 500, 24, 150)]:
    mask = (np.abs(xx - bx) <= bw / 2) & (np.abs(yy - by) <= bh / 2)
    img[mask] = [0, 180, 255]

# Spawn landing pads (P1 left cyan, P2 right crimson)
for sx, sy, col in [(250, 500, [0, 240, 255]), (1350, 500, [255, 51, 0])]:
    d = np.sqrt((xx - sx) ** 2 + (yy - sy) ** 2)
    img[d <= 56] = [42, 52, 78]
    img[(d >= 46) & (d <= 52)] = col

def save_png(path, rgb):
    h, w, _ = rgb.shape
    raw = b"".join(b"\x00" + rgb[y].tobytes() for y in range(h))
    def chunk(tag, data):
        return struct.pack("!I", len(data)) + tag + data + struct.pack("!I", zlib.crc32(tag + data) & 0xFFFFFFFF)
    ihdr = struct.pack("!IIBBBBB", w, h, 8, 2, 0, 0, 0)
    png = b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", ihdr) + chunk(b"IDAT", zlib.compress(raw, 6)) + chunk(b"IEND", b"")
    with open(path, "wb") as f:
        f.write(png)

out_path = os.path.join(os.path.dirname(__file__), "..", "assets", "arena-plan.png")
save_png(out_path, img)
print("Generated:", os.path.abspath(out_path))
