"""Fetch SSEXTTAU from the NASA GMAO GEOS-FP assimilation archive.

Reads only the needed variable out of each 3-hourly tavg3_2d_aer_Nx file using
HTTP range requests, and falls back to a full download when a server ignores
ranges. Any missing or invalid field is a hard error: nothing is ever filled in.

usage: python3 -I fetch_data.py OUTDIR
"""

import io
import json
import os
import sys
import tempfile
import time
from collections import OrderedDict
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta
import h5py
import numpy as np
import requests

ROOT = "https://portal.nccs.nasa.gov/datashare/gmao/geos-fp/das"
T0, N = datetime(2026, 11, 29, 1, 30), 136
VAR = "SSEXTTAU"


def url(t):
    return f"{ROOT}/Y{t:%Y}/M{t:%m}/D{t:%d}/GEOS.fp.asm.tavg3_2d_aer_Nx.{t:%Y%m%d_%H%M}.V01.nc4"


class NoRange(Exception):
    pass


class RangeFile(io.RawIOBase):
    BLK = 1 << 18

    def __init__(self, u):
        self.u, self.s, self.pos, self.c, self.bytes = u, requests.Session(), 0, OrderedDict(), 0
        r = self._get(0, 0)
        self.size = int(r.headers["Content-Range"].rsplit("/", 1)[1])

    def _get(self, a, b):
        for k in range(6):
            try:
                r = self.s.get(self.u, headers={"Range": f"bytes={a}-{b}"}, timeout=(15, 60), stream=True)
                if r.status_code == 404:
                    raise FileNotFoundError(self.u)
                r.raise_for_status()
                if r.status_code != 206:
                    r.close()
                    raise NoRange
                if len(r.content) != b - a + 1:
                    raise requests.ConnectionError("short read")
                return r
            except requests.RequestException:
                if k == 5:
                    raise
                time.sleep(2**k)

    def readable(self):
        return True

    def seekable(self):
        return True

    def tell(self):
        return self.pos

    def seek(self, o, w=0):
        self.pos = o + (0, self.pos, self.size)[w]
        return self.pos

    def readinto(self, buf):
        n = min(len(buf), self.size - self.pos)
        if n <= 0:
            return 0
        b0, b1 = self.pos // self.BLK, (self.pos + n - 1) // self.BLK
        i = b0
        while i <= b1:  # merge consecutive missing blocks
            if i in self.c:
                i += 1
                continue
            j = i
            while j < b1 and j + 1 not in self.c:
                j += 1
            d = self._get(i * self.BLK, min((j + 1) * self.BLK, self.size) - 1).content
            self.bytes += len(d)
            for k in range(i, j + 1):
                self.c[k] = d[(k - i) * self.BLK : (k - i + 1) * self.BLK]
            i = j + 1
        d = b"".join(self.c[k] for k in range(b0, b1 + 1))
        o = self.pos - b0 * self.BLK
        buf[:n] = d[o : o + n]
        self.pos += n
        while len(self.c) > 256:
            self.c.popitem(last=False)
        return n


def extract(fobj, t):
    with h5py.File(fobj, "r") as h:
        v = h[VAR]
        a = v[0].astype("f4")
        lat, lon = h["lat"][:], h["lon"][:]
        units = h["time"].attrs["units"]
        units = units.decode() if isinstance(units, bytes) else str(units)
        stamp = datetime.strptime(units.split("since ")[1][:19], "%Y-%m-%d %H:%M:%S")
        step = {"minutes": 60, "hours": 3600, "seconds": 1}[units.split()[0]]
        stamp += timedelta(seconds=float(h["time"][0]) * step)
        name = v.attrs.get("long_name", b"")
        name = name.decode() if isinstance(name, bytes) else str(name)
    assert a.shape == (721, 1152), a.shape
    assert lat[0] == -90 and lat[-1] == 90 and lon[0] == -180 and abs(lon[1] - lon[0] - 0.3125) < 1e-6
    assert stamp == t, (stamp, t)
    assert np.isfinite(a).all() and a.min() > -1e-3 and a.max() < 50, (a.min(), a.max())
    return a, name


def one(i, out):
    t = T0 + timedelta(hours=3 * i)
    u = url(t)
    p = os.path.join(out, f"{t:%Y%m%d_%H%M}.npy")
    if os.path.exists(p):
        a, nb, name = np.load(p), 0, None
    else:
        try:
            f = RangeFile(u)
            a, name = extract(f, t)
            nb = f.bytes
        except NoRange:
            with tempfile.NamedTemporaryFile(dir=out, suffix=".nc4") as tf:
                with requests.get(u, stream=True, timeout=120) as r:
                    r.raise_for_status()
                    for c in r.iter_content(1 << 20):
                        tf.write(c)
                tf.flush()
                nb = tf.tell()
                a, name = extract(tf.name, t)
        np.save(p, a)
    r = dict(
        time=f"{t:%Y-%m-%dT%H:%MZ}",
        url=u,
        long_name=name,
        min=float(a.min()),
        max=float(a.max()),
        mean=float(a.mean()),
        p99=float(np.percentile(a, 99)),
    )
    print(i, r["time"], f"max={r['max']:.3f} mean={r['mean']:.4f} {nb/1e6:.1f}MB", flush=True)
    return a, r


if __name__ == "__main__":
    out = sys.argv[1]
    os.makedirs(out, exist_ok=True)
    with ThreadPoolExecutor(4) as ex:
        res = list(ex.map(lambda i: one(i, out), range(N)))
    cube = np.stack([a for a, _ in res])
    assert cube.shape == (N, 721, 1152)
    d = [float(np.abs(cube[i + 1] - cube[i]).max()) for i in range(N - 1)]
    assert min(d) > 0, "duplicate adjacent fields"
    np.save(os.path.join(out, "ssexttau.npy"), cube)
    json.dump([r for _, r in res], open(os.path.join(out, "manifest.json"), "w"), indent=1)
    print("OK", cube.shape, "global max", cube.max(), "frac>0.25", (cube > 0.25).mean())
