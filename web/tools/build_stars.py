"""Build the star background from the d3-celestial catalogue files (BSD-3, Olaf Frohn; stars from Hipparcos).
usage: python3 build_stars.py DIR_WITH_stars.8.json,stars.14.json,mw.json      (npm pack d3-celestial, folder package/data)
stars*.bin: 6 bytes a star, brightest first: galactic longitude u16, latitude u16, magnitude u8, colour index u8.
milkyway.webp: brightness of the Milky Way, galactic longitude 0-360 across, latitude +45 to -45 down."""

import json
import sys
import numpy as np
from PIL import Image, ImageChops, ImageDraw, ImageFilter
from encode import OUT

D = sys.argv[1]
A = np.array(
    [
        [-0.0548755604, -0.8734370902, -0.4838350155],
        [0.4941094279, -0.4448296300, 0.7469822445],
        [-0.8676661490, -0.1980763734, 0.4559837762],
    ]
)  # J2000 equatorial to galactic


def gal(ra, de):
    ra, de = np.radians(ra), np.radians(de)
    v = A @ np.array([np.cos(de) * np.cos(ra), np.cos(de) * np.sin(ra), np.sin(de)])
    return np.degrees(np.arctan2(v[1], v[0])) % 360, np.degrees(np.arcsin(np.clip(v[2], -1, 1)))


f = json.load(open(f"{D}/stars.8.json"))["features"]
s = np.array(
    [(*x["geometry"]["coordinates"], x["properties"]["mag"], float(x["properties"]["bv"] or 0.6)) for x in f]
)
s = s[s[:, 2].argsort()]
l, b = gal(s[:, 0], s[:, 1])
r = np.zeros(len(s), dtype=[("l", "<u2"), ("b", "<u2"), ("m", "u1"), ("c", "u1")])
r["l"] = np.round(l / 360 * 65535)
r["b"] = np.round((b + 90) / 180 * 65535)
r["m"] = np.clip(np.round((s[:, 2] + 2) * 25), 0, 255)
r["c"] = np.clip(np.round((s[:, 3] + 0.4) / 2.4 * 255), 0, 255)
r.tofile(f"{OUT}/stars.bin")
r[s[:, 2] <= 7].tofile(f"{OUT}/stars-lo.bin")
print(len(r), (s[:, 2] <= 7).sum(), "stars; brightest:", s[0], l[0], b[0])
# Milky Way outlines, filled on a map centred on the galactic north pole so no outline is cut
K, W, H = 6000, 1024, 256
tot = np.zeros((K, K), "f4")
for x in json.load(open(f"{D}/mw.json"))["features"]:
    im = Image.new("1", (K, K))
    for poly in x["geometry"]["coordinates"]:
        for ring in poly:
            g = np.array(ring)
            L, B = gal(g[:, 0], g[:, 1])
            q = (90 - B) / 180 * K / 2
            t = np.radians(L)
            one = Image.new("1", (K, K))
            ImageDraw.Draw(one).polygon(list(zip(K / 2 + q * np.cos(t), K / 2 + q * np.sin(t))), fill=1)
            im = ImageChops.logical_xor(im, one)
    tot += np.asarray(im)
lo, la = np.meshgrid((np.arange(W) + 0.5) / W * 2 * np.pi, 45 - (np.arange(H) + 0.5) / H * 90)
q = (90 - la) / 180 * K / 2
m = tot[(K / 2 + q * np.sin(lo)).astype(int), (K / 2 + q * np.cos(lo)).astype(int)] / tot.max()
w = Image.fromarray(np.uint8(np.hstack([m, m, m]) * 255))
a = sum(np.asarray(w.filter(ImageFilter.GaussianBlur(k)), "f4") * c for k, c in ((2, 0.6), (10, 0.4)))[
    :, W : 2 * W
]
# Fine structure: how crowded the faint catalogue stars are at each point
F = np.array(
    [
        (*x["geometry"]["coordinates"], x["properties"]["mag"])
        for x in json.load(open(f"{D}/stars.14.json"))["features"]
    ]
)
F = F[F[:, 2] > 7.5]
L, B = gal(F[:, 0], F[:, 1])
k = abs(B) < 45
den = np.histogram2d((45 - B[k]) / 90 * H, L[k] / 360 * W, bins=(H, W), range=((0, H), (0, W)))[0] / np.cos(
    np.radians(la)
)


def blur(x, k):  # Gaussian, wrapping around in longitude
    fy, fx = np.fft.fftfreq(2 * H)[:, None], np.fft.fftfreq(W)[None]
    y = np.vstack([x, x[::-1]])
    return np.fft.ifft2(np.fft.fft2(y) * np.exp(-2 * (np.pi * k) ** 2 * (fx**2 + fy**2))).real[:H]


near, wide = blur(den, 2.2), blur(den, 30)
a = np.clip(a * np.clip(0.35 + 0.65 * near / np.maximum(wide, 1e-3), 0.3, 1.7), 0, 255)
Image.fromarray(np.uint8(a)).convert("RGB").save(f"{OUT}/milkyway.webp", quality=82, method=6)
