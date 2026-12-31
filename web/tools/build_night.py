"""Resize the Black Marble map for the web globe. usage: python3 build_night.py BLACK_MARBLE.png"""

import sys
from PIL import Image
from encode import OUT

im = Image.open(sys.argv[1]).convert("RGB")
for w in (8192, 4096, 2048):
    im.resize((w, w // 2), Image.LANCZOS).save(f"{OUT}/night-{w}.webp", quality=88, method=4)
