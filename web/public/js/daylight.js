import { get } from './util.js';

// The newest whole-Earth daylight picture, taken by NOAA-20 or NOAA-21 and served by NASA GIBS.
// A day can lack an orbit for hours (a black slit), so a tiny preview of each is checked first.
const earth = (n, day, w) =>
  get(
    `https://gibs.earthdata.nasa.gov/wms/epsg4326/best/wms.cgi?SERVICE=WMS&REQUEST=GetMap&VERSION=1.1.1&SRS=EPSG:4326&LAYERS=VIIRS_NOAA${n}_CorrectedReflectance_TrueColor&FORMAT=image/jpeg&WIDTH=${w}&HEIGHT=${w / 2}&BBOX=-180,-90,180,90&TIME=${day}`,
  )
    .then((r) => r.blob())
    .then((b) => createImageBitmap(b));
async function gap(n, day) {
  // share of empty pixels between 50 N and 50 S
  const b = await earth(n, day, 360),
    c = document.createElement('canvas');
  c.width = 360;
  c.height = 100;
  const g = c.getContext('2d');
  g.drawImage(b, 0, -40);
  b.close();
  const a = g.getImageData(0, 0, 360, 100).data;
  let k = 0;
  for (let i = 0; i < a.length; i += 4) if (a[i] + a[i + 1] + a[i + 2] < 9) k++;
  return k / 36000;
}

/* Resolves to { bitmap, day, who }, or null if nothing could be loaded */
export async function newestDaylight(width) {
  const seen = [];
  for (let back = 1; back < 4 && !seen.some((x) => x.gap < 0.005); back++) {
    const day = new Date(Date.now() - back * 864e5).toISOString().slice(0, 10);
    for (const n of [20, 21]) {
      try {
        seen.push({ n, day, gap: await gap(n, day) });
      } catch (e) {
        console.warn(e);
      }
      if (seen[seen.length - 1]?.gap < 0.005) break;
    }
  }
  for (const { n, day } of seen.sort((a, b) => a.gap - b.gap).slice(0, 3)) {
    try {
      return { bitmap: await earth(n, day, width), day, who: 'NOAA-' + n };
    } catch (e) {
      console.warn(e);
    }
  }
  return null;
}
