# Contributing

Bug reports and pull requests are welcome. For a larger change, please open an issue first.

    cd web
    npm install
    npm run dev       # local preview
    npm run check     # formatting
    npm run lint
    npm test

Run `npm run format` before you commit. GitHub runs the same checks on every pull request.

## Rules for the data

- Show real data only. Interpolate only between neighbouring time steps.
- Never make the page contact EUMETSAT directly. Its pictures go through `web/worker`, which limits the requests.
- Keep the credit lines on the page and on saved pictures; the data providers require them.
- Keep it usable on old phones: check your change with `?q=lo` at the end of the address.

To add a data layer, add an entry to `web/public/layers.json` and fetch its fields with `web/tools/fetch_species.py`.
