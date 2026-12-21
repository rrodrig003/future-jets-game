#!/usr/bin/env python3
"""
Kevin Ngo Chapter 9 ("Paint the sound"):
Converts a 4-band painted spectrogram image (pure black background, 4 stacked strips:
laser, emp, sonic, shield) into genuine playable WAV sound effects using
log-frequency-to-linear-STFT mapping + Griffin-Lim phase reconstruction in pure numpy!
"""
import os, sys, struct, subprocess, tempfile, wave
import numpy as np

SR = 22050
DURATION = 0.62
N_FFT = 512
HOP = 128

def load_image_rgb(path):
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
            pixels = pixels[::-1]
        return pixels[:, :, [2, 1, 0]].copy()
    finally:
        if os.path.exists(tmp_path):
            os.unlink(tmp_path)

def strip_to_wav(strip_rgb, out_wav, f_min=80.0, f_max=10500.0, iterations=18):
    # Compute luminance intensity 0..1, suppress near-black floor noise
    lum = (0.35 * strip_rgb[:, :, 0] + 0.50 * strip_rgb[:, :, 1] + 0.15 * strip_rgb[:, :, 2]) / 255.0
    lum = np.clip((lum - 0.08) / 0.92, 0.0, 1.0)
    lum = lum ** 1.6  # crisp dynamic contrast

    sh, sw = lum.shape
    # Flip vertically so row 0 = f_min (bottom of strip), row -1 = f_max (top of strip)
    lum_up = lum[::-1, :]

    n_frames = int((SR * DURATION) / HOP)
    n_bins = N_FFT // 2 + 1
    freqs = np.linspace(0.0, SR / 2.0, n_bins)

    # Map linear FFT bins onto log-frequency rows of painted spectrogram
    mag = np.zeros((n_bins, n_frames), dtype=np.float64)
    log_min, log_max = np.log(f_min), np.log(f_max)
    t_idx = np.clip((np.linspace(0, sw - 1, n_frames)).astype(int), 0, sw - 1)

    for b in range(1, n_bins):
        f = freqs[b]
        if f < f_min or f > f_max:
            continue
        frac = (np.log(f) - log_min) / (log_max - log_min)
        row = int(np.clip(frac * (sh - 1), 0, sh - 1))
        mag[b, :] = lum_up[row, t_idx]

    # Griffin-Lim iterative phase reconstruction
    rng = np.random.default_rng(42)
    phase = np.exp(1j * rng.uniform(0, 2 * np.pi, size=mag.shape))
    window = np.hanning(N_FFT)
    out_len = (n_frames - 1) * HOP + N_FFT

    def istft(spec):
        sig = np.zeros(out_len, dtype=np.float64)
        win_sum = np.zeros(out_len, dtype=np.float64)
        frames = np.fft.irfft(spec, n=N_FFT, axis=0)
        for i in range(n_frames):
            start = i * HOP
            sig[start:start + N_FFT] += frames[:, i] * window
            win_sum[start:start + N_FFT] += window ** 2
        return sig / np.maximum(win_sum, 1e-6)

    def stft(sig):
        spec = np.zeros((n_bins, n_frames), dtype=np.complex128)
        for i in range(n_frames):
            start = i * HOP
            spec[:, i] = np.fft.rfft(sig[start:start + N_FFT] * window, n=N_FFT)
        return spec

    spec = mag * phase
    sig = istft(spec)
    for _ in range(iterations):
        re_spec = stft(sig)
        ang = np.angle(re_spec)
        spec = mag * np.exp(1j * ang)
        sig = istft(spec)

    # Fade in/out slightly to prevent clicks & normalize to -1.5 dB
    fade_in = min(int(SR * 0.004), len(sig))
    fade_out = min(int(SR * 0.03), len(sig))
    sig[:fade_in] *= np.linspace(0, 1, fade_in)
    sig[-fade_out:] *= np.linspace(1, 0, fade_out)

    peak = np.max(np.abs(sig))
    if peak > 1e-6:
        sig = sig / peak * 0.85

    pcm = np.clip(sig * 32767.0, -32768, 32767).astype(np.int16)
    with wave.open(out_wav, "wb") as wf:
        wf.setnchannels(1)
        wf.setsampwidth(2)
        wf.setframerate(SR)
        wf.writeframes(pcm.tobytes())
    print(f"Synthesized WAV from spectrogram: {out_wav} ({len(pcm)/SR:.2f}s)")

def main():
    if len(sys.argv) < 2:
        print("Usage: spectrogram_to_wav.py <spectrogram_image_path>")
        sys.exit(1)
    rgb = load_image_rgb(sys.argv[1])
    h, w, _ = rgb.shape
    band_h = h // 4
    out_dir = os.path.join(os.path.dirname(__file__), "..", "assets", "sfx")
    os.makedirs(out_dir, exist_ok=True)
    names = ["laser", "emp", "sonic", "shield"]
    for idx, name in enumerate(names):
        y0 = idx * band_h + int(band_h * 0.04)
        y1 = (idx + 1) * band_h - int(band_h * 0.04)
        strip_to_wav(rgb[y0:y1, :], os.path.join(out_dir, f"{name}.wav"))

if __name__ == "__main__":
    main()
