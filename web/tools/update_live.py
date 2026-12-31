"""Bring public/data up to NASA's newest GEOS-FP fields, keeping a 136-step (17-day) window.
Only missing fields are downloaded, newest first, for at most BUDGET_MIN minutes; whatever is
complete by then is published and the next run extends the window further back. If NASA skipped a field, the window starts after the gap,
so playback never blends across missing data. Prints changed=true|false for GitHub Actions."""

import json
import os
import re
import sys
import time
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone
import requests
from encode import LAYERS, OUT, missing, write
from fetch_species import read
from fetch_data import ROOT  # path set up by fetch_species

N, KEEP, MIN, FMT, H3 = (
    int(os.environ.get("WINDOW", 136)),
    16,
    int(os.environ.get("MIN_STEPS", 24)),
    "%Y%m%d_%H%M",
    timedelta(hours=3),
)


def listing(day):
    for k in range(4):
        try:
            r = requests.get(f"{ROOT}/Y{day:%Y}/M{day:%m}/D{day:%d}/", timeout=(15, 45))
            if r.status_code == 404:
                return set()
            r.raise_for_status()
            return set.intersection(
                *(
                    {datetime.strptime(s, FMT) for s in re.findall(f + r"\.(\d{8}_\d{4})\.V01\.nc4", r.text)}
                    for f in {L["file"] for L in LAYERS}
                )
            )  # steps where every source file is out
        except requests.RequestException:
            if k == 3:
                raise
            time.sleep(20 * (k + 1))


def have(t):
    return not missing(f"{t:{FMT}}")


STOP = time.monotonic() + 60 * float(os.environ.get("BUDGET_MIN", 15))


def fetch(t, extra=0):
    if time.monotonic() > STOP + extra:
        return 0
    s = time.monotonic()
    try:
        st = f"{t:{FMT}}"
        todo = missing(st)
        write(read(t, todo), st, todo)
    except (OSError, AssertionError) as e:
        print("skipped", t, repr(e)[:200], flush=True)
        return 0
    print("added", t, f"{time.monotonic() - s:.0f}s", flush=True)
    return 1


def site_age():
    """Hours since the newest field on the live site, or None if nothing was ever deployed."""
    mark = f"{OUT}/../.deployed"
    if not os.path.exists(mark):
        return None
    return (
        datetime.now(timezone.utc).replace(tzinfo=None) - datetime.strptime(open(mark).read().split()[1], FMT)
    ) / timedelta(hours=1)


def output(**kw):
    if os.environ.get("GITHUB_OUTPUT"):
        with open(os.environ["GITHUB_OUTPUT"], "a") as f:
            f.writelines(f"{k}={str(v).lower() if isinstance(v, bool) else v}\n" for k, v in kw.items())


def unreachable(e):
    """NASA is down or unroutable: normal now and then, so only fail once the live site is really out of date."""
    age = site_age()
    print(f"NASA could not be reached: {repr(e)[:300]}")
    if age is None or age > 48:
        sys.exit("The live site is more than two days behind" if age else "Nothing has been deployed yet")
    print(
        f"::warning::NASA could not be reached. The live site is unchanged; its newest field is {age:.0f} h old. The next run tries again."
    )


def main():
    today = datetime.now(timezone.utc).replace(tzinfo=None)
    days = [today - timedelta(days=d) for d in range(N // 8 + 3)]
    try:
        avail = listing(days[0])  # one probe first, so an outage is noticed quickly
        with ThreadPoolExecutor(4) as ex:
            avail = avail.union(*ex.map(listing, days[1:]))
    except requests.RequestException as e:
        return unreachable(e)
    if not avail:
        sys.exit("NASA lists no fields; keeping the current site")
    t = max(avail)
    win = []
    while t in avail and len(win) < N:
        win.append(t)
        t -= H3
    win.reverse()
    if len(win) < MIN:
        sys.exit(f"only {len(win)} unbroken steps available; keeping the current site")
    first = win[0]
    todo = [t for t in win if not have(t)]
    with ThreadPoolExecutor(4) as ex:
        got = sum(ex.map(fetch, reversed(todo)))
    # One failed field splits the timeline, so try gaps between finished fields once more (2 minutes past the budget at most)
    done = [t for t in win if have(t)]
    gaps = [t for t in win if done and done[0] < t and not have(t)][::-1]
    with ThreadPoolExecutor(4) as ex:
        got += sum(ex.map(lambda t: fetch(t, 120), gaps))
    runs = []  # unbroken stretches that are fully downloaded
    for t in filter(have, win):
        if runs and t - runs[-1][-1] == H3:
            runs[-1].append(t)
        else:
            runs.append([t])
    long = [r for r in runs if len(r) >= MIN]  # publish the newest one that is long enough
    if not long:
        output(progress=got > 0)
        age = site_age()
        if age is None or age > 48:
            sys.exit("no unbroken stretch is long enough yet, and the live site is out of date")
        return print(
            f"::warning::Still collecting: {len(todo) - got} steps to go. The live site is unchanged; the next run continues from here."
        )
    win = long[-1]
    f = f"{OUT}/data/times.json"
    new = [f"{t:{FMT}}" for t in win]
    mark = f"{OUT}/../.deployed"  # written by the workflow after a successful deploy
    old = open(mark).read().strip() if os.path.exists(mark) else ""
    now = f"{new[0]} {new[-1]}"
    json.dump(new, open(f, "w"))
    cut = f"{first - KEEP * H3:{FMT}}"  # keep two extra days so open tabs do not break
    for L in LAYERS:
        for k in ("", "lo/"):
            d = f"{OUT}/data/{k}{L['id']}"
            for n in os.listdir(d):
                if n.endswith(".webp") and n[:-5] < cut:
                    os.remove(f"{d}/{n}")
    print(f"{len(win)} steps, {new[0]} to {new[-1]}, {got} downloaded, {len(todo) - got} still to fetch")
    output(changed=now != old, window=now)


main()
