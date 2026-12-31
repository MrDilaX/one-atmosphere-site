/* Pictures from NASA GIBS (web map service). */
import { RAD } from '../util.js';

const WMS =
  'https://gibs.earthdata.nasa.gov/wms/epsg4326/best/wms.cgi?SERVICE=WMS&REQUEST=GetMap&VERSION=1.1.1&SRS=EPSG:4326&TRANSPARENT=true';
export const box = (la, lo, half) => {
  la = Math.max(-90 + half, Math.min(90 - half, la));
  const w = Math.min(half / Math.max(Math.cos(la * RAD), 0.15), 90);
  lo = Math.max(-180 + w, Math.min(180 - w, lo));
  return [lo - w, la - half, lo + w, la + half].map((v) => v.toFixed(4)).join(',');
};
export const shot = (layer, bb, time, size, h = size) =>
  `${WMS}&LAYERS=${layer}&FORMAT=image/png&WIDTH=${size}&HEIGHT=${h}&BBOX=${bb}&TIME=${time}`;
/* Share of a small preview that holds real image data */
export async function covered(layer, bb, time) {
  const r = await fetch(shot(layer, bb, time, 48));
  if (!r.ok || !/png/.test(r.headers.get('content-type'))) return 0;
  const b = await createImageBitmap(await r.blob()),
    c = Object.assign(document.createElement('canvas'), { width: 48, height: 48 }),
    x = c.getContext('2d');
  x.drawImage(b, 0, 0);
  b.close();
  const a = x.getImageData(0, 0, 48, 48).data;
  let n = 0;
  for (let i = 0; i < a.length; i += 4) if (a[i + 3] > 128 && a[i] + a[i + 1] + a[i + 2] > 12) n++;
  return n / 2304;
}
/* [satellite, GIBS layer] */
export const VIIRS = [
  ['NOAA-21', 'VIIRS_NOAA21_CorrectedReflectance_TrueColor'],
  ['NOAA-20', 'VIIRS_NOAA20_CorrectedReflectance_TrueColor'],
];
export const HLS = [
  ['Sentinel-2', 'HLS_S30_Nadir_BRDF_Adjusted_Reflectance'],
  ['Landsat', 'HLS_L30_Nadir_BRDF_Adjusted_Reflectance'],
];
/* Half width of each camera strip, in degrees of arc */
export const SWATH = {
  'NOAA-20': 13.7,
  'NOAA-21': 13.7,
  'Landsat 8': 0.84,
  'Landsat 9': 0.84,
  'Sentinel-2A': 1.3,
  'Sentinel-2B': 1.3,
  'Sentinel-2C': 1.3,
};
export const layerOf = (n) => VIIRS.find((v) => v[0] === n) || HLS.find((v) => n.startsWith(v[0]));
/* Whether two photo records are the same picture */
export const same = (a, b) => a && b && (a.key || a.layer + a.time) === (b.key || b.layer + b.time);
/* Address of the picture shown in the card */
export const src = (r) => r.url || shot(r.layer, r.bb, r.time, 640);
