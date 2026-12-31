"""Save public orbital elements (CelesTrak GP data) for the satellites on the globe to data/sats.json.
Fetches at most once every 6 hours. On failure the previous file is kept: elements stay useful for days."""

import json
import os
import sys
import time
import requests
from encode import OUT

P = f"{OUT}/data/sats.json"
SATS = {  # NORAD id: (name, kind, what it does)
    43013: ("NOAA-20", "photo", "Photographs the whole Earth every day"),
    54234: ("NOAA-21", "photo", "Photographs the whole Earth every day"),
    39084: ("Landsat 8", "photo", "Maps land in 30 m detail"),
    49260: ("Landsat 9", "photo", "Maps land in 30 m detail"),
    40697: ("Sentinel-2A", "photo", "Maps land in 10 m detail"),
    42063: ("Sentinel-2B", "photo", "Maps land in 10 m detail"),
    60989: ("Sentinel-2C", "photo", "Maps land in 10 m detail"),
    41335: ("Sentinel-3A", "photo", "Watches ocean colour and heat"),
    43437: ("Sentinel-3B", "photo", "Watches ocean colour and heat"),
    60133: ("GOES-19", "weather", "Weather watch over the Americas"),
    51850: ("GOES-18", "weather", "Weather watch over the Pacific"),
    41836: ("Himawari-9", "weather", "Weather watch over Asia and Australia"),
    54743: ("Meteosat-12", "weather", "Weather watch over Europe and Africa"),
    28912: ("Meteosat-9", "weather", "Weather watch over the Indian Ocean"),
    38771: ("MetOp-B", "weather", "Measures temperature and moisture"),
    43689: ("MetOp-C", "weather", "Measures temperature and moisture"),
    39574: ("GPM", "weather", "Scans rain and snow with radar"),
    28376: ("Aura", "science", "Studies ozone and air chemistry"),
    40059: ("OCO-2", "science", "Measures carbon dioxide"),
    40376: ("SMAP", "science", "Measures soil moisture"),
    43613: ("ICESat-2", "science", "Measures ice height with lasers"),
    54754: ("SWOT", "science", "Maps the height of water"),
    42969: ("Sentinel-5P", "science", "Maps air pollution"),
    20580: ("Hubble", "science", "Space telescope, looking outward"),
    25544: ("Space Station", "crew", "Home to astronauts since 2000"),
    48274: ("Tiangong", "crew", "China's space station"),
}


def main():
    if os.path.exists(P) and time.time() - json.load(open(P))["fetched"] < 6 * 3600:
        return print("orbits are recent enough")
    got = {}
    for g in ("weather", "resource", "stations", "science"):
        r = requests.get(
            "https://celestrak.org/NORAD/elements/gp.php",
            params={"GROUP": g, "FORMAT": "json"},
            timeout=(15, 45),
        )
        r.raise_for_status()
        got.update({d["NORAD_CAT_ID"]: d for d in r.json()})
    out = [{"name": n, "kind": k, "does": t, "omm": got[i]} for i, (n, k, t) in SATS.items() if i in got]
    lost = [n for i, (n, *_) in SATS.items() if i not in got]
    if len(out) < 15:
        raise ValueError(f"only {len(out)} satellites found")
    with open(P + ".tmp", "w") as f:
        json.dump({"fetched": int(time.time()), "sats": out}, f, separators=(",", ":"))
    os.replace(P + ".tmp", P)
    print(len(out), "orbits saved", f"(not listed: {lost})" if lost else "")


if __name__ == "__main__":
    try:
        main()
    except Exception as e:
        print(f"::warning::Satellite orbits were not refreshed: {repr(e)[:200]}")
        if not os.path.exists(P):
            sys.exit(1)
