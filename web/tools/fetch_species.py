"""Read the variables behind each globe layer from NASA GMAO GEOS-FP, and optionally build a fixed period.
usage: python3 fetch_species.py START_ISO COUNT     e.g. 2026-11-29T01:30 136
Aerosols and carbon monoxide are 3-hour means; the other layers are 1-hour means centred on the same time.
Missing or invalid fields are a hard error; nothing is filled in."""

import json
import os
import sys
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta
import h5py
import numpy as np

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "../../seasalt"))
from fetch_data import ROOT, RangeFile
from encode import OUT, missing, write


def read(t, layers):
    files, r = {}, {}
    for L in layers:
        files.setdefault(L["file"], []).extend(L["vars"])
    for name, vs in files.items():
        with h5py.File(
            RangeFile(f"{ROOT}/Y{t:%Y}/M{t:%m}/D{t:%d}/GEOS.fp.asm.{name}.{t:%Y%m%d_%H%M}.V01.nc4"), "r"
        ) as h:
            u = h["time"].attrs["units"]
            u = u.decode() if isinstance(u, bytes) else str(u)
            assert u.startswith("minutes since") and h["time"][0] == 0, u
            assert datetime.strptime(u.split("since ")[1][:19], "%Y-%m-%d %H:%M:%S") == t, (u, t)
            for v in vs:
                a = h[v][0].astype("f4")
                assert a.shape == (721, 1152) and np.isfinite(a).all() and np.abs(a).max() < 1e4, (v, t)
                r[v] = a
    return r


def one(t):
    st = f"{t:%Y%m%d_%H%M}"
    todo = missing(st)
    if todo:
        write(read(t, todo), st, todo)
        print(st, flush=True)
    return st


if __name__ == "__main__":
    t0, n = datetime.fromisoformat(sys.argv[1]), int(sys.argv[2])
    with ThreadPoolExecutor(6) as ex:
        r = list(ex.map(one, [t0 + timedelta(hours=3 * i) for i in range(n)]))
    json.dump(r, open(OUT + "/data/times.json", "w"))
    print("OK", n)
