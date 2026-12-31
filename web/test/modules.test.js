import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { buildRamps, overDark } from '../public/js/color.js';
import { kmBox, picture } from '../public/js/satellites/archive.js';
import { SWATH, box, layerOf, same } from '../public/js/satellites/gibs.js';
import { positionAt, sunAt } from '../public/js/satellites/orbit.js';
import { json2satrec } from '../public/js/vendor/satellite.js';
import { coords, isoSecond } from '../public/js/util.js';

const read = (path) => JSON.parse(readFileSync(new URL(path, import.meta.url)));
const layers = read('../public/layers.json');
const DEG = 180 / Math.PI;

test('every layer has the fields the page needs', () => {
  assert.equal(new Set(layers.map((l) => l.id)).size, layers.length);
  for (const l of layers) {
    assert.ok(l.max > l.min && l.power > 0, l.id);
    assert.ok(['aerosol', 'weather'].includes(l.group), l.id);
    assert.equal(l.stops[0][0], 0, l.id);
    assert.equal(l.stops.at(-1)[0], 1, l.id);
  }
});

test('colour ramps end on their last stop and are clear at zero', () => {
  const lut = buildRamps(layers);
  layers.forEach((l, j) => {
    const last = [1, 3, 5].map((i) => parseInt(l.stops.at(-1)[1].slice(i, i + 2), 16));
    const at = (j * 256 + 255) * 4;
    last.forEach((v, k) => assert.ok(Math.abs(lut[at + k] - v) <= 1, l.id));
    assert.equal(lut[j * 256 * 4 + 3], 0, l.id);
    assert.deepEqual(overDark(lut, j, 0), [4, 6, 17]);
  });
});

test('the Sun is overhead at the solstice and equinox where it should be', () => {
  const [x, y, z] = sunAt(Date.UTC(2026, 5, 21, 12));
  assert.ok(Math.abs(Math.asin(z) * DEG - 23.44) < 0.05);
  assert.ok(Math.abs(Math.atan2(y, x) * DEG) < 1);
  assert.ok(Math.abs(Math.asin(sunAt(Date.UTC(2026, 2, 20, 14, 46))[2]) * DEG) < 0.05);
});

test('bundled orbits give sensible heights', () => {
  for (const s of read('../public/data/sats.json').sats) {
    const p = positionAt({ rec: json2satrec(s.omm) }, Date.parse(s.omm.EPOCH + 'Z'));
    assert.ok(p, s.name);
    const geostationary = s.omm.MEAN_MOTION < 2;
    assert.ok(geostationary ? Math.abs(p.h - 35786) < 200 : p.h > 300 && p.h < 2100, `${s.name} ${p.h}`);
  }
});

test('picture boxes stay on the map', () => {
  assert.deepEqual(box(0, 179.9, 2.5).split(',').map(Number), [175, -2.5, 180, 2.5]);
  const [w, s, e, n] = kmBox(60, 10, 5).split(',').map(Number);
  assert.ok(Math.abs((n - s) * 111.2 - 10) < 0.01 && Math.abs((e - w) / (n - s) - 2) < 0.01);
});

test('photo records and names', () => {
  assert.match(layerOf('Sentinel-2C')[1], /^HLS_S30/);
  assert.match(layerOf('Landsat 9')[1], /^HLS_L30/);
  assert.ok(SWATH['NOAA-21'] > SWATH['Sentinel-2A']);
  assert.ok(same({ key: 'a' }, { key: 'a' }) && !same({ layer: 'x', time: '1' }, { layer: 'x', time: '2' }));
  assert.equal(coords(-33.9, 18.4), '33.9°S 18.4°E');
  assert.equal(isoSecond(0), '1970-01-01T00:00:00Z');
  const url = new URL(picture({ set: 'sentinel-2-l2a', id: 'S2_X' }, '1,2,3,4', 640));
  assert.equal(url.searchParams.get('asset_bidx'), 'visual|1,2,3');
});
