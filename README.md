# One atmosphere, live

An interactive globe of what is in the air right now, and of the satellites watching it.

**Live site:** https://world.dilax.online

![The globe with satellites over the daylight side of Earth](docs/screenshot.jpg)

- **Aerosols:** sea salt, dust, smoke, soot, sulfate and nitrate, from NASA's GEOS-FP model, every 3 hours
- **Weather and gases:** water vapour, rain and snow, the jet stream and carbon monoxide
- **Satellites:** 26 real satellites at their calculated positions. Tap the ground to see the newest photos, replay the pass that took one, or play one clear photo a year since 2015
- **Submarine cables:** 240 mapped by OpenStreetMap contributors, plus 50 estimated routes drawn as dots
- **Save and share:** pictures of the globe, photos and time-lapse videos, each with its date and credit, plus a full-screen viewer with zoom
- **Light mode** for old phones, chosen automatically

It is plain JavaScript and WebGL 2, with no framework and no build step. A Cloudflare Worker serves it, and a GitHub Action keeps the data fresh.

## Run it

Needs Node.js 22.15 or newer.

    cd web
    npm install
    npm run dev

The repository holds a few days of sample data from December 2026, so it works without any keys.
To host your own copy with live data, see [web/README.md](web/README.md).

## What is where

| Folder                   | Contents                                                                                                     |
| ------------------------ | ------------------------------------------------------------------------------------------------------------ |
| `web/public/js`          | The page: `main.js` (globe, time, input), `shaders.js`, `stars.js`, `satellites/` (positions, photos, cards) |
| `web/public/layers.json` | Every data layer: source, scale, colours and text                                                            |
| `web/worker`             | The Worker: static files plus a small shared cache of Meteosat pictures                                      |
| `web/tools`              | Python scripts that fetch and encode the data                                                                |
| `web/test`               | Tests (`npm test`)                                                                                           |
| `seasalt`                | The separate renderer for the 24-second sea salt film                                                        |

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md). The code is under the [MIT licence](LICENSE); data, fonts and libraries keep their own terms, listed in [THIRD_PARTY.md](THIRD_PARTY.md).

This is an independent project. It is not made or endorsed by NASA, NOAA, ESA, EUMETSAT, USGS or Microsoft.
