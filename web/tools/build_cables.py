"""Builds public/cables.json from the cable file of https://github.com/GBerghoff/roughly-here (MIT).

That file holds OpenStreetMap cables (ODbL 1.0) plus routes estimated between known landing towns,
flagged "approximate". The flag is kept so the page can draw estimates differently.

    python tools/build_cables.py path/to/roughly-here/public/data/cables.json
"""
import json
import re
import sys
import unicodedata
from pathlib import Path

OUT = Path(__file__).resolve().parent.parent / "public" / "cables.json"


def plain(name):
    ascii_name = unicodedata.normalize("NFKD", name).encode("ascii", "ignore").decode()
    return re.sub(r"[^a-z0-9]", "", ascii_name.lower())


def main(path):
    source = json.loads(Path(path).read_text(encoding="utf-8"))
    mapped = {plain(c["name"]) for c in source["cables"] if c["name"] and not c.get("approximate")}
    cables, dropped = [], []
    for c in source["cables"]:
        guess = bool(c.get("approximate"))
        if guess and plain(c["name"]) in mapped:  # the mapped route wins over the estimate
            dropped.append(c["name"])
            continue
        for line in c["lines"]:
            if len(line) < 4 or len(line) % 2 or any(abs(v) > 180 for v in line) or any(abs(v) > 90 for v in line[1::2]):
                raise SystemExit(f"bad line in {c['id']}")
        out = {"id": c["id"], "name": c["name"].strip(), "km": round(c["km"]), "lines": c["lines"]}
        if c.get("operator"):
            out["operator"] = c["operator"].strip()
        if guess:
            out["estimated"] = True
        cables.append(out)
    data = {
        "licence": "Open Database License 1.0, (c) OpenStreetMap contributors. See /cables-license.txt",
        "date": source["fetchedAt"][:10],
        "cables": cables,
    }
    OUT.write_text(json.dumps(data, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    guesses = sum("estimated" in c for c in cables)
    print(f"{len(cables) - guesses} mapped, {guesses} estimated, dropped {dropped}, {OUT.stat().st_size // 1024} KB")


if __name__ == "__main__":
    main(sys.argv[1])
