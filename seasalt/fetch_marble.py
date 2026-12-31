"""Build a 10240x5120 NASA Black Marble (2016) map from NASA GIBS WMTS tiles.
usage: python3 -I fetch_marble.py OUT.png"""

import io
import sys
import time
from concurrent.futures import ThreadPoolExecutor
import requests
from PIL import Image

U = "https://gibs.earthdata.nasa.gov/wmts/epsg4326/best/VIIRS_Black_Marble/default/2016-01-01/500m/4/{}/{}.png"


def get(rc):
    for k in range(5):
        try:
            r = requests.get(U.format(*rc), timeout=30)
            r.raise_for_status()
            im = Image.open(io.BytesIO(r.content)).convert("RGB")
            assert im.size == (512, 512)
            return rc, im
        except requests.RequestException:
            if k == 4:
                raise
            time.sleep(2**k)


out = Image.new("RGB", (10240, 5120))
with ThreadPoolExecutor(8) as ex:
    for (r, c), im in ex.map(get, [(r, c) for r in range(10) for c in range(20)]):
        out.paste(im, (c * 512, r * 512))
out.save(sys.argv[1])
print("ok", out.size)
