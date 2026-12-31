# Aerosol globe

Interactive WebGL globe of six NASA GEOS-FP aerosol layers, served as static assets by a Cloudflare Worker.

    npm install
    npm run dev       # local preview
    npm run deploy    # asks you to sign in to Cloudflare the first time

Cloudflare Workers Builds also works: connect the repository, set the root directory to `web`,
leave the build command empty and use `npx wrangler deploy`.

## Live updates

`.github/workflows/aerosol-live.yml` runs every 2 hours (NASA publishes every 3), fetches NASA's newest fields and redeploys.
It needs the repository secret `CLOUDFLARE_API_TOKEN` (Cloudflare's "Edit Cloudflare Workers" template), plus
`CLOUDFLARE_ACCOUNT_ID` if the token can see several accounts, and it only runs from the default branch.
NASA's server can be slow, so each run downloads newest first for up to 15 minutes, publishes the unbroken stretch it
has (at least 3 days), and later runs extend it back to 17 days.
Once it is on, let it do every deploy: the data in this repository is a fixed December 2026 seed, so
`npm run deploy` or Workers Builds would put that older period back until the next update.

## Light mode

Weak devices get quarter-size data (`public/data/lo`), a smaller night map, a simpler shader and 30 fps. The page
picks it from memory and texture limits, and switches at run time if frames are slow. Force with `?q=lo` or `?q=hi`.
Light-mode readings are slightly smoothed.

## Data

`public/data/<layer>/<UTC stamp>.webp` holds AOD as `255*sqrt(AOD/(2.25*max))` (max from `public/layers.json`).
The encoding is lossy, so hover values are close approximations of the source fields and cap at 2.25x the scale maximum.
Smoke is organic plus brown carbon (OCEXTTAU + BREXTTAU). Playback interpolates linearly between adjacent 3-hourly fields.

To rebuild, or to use another period (Python: numpy, h5py, requests, pillow):

    python3 tools/fetch_species.py species 2026-11-29T01:30 136
    python3 ../seasalt/fetch_marble.py marble.png
    python3 tools/build_assets.py species marble.png

Sources: NASA GMAO GEOS-FP `tavg3_2d_aer_Nx`; NASA Black Marble 2016 via GIBS. Type: IBM Plex Sans (OFL).
