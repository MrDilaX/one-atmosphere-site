"""Encode fetched fields and the night map for the web globe.
usage: python3 build_assets.py SPECIES_DIR BLACK_MARBLE.png
Encoding: byte = 255*sqrt(AOD/(2.25*scale_max)), north row first, WebP q92."""
import glob, json, os, sys
from concurrent.futures import ProcessPoolExecutor
import numpy as np
from PIL import Image
OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "../public")
LAYERS = json.load(open(os.path.join(OUT, "layers.json")))
def enc(f):
    st = os.path.basename(f)[:-4]; z = np.load(f); e = 0
    for L in LAYERS:
        a = sum(z[v].astype("f4") for v in L["vars"])[::-1]
        q = (np.sqrt(np.clip(a / (2.25 * L["max"]), 0, 1)) * 255 + .5).astype("u1")
        p = f"{OUT}/data/{L['id']}/{st}.webp"
        Image.fromarray(q).convert("RGB").save(p, quality=92, method=4)
        e = max(e, np.abs(np.asarray(Image.open(p).convert("RGB"))[..., 1].astype(int) - q).mean())
    return st, e
if __name__ == "__main__":
    fs = sorted(f for f in glob.glob(sys.argv[1] + "/*.npz") if ".tmp" not in f)
    for L in LAYERS: os.makedirs(f"{OUT}/data/{L['id']}", exist_ok=True)
    with ProcessPoolExecutor() as ex: r = list(ex.map(enc, fs))
    json.dump([s for s, _ in r], open(OUT + "/data/times.json", "w"))
    im = Image.open(sys.argv[2]).convert("RGB")
    for w in (8192, 4096): im.resize((w, w // 2), Image.LANCZOS).save(f"{OUT}/night-{w}.webp", quality=88, method=4)
    print(len(r), "steps, worst mean codec error (of 255):", round(max(e for _, e in r), 2))
