# Aerosol globe

Interactive WebGL globe of six NASA GEOS-FP aerosol layers, served as static assets by a Cloudflare Worker.

    npm install
    npm run dev       # local preview
    npm run deploy    # asks you to sign in to Cloudflare the first time

Cloudflare Workers Builds also works: connect the repository, set the root directory to `web`,
leave the build command empty and use `npx wrangler deploy`.

## Data

`public/data/<layer>/<UTC stamp>.webp` holds AOD as `255*sqrt(AOD/(2.25*max))` (max from `public/layers.json`).
The encoding is lossy, so hover values are close approximations of the source fields and cap at 2.25x the scale maximum.
Smoke is organic plus brown carbon (OCEXTTAU + BREXTTAU). Playback interpolates linearly between adjacent 3-hourly fields.

To rebuild, or to use another period (Python: numpy, h5py, requests, pillow):

    python3 tools/fetch_species.py species 2026-11-29T01:30 136
    python3 ../seasalt/fetch_marble.py marble.png
    python3 tools/build_assets.py species marble.png

Sources: NASA GMAO GEOS-FP `tavg3_2d_aer_Nx`; NASA Black Marble 2016 via GIBS. Type: IBM Plex Sans (OFL).
