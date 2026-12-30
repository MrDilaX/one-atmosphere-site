"""Bring public/data up to NASA's newest GEOS-FP fields, keeping a 136-step (17-day) window.
Only missing fields are downloaded. If NASA skipped a field, the window starts after the gap,
so playback never blends across missing data. Prints changed=true|false for GitHub Actions."""
import json, os, re, sys, time
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone
import requests
from encode import LAYERS, OUT, paths, write
from fetch_species import read
from fetch_data import ROOT                    # path set up by fetch_species
N, KEEP, MIN, FMT, H3 = int(os.environ.get("WINDOW", 136)), 16, 24, "%Y%m%d_%H%M", timedelta(hours=3)

def listing(day):
    for k in range(5):
        try:
            r = requests.get(f"{ROOT}/Y{day:%Y}/M{day:%m}/D{day:%d}/", timeout=60)
            if r.status_code == 404: return set()
            r.raise_for_status()
            return {datetime.strptime(s, FMT) for s in re.findall(r"tavg3_2d_aer_Nx\.(\d{8}_\d{4})\.V01\.nc4", r.text)}
        except requests.RequestException:
            if k == 4: raise
            time.sleep(2 ** k)

def have(t): return all(os.path.exists(p) for p in paths(f"{t:{FMT}}"))
def fetch(t):
    write(read(t), f"{t:{FMT}}"); print("added", t, flush=True)

def main():
    today = datetime.now(timezone.utc).replace(tzinfo=None)
    days = [today - timedelta(days=d) for d in range(N // 8 + 3)]
    with ThreadPoolExecutor(4) as ex: avail = set().union(*ex.map(listing, days))
    if not avail: sys.exit("NASA lists no fields; keeping the current site")
    t = max(avail); win = []
    while t in avail and len(win) < N: win.append(t); t -= H3
    win.reverse()
    if len(win) < MIN: sys.exit(f"only {len(win)} unbroken steps available; keeping the current site")
    todo = [t for t in win if not have(t)]
    with ThreadPoolExecutor(4) as ex: list(ex.map(fetch, todo))
    f = f"{OUT}/data/times.json"; new = [f"{t:{FMT}}" for t in win]
    old = json.load(open(f)) if os.path.exists(f) else []
    json.dump(new, open(f, "w"))
    cut = f"{win[0] - KEEP * H3:{FMT}}"            # keep two extra days so open tabs do not break
    for L in LAYERS:
        for k in ("", "lo/"):
            d = f"{OUT}/data/{k}{L['id']}"
            for n in os.listdir(d):
                if n.endswith(".webp") and (n[:-5] < cut or n[:-5] > new[-1]): os.remove(f"{d}/{n}")
    print(f"{len(win)} steps, {new[0]} to {new[-1]}, {len(todo)} downloaded")
    if os.environ.get("GITHUB_OUTPUT"):
        open(os.environ["GITHUB_OUTPUT"], "a").write(f"changed={'true' if new != old else 'false'}\nlatest={new[-1]}\n")
main()
