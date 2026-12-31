"""Shared encoder: value -> s = ((value-min)/(max-min))^(1/power), byte = 255*s/1.5, north row first, WebP.
Writes data/<layer>/ at full size and data/lo/<layer>/ at half size for light devices."""

import json
import os
import numpy as np
from PIL import Image

OUT = os.path.normpath(os.path.join(os.path.dirname(os.path.abspath(__file__)), "../public"))
LAYERS = json.load(open(os.path.join(OUT, "layers.json")))


def missing(st):
    """Layers not yet encoded for this time step."""
    return [
        L
        for L in LAYERS
        if not all(os.path.exists(f"{OUT}/data/{k}{L['id']}/{st}.webp") for k in ("", "lo/"))
    ]


def half(a):  # 1-2-1 filter, then every second point; keeps both poles
    a = (np.roll(a, 1, 1) + 2 * a + np.roll(a, -1, 1)) / 4
    p = np.pad(a, ((1, 1), (0, 0)), mode="edge")
    return ((p[:-2] + 2 * p[1:-1] + p[2:]) / 4)[::2, ::2]


def value(L, z):
    a = [z[v].astype("f4") for v in L["vars"]]
    return (np.hypot(*a) if L.get("op") == "speed" else sum(a)) * L.get("factor", 1)


def write(z, st, layers=LAYERS):
    """z maps GEOS-FP variable name -> 721x1152 array, south row first. Returns worst mean codec error."""
    e = 0
    for L in layers:
        full = value(L, z)[::-1]
        for k, a in (("", full), ("lo/", half(full))):
            s = np.maximum((a - L["min"]) / (L["max"] - L["min"]), 0) ** (1 / L["power"])
            q = (np.minimum(s / 1.5, 1) * 255 + 0.5).astype("u1")
            p = f"{OUT}/data/{k}{L['id']}/{st}.webp"
            os.makedirs(os.path.dirname(p), exist_ok=True)
            Image.fromarray(q).convert("RGB").save(
                p + ".tmp", format="WEBP", quality=92 if not k else 88, method=4
            )
            os.replace(p + ".tmp", p)
            e = max(e, np.abs(np.asarray(Image.open(p).convert("RGB"))[..., 1].astype(int) - q).mean())
    return e
