# Aerosol globe

Interactive WebGL globe of ten NASA GEOS-FP layers (six aerosols, water vapour, rain, jet stream, carbon monoxide), served by a Cloudflare Worker (static files plus one small picture cache).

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

## Satellites

`public/js/satellites/` works out each position in the browser (SGP4, satellite.js, MIT) from CelesTrak orbit data in `data/sats.json`.
`tools/fetch_sats.py` refreshes that file at most every 6 hours, during the live job. Heights above 1,900 km are drawn closer than they are.
Wide and weather photos come straight from NASA GIBS: NOAA-20/21 (daily), GOES and Himawari (weather).
Close-ups (`public/js/satellites/archive.js`) come straight from Microsoft's Planetary Computer: Sentinel-2 (10 m) and Landsat 8/9 (30 m). The satellite's own cloud map picks the newest photo with at least 70 % clear ground. If that archive does not answer, the 30 m NASA GIBS pictures are used.
Time-lapse: one clear Sentinel-2 photo a year since 2015, from one orbit and map tile, near the same time of year where possible.
Weather for Europe, Africa and the Indian Ocean is EUMETSAT's Meteosat, through `worker/index.js`. EUMETSAT asks sites not to send every visitor to its server, so a Durable Object fetches each 30 degree tile of a half-hourly frame at most once and allows about two requests a minute in total. When that allowance is used up, the older frame or a "try again later" message is shown. Never make the page ask EUMETSAT directly.
Credits required on the page: "Contains modified Copernicus Sentinel data", "Contains modified EUMETSAT Meteosat data", and USGS for Landsat.
The request recipes for these archives were learned from dev-Armaan/satellites (MIT); no code was copied.
NASA files daily NOAA pictures under the local solar day and the 30 m layers under the UTC day (the first point learned from dev-Armaan/satellites, then checked).
Photo times are estimated from the orbit; pass times are predictions. City names: GeoNames (CC BY 4.0).
The place card lists the last 7 days of daylight passes that have a photo. "Replay" shows the calculated flight and camera strip with that day's real image.
Share links look like `#satellites/lat,lon/NOAA-21/2026-12-30T08:02Z`. The air reading uses the nearest 3-hourly field; its rank is against the whole globe at that time.

## Star background

`stars.bin` holds 41,411 real stars to magnitude 8 (`stars-lo.bin`: 15,544 to magnitude 7, for light mode) and `milkyway.webp` the Milky Way.
`tools/build_stars.py` builds them from the d3-celestial catalogue files (BSD-3-Clause, (c) 2015 Olaf Frohn; stars from ESA's Hipparcos catalogue).
The patterns are real, but the view is wide-angle and drifts slowly with the globe, so it is not the exact sky behind Earth at the shown time.

## Data

`public/layers.json` defines every layer: source file, variables, scale, colours and text. To add one, add an entry there.

| Layer           | GEOS-FP file      | Variable                      | Averaging |
| --------------- | ----------------- | ----------------------------- | --------- |
| Aerosols        | `tavg3_2d_aer_Nx` | SS/DU/OC+BR/BC/SU/NI `EXTTAU` | 3 h       |
| Water vapour    | `tavg1_2d_slv_Nx` | TQV                           | 1 h       |
| Rain and snow   | `tavg1_2d_flx_Nx` | PRECTOT                       | 1 h       |
| Jet stream      | `tavg1_2d_slv_Nx` | speed from U250, V250         | 1 h       |
| Carbon monoxide | `tavg3_2d_chm_Nx` | COCL                          | 3 h       |

There is one step every 3 hours; the 1-hour means are centred on the same time as the 3-hour means, so rain between
steps is not shown. Playback interpolates linearly between adjacent steps.

`public/data/<layer>/<UTC stamp>.webp` holds `255*s/1.5` with `s = ((value-min)/(max-min))^(1/power)`. The encoding is
lossy, so readings are close approximations and are capped a little above the scale maximum.

To fetch any missing layers for a fixed period (Python: numpy, h5py, requests, pillow):

    python3 tools/fetch_species.py 2026-11-29T01:30 136

To rebuild the night map:

    python3 ../seasalt/fetch_marble.py marble.png && python3 tools/build_night.py marble.png

Sources: NASA GMAO GEOS-FP; NASA Black Marble 2016 via GIBS. Type: IBM Plex Sans (OFL).

The bundled sample covers the first few days only; the live job replaces it.

## Submarine cables

`public/cables.json` is built once with `tools/build_cables.py` from the cable file of [roughly-here](https://github.com/GBerghoff/roughly-here); the scheduled job does not touch it. Entries marked `estimated` are not real routes and must stay visibly different on the page.

## Link preview

`public/preview.jpg` is the picture shown when the site is shared. If you host your own copy, change the `og:` addresses in `public/index.html`.

## Timer

GitHub's own schedule often runs late or skips runs, so the Worker also starts the update job every two hours (`triggers` in `wrangler.jsonc`). GitHub's schedule stays as a backup. The job publishes only when NASA has new fields.

1. On GitHub, create a fine-grained token for this repository only, with the **Actions: Read and write** permission and nothing else.
2. In Cloudflare, open the Worker, then Settings, then Variables and Secrets, and add it as a **Secret** named `GITHUB_TOKEN`.

Without the secret the timer does nothing. If you host your own copy, change `GITHUB_REPO` in `wrangler.jsonc`. When the token expires the timer stops working, so replace it before then.
