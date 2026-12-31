/* Positions of the Sun and the satellites, calculated in the browser. */
import { eciToGeodetic, gstime, propagate } from '../vendor/satellite.js';
import { RAD, vec } from '../util.js';

/* Sun direction in Earth-fixed axes (low-precision almanac formula, good to about 0.01 degrees) */
export function sunAt(t) {
  const n = t / 864e5 + 2440587.5 - 2451545,
    g = (357.528 + 0.9856003 * n) * RAD,
    l = (280.46 + 0.9856474 * n + 1.915 * Math.sin(g) + 0.02 * Math.sin(2 * g)) * RAD,
    e = 23.439 * RAD;
  return vec(
    Math.asin(Math.sin(e) * Math.sin(l)),
    Math.atan2(Math.cos(e) * Math.sin(l), Math.cos(l)) - gstime(new Date(t)),
  );
}
/* Geodetic position; null if the orbit model fails */
export function positionAt(s, t) {
  const d = new Date(t),
    p = propagate(s.rec, d);
  if (!p || !p.position || typeof p.position === 'boolean') return null;
  const g = eciToGeodetic(p.position, gstime(d)),
    v = p.velocity;
  return { la: g.latitude, lo: g.longitude, h: g.height, v: Math.hypot(v.x, v.y, v.z) };
}
