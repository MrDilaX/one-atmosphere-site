"""Fetch every aerosol layer used by the web globe from NASA GMAO GEOS-FP.
usage: python3 fetch_species.py OUTDIR [START_ISO COUNT]   (default 2026-11-29T01:30 136)
Missing or invalid fields are a hard error; nothing is filled in."""
import os, sys
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta
import h5py, numpy as np
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "../../seasalt"))
from fetch_data import RangeFile, url
VARS = ["SSEXTTAU", "DUEXTTAU", "OCEXTTAU", "BREXTTAU", "BCEXTTAU", "SUEXTTAU", "NIEXTTAU"]

def read(t):
    r = {}
    with h5py.File(RangeFile(url(t)), "r") as h:
        u = h["time"].attrs["units"]; u = u.decode() if isinstance(u, bytes) else str(u)
        base = datetime.strptime(u.split("since ")[1][:19], "%Y-%m-%d %H:%M:%S")
        assert base == t, (base, t)
        for v in VARS:
            a = h[v][0].astype("f4")
            assert a.shape == (721, 1152) and np.isfinite(a).all() and a.min() > -1e-3 and a.max() < 100, (v, t)
            r[v] = a.astype("f2")
    return r

def one(t, out):
    p = os.path.join(out, f"{t:%Y%m%d_%H%M}.npz")
    if os.path.exists(p): return
    r = read(t)
    np.savez(p + ".tmp.npz", **r); os.replace(p + ".tmp.npz", p)
    print(t, flush=True)

if __name__ == "__main__":
    out = sys.argv[1]; os.makedirs(out, exist_ok=True)
    t0 = datetime.fromisoformat(sys.argv[2]) if len(sys.argv) > 2 else datetime(2026, 11, 29, 1, 30)
    n = int(sys.argv[3]) if len(sys.argv) > 3 else 136
    with ThreadPoolExecutor(6) as ex: list(ex.map(lambda i: one(t0 + timedelta(hours=3 * i), out), range(n)))
    print("OK", n)
