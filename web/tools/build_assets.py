"""Encode fetched fields and the night map for the web globe.
usage: python3 build_assets.py SPECIES_DIR BLACK_MARBLE.png"""
import glob, json, os, sys
from concurrent.futures import ProcessPoolExecutor
import numpy as np
from PIL import Image
from encode import OUT, write
def enc(f):
    st = os.path.basename(f)[:-4]; return st, write(np.load(f), st)
if __name__ == "__main__":
    fs = sorted(f for f in glob.glob(sys.argv[1] + "/*.npz") if ".tmp" not in f)
    with ProcessPoolExecutor() as ex: r = list(ex.map(enc, fs))
    json.dump([s for s, _ in r], open(OUT + "/data/times.json", "w"))
    im = Image.open(sys.argv[2]).convert("RGB")
    for w in (8192, 4096, 2048): im.resize((w, w // 2), Image.LANCZOS).save(f"{OUT}/night-{w}.webp", quality=88, method=4)
    print(len(r), "steps, worst mean codec error (of 255):", round(max(e for _, e in r), 2))
