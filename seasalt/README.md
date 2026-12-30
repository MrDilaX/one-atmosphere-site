# Sea salt aerosol globe, 29 Nov - 15 Dec 2026

2160x3840, 60 fps, 24 s film of NASA GEOS-FP sea salt aerosol optical depth (SSEXTTAU).

    pip install numpy numba h5py requests pillow
    python3 -I fetch_data.py data            # 136 fields, range-reads only SSEXTTAU
    python3 -I fetch_marble.py marble.png    # Black Marble 2016 from NASA GIBS
    ./encode.sh data/ssexttau.npy marble.png FONTDIR out.mp4 work

FONTDIR holds IBM Plex Sans as `plex400.ttf` and `plex500.ttf`.

- Time: linear interpolation between adjacent 3-hourly fields. The date label shows the nearest real field.
- Space: Catmull-Rom on the native 0.3125 x 0.25 degree grid.
- Colour: sqrt(AOD / 0.25), clipped at 1. The colour bar uses the map's own colour and opacity over dark ocean.
- Camera: fixed at 14 S, 360 degrees of longitude in 1440 equal steps.
