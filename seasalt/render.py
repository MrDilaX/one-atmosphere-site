"""Render the sea salt globe.

usage: render.py FIELDS.npy BLACK_MARBLE.jpg FONTDIR OUT  [--frames 0,700,1439]
OUT is an .mp4, or a directory of PNG stills with --frames.
"""

import argparse
import os
import subprocess
import sys
from datetime import datetime, timedelta
import numpy as np
from numba import njit, prange, set_num_threads
from PIL import Image, ImageDraw, ImageFont

Image.MAX_IMAGE_PIXELS = None

W, H, FPS, NF = 2160, 3840, 60, 1440
R, CX, CY = 1012.0, 1080.0, 1500.0  # globe radius and centre, px
DIST = 7.0  # camera distance, Earth radii
LAT0 = np.radians(-14.0)  # sub-camera latitude
LON_START = 20.0  # central longitude on frame 0
SS = 2
T0, NT = datetime(2026, 11, 29, 1, 30), 136
VMAX, TICKS = 0.25, [0, 0.01, 0.025, 0.05, 0.1, 0.15, 0.25]
OCEAN = np.array([4, 6, 17]) / 255.0  # Black Marble open ocean, as graded

# ---------- colour: square-root scale, OKLab-interpolated ramp ----------
STOPS = [
    (0, "#0a2470"),
    (0.22, "#0f4596"),
    (0.42, "#0f7f96"),
    (0.62, "#1fb5b4"),
    (0.80, "#5fdfe0"),
    (1, "#dcfff0"),
]
M1 = np.array(
    [
        [0.4122214708, 0.5363325363, 0.0514459929],
        [0.2119034982, 0.6806995451, 0.1073969566],
        [0.0883024619, 0.2817188376, 0.6299787005],
    ]
)
M2 = np.array(
    [
        [0.2104542553, 0.7936177850, -0.0040720468],
        [1.9779984951, -2.4285922050, 0.4505937099],
        [0.0259040371, 0.7827717662, -0.8086757660],
    ]
)


def lin(c):
    return np.where(c <= 0.04045, c / 12.92, ((c + 0.055) / 1.055) ** 2.4)


def enc(c):
    c = np.clip(c, 0, 1)
    return np.where(c <= 0.0031308, c * 12.92, 1.055 * c ** (1 / 2.4) - 0.055)


def make_lut(n=2048):
    s = np.linspace(0, 1, n)
    rgb = np.array([[int(h[i : i + 2], 16) / 255 for i in (1, 3, 5)] for _, h in STOPS])
    lab = np.cbrt(lin(rgb) @ M1.T) @ M2.T
    lab = np.stack([np.interp(s, [p for p, _ in STOPS], lab[:, k]) for k in range(3)], 1)
    col = enc((lab @ np.linalg.inv(M2).T) ** 3 @ np.linalg.inv(M1).T)
    x = np.clip((s - 0.06) / 0.94, 0, 1)  # opacity: 0 at zero, never fully opaque
    a = 0.93 * (1 - (1 - x) ** 1.75)
    return np.concatenate([col, a[:, None]], 1).astype("f4")


LUT = make_lut()

# ---------- fixed camera geometry (only longitude changes with time) ----------
BX, BY = 2160, 2400  # box around the globe, incl. halo
OX, OY = 0, int(CY - BY / 2)


def geometry():
    f = R * np.sqrt(DIST**2 - 1)
    x = ((np.arange(BX * SS) + 0.5) / SS + OX - CX).astype("f8")
    y = (CY - ((np.arange(BY * SS) + 0.5) / SS + OY)).astype("f8")
    lat = np.empty((BY * SS, BX * SS), "f4")
    dlon = lat.copy()
    mu = lat.copy()
    for j, yy in enumerate(y):
        n = np.sqrt(x * x + yy * yy + f * f)
        dx, dy, dz = x / n, yy / n, -f / n
        b = DIST * dz
        disc = b * b - (DIST**2 - 1)
        hit = disc > 0
        t = -b - np.sqrt(np.where(hit, disc, 0))
        X, Y, Z = t * dx, t * dy, DIST + t * dz
        lat[j] = np.degrees(np.arcsin(np.clip(Y * np.cos(LAT0) + Z * np.sin(LAT0), -1, 1)))
        dlon[j] = np.degrees(np.arctan2(X, Z * np.cos(LAT0) - Y * np.sin(LAT0)))
        rr = np.sqrt(x * x + yy * yy) / R - 1
        mu[j] = np.where(hit, -(X * dx + Y * dy + Z * dz), -np.maximum(rr, 1e-6))  # <0: height above limb
    return lat, dlon, mu


def mips(path):
    a = np.asarray(Image.open(path).convert("RGB")).astype("f4")
    out = []
    dark = np.clip(1 - (a[..., 0] - 40) / 60, 0, 1)  # cool the unlit surface a little; lights untouched
    a[..., 0] *= 1 - 0.24 * dark
    a[..., 2] *= 1 - 0.08 * dark
    im = Image.fromarray((a + 0.5).astype("u1"))
    del a, dark
    while True:
        out.append(np.asarray(im).copy())
        if len(out) == 5:
            return out
        im = im.resize((im.width // 2, im.height // 2), Image.BOX)


@njit(fastmath=True, inline="always")
def tex(t, lon, lat, k):
    h, w = t.shape[0], t.shape[1]
    x = (lon + 180.0) / 360.0 * w - 0.5
    y = (90.0 - lat) / 180.0 * h - 0.5
    y = min(max(y, 0.0), h - 1.001)
    x0 = int(np.floor(x))
    y0 = int(y)
    fx = x - x0
    fy = y - y0
    a = x0 % w
    b = (x0 + 1) % w
    return (
        (t[y0, a, k] * (1 - fx) + t[y0, b, k] * fx) * (1 - fy)
        + (t[y0 + 1, a, k] * (1 - fx) + t[y0 + 1, b, k] * fx) * fy
    ) / 255.0


@njit(fastmath=True, inline="always")
def cr(p0, p1, p2, p3, t):
    return p1 + 0.5 * t * (p2 - p0 + t * (2 * p0 - 5 * p1 + 4 * p2 - p3 + t * (3 * (p1 - p2) + p3 - p0)))


@njit(fastmath=True, inline="always")
def field(g, lon, lat):  # Catmull-Rom: passes through every grid value
    x = (lon + 180.0) / 0.3125
    y = (lat + 90.0) * 4.0
    x0 = int(np.floor(x))
    y0 = min(int(y), 719)
    fx = x - x0
    fy = y - y0
    a, b, c, d = (x0 - 1) % 1152, x0 % 1152, (x0 + 1) % 1152, (x0 + 2) % 1152
    r0 = max(y0 - 1, 0)
    r3 = min(y0 + 2, 720)
    v = cr(
        cr(g[r0, a], g[r0, b], g[r0, c], g[r0, d], fx),
        cr(g[y0, a], g[y0, b], g[y0, c], g[y0, d], fx),
        cr(g[y0 + 1, a], g[y0 + 1, b], g[y0 + 1, c], g[y0 + 1, d], fx),
        cr(g[r3, a], g[r3, b], g[r3, c], g[r3, d], fx),
        fy,
    )
    return max(v, 0.0)


@njit(parallel=True, fastmath=True)
def globe(out, lat, dlon, mu, clon, g, m0, m1, m2, m3, m4, lut, dens):
    for j in prange(out.shape[0]):
        for i in range(out.shape[1]):
            r = gr = bl = 0.0
            for sj in range(2 * j, 2 * j + 2):
                for si in range(2 * i, 2 * i + 2):
                    m = mu[sj, si]
                    if m < 0:  # thin blue air above the limb
                        h = -m
                        e = 0.52 * np.exp(-h / 0.005) + 0.10 * np.exp(-h / 0.024)
                        r += 0.16 * e
                        gr += 0.46 * e
                        bl += 1.0 * e
                        continue
                    la = lat[sj, si]
                    lo = clon + dlon[sj, si]
                    lo = (lo + 180.0) % 360.0 - 180.0
                    L = min(max(np.log2(dens / np.sqrt(max(m, 0.02))), 0.0), 3.999)
                    l0 = int(L)
                    fl = L - l0
                    s = min(np.sqrt(field(g, lo, la) / 0.25), 1.0) * (lut.shape[0] - 1)
                    k0 = min(int(s), lut.shape[0] - 2)
                    fs = s - k0
                    al = lut[k0, 3] * (1 - fs) + lut[k0 + 1, 3] * fs
                    shade = 0.55 + 0.45 * m**0.5
                    rim = (1 - m) ** 5
                    c3 = (0.0, 0.0, 0.0)
                    b0 = b1 = b2 = 0.0
                    for k in range(3):
                        if l0 == 0:
                            c = tex(m0, lo, la, k) * (1 - fl) + tex(m1, lo, la, k) * fl
                        elif l0 == 1:
                            c = tex(m1, lo, la, k) * (1 - fl) + tex(m2, lo, la, k) * fl
                        elif l0 == 2:
                            c = tex(m2, lo, la, k) * (1 - fl) + tex(m3, lo, la, k) * fl
                        else:
                            c = tex(m3, lo, la, k) * (1 - fl) + tex(m4, lo, la, k) * fl
                        c = c * 1.12 * shade
                        c = c * (1 - al) + (lut[k0, k] * (1 - fs) + lut[k0 + 1, k] * fs) * al
                        if k == 0:
                            b0 = c
                        elif k == 1:
                            b1 = c
                        else:
                            b2 = c
                    a = 0.34 * rim  # subtle blue edge inside the limb
                    r += b0 + (1 - b0) * a * 0.16
                    gr += b1 + (1 - b1) * a * 0.46
                    bl += b2 + (1 - b2) * a
            out[j, i, 0] = r * 0.25
            out[j, i, 1] = gr * 0.25
            out[j, i, 2] = bl * 0.25


@njit(parallel=True, fastmath=True)
def quant(img, noise, out):
    for j in prange(img.shape[0]):
        for i in range(img.shape[1]):
            n = noise[j & 255, i & 255]
            for k in range(3):
                v = img[j, i, k] * 255.0
                if v > 0.02:
                    v += n
                out[j, i, k] = int(min(max(v + 0.5, 0.0), 255.0))


# ---------- overlay ----------
ML, CW = 180, 1800
Y_DATE, Y_TL, Y_LAB, Y_BAR, H_BAR, Y_CRED = 2800, 2890, 3130, 3205, 28, 3480
INK, DIM = (232, 240, 246), (150, 167, 182)


class Overlay:
    def __init__(self, fd):
        F = lambda w, s: ImageFont.truetype(f"{fd}/plex{w}.ttf", s)
        self.fd = F(500, 58)
        f40 = F(400, 40)
        f44 = F(400, 44)
        f36 = F(400, 38)
        self.y0 = Y_DATE - 80
        im = Image.new("RGB", (W, H - self.y0))
        d = ImageDraw.Draw(im)
        o = self.y0
        d.rectangle([ML, Y_TL - o - 1, ML + CW, Y_TL - o + 1], fill=(74, 90, 106))
        end = T0 + timedelta(hours=3 * (NT - 1))
        span = (end - T0).total_seconds()
        self.px = lambda t: ML + CW * (t - T0).total_seconds() / span
        for k in range(17):  # a tick at 12:00 UTC centres each day's label
            t = datetime(2026, 11, 29) + timedelta(days=k)
            mid = self.px(t + timedelta(hours=12))
            if k:
                x = round(self.px(t))
                d.rectangle([x - 1, Y_TL - o - 9, x + 1, Y_TL - o + 9], fill=(74, 90, 106))
            if k % 4 == 0:
                x, an = (ML, "ls") if k == 0 else (ML + CW, "rs") if k == 16 else (mid, "ms")
                d.text((x, Y_TL - o + 58), f"{t.day} {t:%b}", font=f40, fill=DIM, anchor=an)
        d.text(
            (ML, Y_LAB - o + 34),
            "Sea salt aerosol optical depth (dimensionless)",
            font=f44,
            fill=INK,
            anchor="ls",
        )
        arr = np.asarray(im).astype("f4") / 255
        s = (np.arange(CW) + 0.5) / CW  # bar uses the map's own colour and opacity
        L = np.stack([np.interp(s, np.linspace(0, 1, len(LUT)), LUT[:, k]) for k in range(4)], 1)
        arr = arr.copy()
        yb = Y_BAR - o
        arr[yb : yb + H_BAR, ML : ML + CW] = OCEAN * (1 - L[:, 3:]) + L[:, :3] * L[:, 3:]
        im = Image.fromarray((arr * 255 + 0.5).astype("u1"))
        d = ImageDraw.Draw(im)
        for v in TICKS:
            x = ML + CW * (v / VMAX) ** 0.5
            xi = min(max(round(x), ML + 1), ML + CW - 2)
            d.rectangle([xi - 1, yb + H_BAR + 6, xi + 1, yb + H_BAR + 18], fill=DIM)
            d.text(
                (x, yb + H_BAR + 62),
                "0.25+" if v == VMAX else f"{v:g}",
                font=f40,
                fill=INK,
                anchor="rs" if v == VMAX else "ls" if v == 0 else "ms",
            )
        d.text(
            (W / 2, Y_CRED - o),
            "NASA GEOS-FP 3-hourly sea salt aerosol optical depth (SSEXTTAU)",
            font=f36,
            fill=DIM,
            anchor="ms",
        )
        self.base = np.asarray(im).astype("f4") / 255
        self.key = None

    def draw(self, img, u):
        o = self.y0
        img[o:] = np.maximum(img[o:], self.base)
        t = T0 + timedelta(hours=3 * int(u + 0.5))  # label = nearest real field
        if self.key != t:
            im = Image.new("L", (CW, 90))
            d = ImageDraw.Draw(im)
            a = f"{t.day:02d} {t:%b} {t.year}"
            d.text((0, 68), a, font=self.fd, fill=255, anchor="ls")
            d.text((370, 68), f"{t:%H:%M} UTC", font=self.fd, fill=190, anchor="ls")
            self.txt = (np.asarray(im) / 255.0).astype("f4")[..., None] * (np.array(INK, "f4") / 255)
            self.key = t
        ys = Y_DATE - 68
        img[ys : ys + 90, ML : ML + CW] = np.maximum(img[ys : ys + 90, ML : ML + CW], self.txt)
        x = ML + CW * u / (NT - 1)
        X = np.arange(W) + 0.5
        c = np.clip(np.minimum(X - ML, x - X) + 0.5, 0, 1)[None, :, None]
        col = np.array([95, 215, 220]) / 255
        s = slice(Y_TL - 1, Y_TL + 2)
        img[s] = img[s] * (1 - c) + col * c
        y = np.arange(Y_TL - 20, Y_TL + 21)
        r = np.hypot(X[None] - x, (y - Y_TL)[:, None])
        c = np.clip(12.5 - r, 0, 1)[..., None]
        s = slice(Y_TL - 20, Y_TL + 21)
        img[s] = img[s] * (1 - c) + np.array([0.93, 1, 0.98]) * c


def main():
    p = argparse.ArgumentParser()
    p.add_argument("fields")
    p.add_argument("marble")
    p.add_argument("fonts")
    p.add_argument("out")
    p.add_argument("--frames")
    p.add_argument("--range", default=f"0:{NF}")
    p.add_argument("--crf", default="17")
    a = p.parse_args()
    cube = np.load(a.fields, mmap_mode="r")
    assert cube.shape == (NT, 721, 1152)
    M = mips(a.marble)
    dens = M[0].shape[1] / (2 * np.pi * R) / SS
    lat, dlon, mu = geometry()
    ov = Overlay(a.fonts)
    rng = np.random.default_rng(1)
    n = rng.random((256, 256)) - 0.5
    n = n - (np.roll(n, 1, 0) + np.roll(n, -1, 0) + np.roll(n, 1, 1) + np.roll(n, -1, 1)) / 4
    noise = (n * 0.8).astype("f4")
    box = np.zeros((BY, BX, 3), "f4")
    img = np.zeros((H, W, 3), "f4")
    q = np.empty((H, W, 3), "u1")

    def frame(f):
        u = f * (NT - 1) / (NF - 1)
        i = min(int(u), NT - 2)
        w = np.float32(u - i)
        g = cube[i] * (1 - w) + cube[i + 1] * w  # linear, adjacent real fields only
        globe(box, lat, dlon, mu, LON_START - 360.0 * f / NF, g, *M, LUT, dens)
        img[:] = 0
        img[OY : OY + BY, OX : OX + BX] = box
        ov.draw(img, u)
        quant(img, noise, q)
        return q

    if a.frames:
        os.makedirs(a.out, exist_ok=True)
        for f in map(int, a.frames.split(",")):
            Image.fromarray(frame(f)).save(f"{a.out}/f{f:04d}.png")
        return
    cmd = [
        "ffmpeg",
        "-y",
        "-v",
        "error",
        "-f",
        "rawvideo",
        "-pix_fmt",
        "rgb24",
        "-s",
        f"{W}x{H}",
        "-r",
        str(FPS),
        "-i",
        "-",
        "-vf",
        "scale=out_color_matrix=bt709:out_range=tv:flags=accurate_rnd+full_chroma_int,format=yuv420p",
        "-an",
        "-c:v",
        "libx264",
        "-preset",
        "medium",
        "-threads",
        "2",
        "-crf",
        a.crf,
        "-maxrate",
        "55M",
        "-bufsize",
        "110M",
        "-profile:v",
        "high",
        "-level",
        "5.2",
        "-aq-mode",
        "3",
        "-colorspace",
        "bt709",
        "-color_primaries",
        "bt709",
        "-color_trc",
        "bt709",
        "-color_range",
        "tv",
        "-movflags",
        "+faststart",
        a.out,
    ]
    ff = subprocess.Popen(cmd, stdin=subprocess.PIPE)
    f0, f1 = map(int, a.range.split(":"))
    for f in range(f0, f1):
        ff.stdin.write(frame(f).tobytes())
        if f % 60 == 0:
            print(f, flush=True)
    ff.stdin.close()
    sys.exit(ff.wait())


main()
