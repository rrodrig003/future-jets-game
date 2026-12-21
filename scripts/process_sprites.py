#!/usr/bin/env python3
"""
Pure-numpy + macOS sips sprite chroma-key & centering pipeline
(Kevin Ngo Ch. 2 "Paint large, then snap" + Ch. 6 "One sheet, every frame").
Takes a generated 2-jet sheet on solid #00FF00 green, removes green background
with anti-halo edge despill, crops each jet symmetrically, and saves clean
transparent 256x256 RGBA PNGs: assets/jet-p1.png and assets/jet-p2.png.
"""
import os, sys, struct, zlib, subprocess, tempfile
import numpy as np

def load_image_rgb(path):
    """Uses macOS sips to convert any JPG/PNG to uncompressed 24-bit/32-bit BMP and reads via numpy."""
    with tempfile.NamedTemporaryFile(suffix=".bmp", delete=False) as tmp:
        tmp_path = tmp.name
    try:
        subprocess.run(["sips", "-s", "format", "bmp", path, "--out", tmp_path],
                       check=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        with open(tmp_path, "rb") as f:
            data = f.read()
        offset = struct.unpack_from("<I", data, 10)[0]
        w, h = struct.unpack_from("<ii", data, 18)
        bpp = struct.unpack_from("<H", data, 28)[0]
        abs_h = abs(h)
        channels = bpp // 8
        row_stride = ((w * channels + 3) // 4) * 4
        raw = np.frombuffer(data, dtype=np.uint8, offset=offset)
        rows = raw[:abs_h * row_stride].reshape((abs_h, row_stride))
        pixels = rows[:, :w * channels].reshape((abs_h, w, channels))
        if h > 0:
            pixels = pixels[::-1]  # bottom-up BMP
        # BMP is BGR or BGRA
        rgb = pixels[:, :, [2, 1, 0]].copy()
        return rgb
    finally:
        if os.path.exists(tmp_path):
            os.unlink(tmp_path)

def save_rgba_png(path, rgba):
    h, w, _ = rgba.shape
    raw = b"".join(b"\x00" + rgba[y].tobytes() for y in range(h))
    def chunk(tag, data):
        return struct.pack("!I", len(data)) + tag + data + struct.pack("!I", zlib.crc32(tag + data) & 0xFFFFFFFF)
    ihdr = struct.pack("!IIBBBBB", w, h, 8, 6, 0, 0, 0)
    png = b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", ihdr) + chunk(b"IDAT", zlib.compress(raw, 6)) + chunk(b"IEND", b"")
    with open(path, "wb") as f:
        f.write(png)

def resize_rgba_area(rgba, out_size):
    """Crisp bilinear/area downsample to out_size x out_size."""
    h, w, _ = rgba.shape
    ys = np.linspace(0, h - 1, out_size)
    xs = np.linspace(0, w - 1, out_size)
    y0 = np.floor(ys).astype(int)
    x0 = np.floor(xs).astype(int)
    y1 = np.minimum(y0 + 1, h - 1)
    x1 = np.minimum(x0 + 1, w - 1)
    wy = (ys - y0)[:, None, None]
    wx = (xs - x0)[None, :, None]
    # Premultiply alpha for clean edge interpolation
    f = rgba.astype(np.float32)
    a = f[:, :, 3:4] / 255.0
    pm = np.concatenate([f[:, :, :3] * a, f[:, :, 3:4]], axis=2)
    top = pm[y0[:, None], x0[None, :]] * (1 - wx) + pm[y0[:, None], x1[None, :]] * wx
    bot = pm[y1[:, None], x0[None, :]] * (1 - wx) + pm[y1[:, None], x1[None, :]] * wx
    res = top * (1 - wy) + bot * wy
    out_a = np.clip(res[:, :, 3:4], 0, 255)
    safe_a = np.maximum(out_a / 255.0, 1e-5)
    out_rgb = np.where(out_a > 2.0, np.clip(res[:, :, :3] / safe_a, 0, 255), 0)
    return np.concatenate([out_rgb, out_a], axis=2).astype(np.uint8)

def extract_jet(half_rgb, out_path, target_size=256):
    r = half_rgb[:, :, 0].astype(np.float32)
    g = half_rgb[:, :, 1].astype(np.float32)
    b = half_rgb[:, :, 2].astype(np.float32)
    # Detect green screen dominance
    max_rb = np.maximum(r, b)
    green_excess = g - max_rb
    # Smooth alpha matte: pure green bg has high green_excess (>40) and high g (>110)
    is_bg = (green_excess > 32) & (g > 95)
    alpha = np.where(is_bg, 0.0, 255.0)
    # Soft feather for fringe pixels
    fringe = (green_excess > 14) & (green_excess <= 32) & (g > 85)
    alpha = np.where(fringe, np.clip((32.0 - green_excess) / 18.0 * 255.0, 0, 255), alpha)

    # Despill green reflection on edges so cyan/white/obsidian stay razor clean
    g_clean = np.where(green_excess > 10, np.minimum(g, max_rb + 8.0), g)
    rgba = np.stack([r, g_clean, b, alpha], axis=2).astype(np.uint8)

    # Find largest bounding box of opaque pixels (ignoring tiny 1-2px border noise)
    mask = alpha > 128
    # Margin trim 2% from outer edges to avoid border artifacts
    mh, mw = mask.shape
    mask[:max(2, mh // 50), :] = False
    mask[-max(2, mh // 50):, :] = False
    mask[:, :max(2, mw // 50)] = False
    mask[:, -max(2, mw // 50):] = False

    ys, xs = np.where(mask)
    if len(ys) == 0:
        raise RuntimeError(f"No jet foreground detected for {out_path}")
    y0, y1 = int(ys.min()), int(ys.max()) + 1
    x0, x1 = int(xs.min()), int(xs.max()) + 1
    crop = rgba[y0:y1, x0:x1]

    # Place centered into a square canvas with 8% padding
    ch, cw, _ = crop.shape
    side = int(max(ch, cw) * 1.12)
    sq = np.zeros((side, side, 4), dtype=np.uint8)
    oy = (side - ch) // 2
    ox = (side - cw) // 2
    sq[oy:oy + ch, ox:ox + cw] = crop

    final = resize_rgba_area(sq, target_size)
    save_rgba_png(out_path, final)
    print(f"Extracted transparent sprite {out_path} ({cw}x{ch} -> {target_size}x{target_size})")

def main():
    if len(sys.argv) < 2:
        print("Usage: process_sprites.py <sheet_image_path>")
        sys.exit(1)
    src = sys.argv[1]
    rgb = load_image_rgb(src)
    h, w, _ = rgb.shape
    mid = w // 2
    out_dir = os.path.join(os.path.dirname(__file__), "..", "assets")
    os.makedirs(out_dir, exist_ok=True)
    extract_jet(rgb[:, :mid], os.path.join(out_dir, "jet-p1.png"))
    extract_jet(rgb[:, mid:], os.path.join(out_dir, "jet-p2.png"))

if __name__ == "__main__":
    main()
