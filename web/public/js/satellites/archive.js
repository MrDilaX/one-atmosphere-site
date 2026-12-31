/* Sharp photos (Sentinel-2 at 10 m, Landsat at 30 m) from Microsoft's Planetary Computer, straight to the browser. */
import { isoSecond } from '../util.js';

const API = 'https://planetarycomputer.microsoft.com/api',
  FIELDS =
    'id,collection,properties.datetime,properties.platform,properties.eo:cloud_cover,properties.s2:mgrs_tile,properties.sat:relative_orbit,-geometry,-assets,-links,-bbox';
export const HALF = 5; // km from the middle to the edge of a photo
export const kmBox = (la, lo, km) => {
  const a = km / 111.2,
    o = a / Math.max(0.05, Math.cos((la * Math.PI) / 180));
  return [lo - o, la - a, lo + o, la + a].map((v) => v.toFixed(6)).join(',');
};
const nameOf = (p) =>
  /^landsat-(\d)/.test(p)
    ? 'Landsat ' + p.slice(8)
    : /^sentinel-2/i.test(p)
      ? 'Sentinel-2' + p.slice(-1).toUpperCase()
      : p;

async function search(la, lo, t0, t1, sets, cloud) {
  const q = new URLSearchParams({
    collections: sets,
    bbox: [lo - 5e-4, la - 5e-4, lo + 5e-4, la + 5e-4].map((v) => v.toFixed(5)).join(','),
    datetime: isoSecond(t0) + '/' + isoSecond(t1),
    limit: 1000,
    fields: FIELDS,
  });
  if (cloud) {
    q.set('filter', JSON.stringify({ op: '<', args: [{ property: 'eo:cloud_cover' }, cloud] }));
    q.set('filter-lang', 'cql2-json');
  }
  const r = await fetch(`${API}/stac/v1/search?${q}`, { signal: AbortSignal.timeout(25000) });
  if (!r.ok) throw Error('search ' + r.status);
  return (await r.json()).features
    .map((f) => ({
      id: f.id,
      set: f.collection || (/^S2/.test(f.id) ? 'sentinel-2-l2a' : 'landsat-c2-l2'),
      who: nameOf(f.properties.platform || ''),
      t: Date.parse(f.properties.datetime),
      cloud: f.properties['eo:cloud_cover'],
      view: f.properties['s2:mgrs_tile'] + '/' + f.properties['sat:relative_orbit'],
    }))
    .filter((x) => /^(Sentinel-2|Landsat [89])/.test(x.who))
    .sort((a, b) => b.t - a.t);
}
export const recent = (la, lo, t0, t1) => search(la, lo, t0, t1, 'sentinel-2-l2a,landsat-c2-l2');

export function picture(x, bb, px, fmt = 'jpg') {
  const u = `${API}/data/v1/item/bbox/${bb}/${px}x${px}.${fmt}?collection=${x.set}&item=${encodeURIComponent(x.id)}&reproject=lanczos&`;
  return x.set === 'sentinel-2-l2a'
    ? u + 'assets=visual&asset_bidx=' + encodeURIComponent('visual|1,2,3') + '&nodata=0'
    : u +
        'assets=red&assets=green&assets=blue&asset_as_band=true&rescale=0,120&expression=' +
        encodeURIComponent(['red', 'green', 'blue'].map((b) => `sqrt(where(${b}>7273,${b}-7273,0))`).join(';'));
}

/* What part of the photo has data, and what part shows clear ground, from the satellite's own cloud map */
const seen = new Map();
export function clarity(x, la, lo) {
  const k = x.id + la + ',' + lo;
  if (!seen.has(k))
    seen.set(
      k,
      (async () => {
        const s2 = x.set === 'sentinel-2-l2a';
        const r = await fetch(
          `${API}/data/v1/item/bbox/${kmBox(la, lo, HALF)}/64x64.npy?collection=${x.set}&item=${encodeURIComponent(x.id)}&assets=${s2 ? 'SCL' : 'qa_pixel'}`,
          { signal: AbortSignal.timeout(20000) },
        );
        if (!r.ok) throw Error('mask ' + r.status);
        const b = await r.arrayBuffer(),
          at = 10 + new DataView(b).getUint16(8, true),
          wide = /<u2/.test(new TextDecoder().decode(b.slice(10, at))),
          a = wide ? new Uint16Array(b.slice(at)) : new Uint8Array(b, at);
        let data = 0,
          clear = 0;
        for (let i = 0; i < 4096; i++) {
          const v = a[i];
          if (s2 ? !v : v & 1 || !v) continue;
          data++;
          if (s2 ? ![3, 8, 9, 10].includes(v) : !(v & 30)) clear++;
        }
        return { data: data / 4096, clear: clear / 4096 };
      })().catch((e) => {
        seen.delete(k);
        throw e;
      }),
    );
  return seen.get(k);
}

/* The newest photo with mostly clear ground; if every recent one is cloudy, the clearest of them */
export async function newestClear(la, lo, list, stop) {
  const ok = [];
  let newest = null;
  for (let i = 0; i < Math.min(list.length, 24); i += 4) {
    const part = list.slice(i, i + 4),
      c = await Promise.all(part.map((x) => clarity(x, la, lo).catch(() => null)));
    if (stop()) return null;
    part.forEach((x, k) => {
      if (c[k] && c[k].data > 0.85) {
        ok.push({ x, ...c[k] });
        newest ??= x;
      }
    });
    const good = ok.find((o) => o.clear >= 0.7);
    if (good) return { ...good, newest };
  }
  const best = ok.sort((a, b) => b.clear - a.clear)[0];
  return best ? { ...best, newest } : null;
}

/* One clear photo a year, all from the same orbit and map tile, and as near as possible to the same time of year */
export async function years(la, lo, tell, stop) {
  const all = await search(la, lo, Date.UTC(2015, 5, 23), Date.now(), 'sentinel-2-l2a', 40);
  if (stop() || !all.length) return [];
  const count = {};
  for (const x of all) count[x.view] = (count[x.view] || 0) + 1;
  const view = Object.entries(count).sort((a, b) => b[1] - a[1])[0][0],
    list = all.filter((x) => x.view === view);
  const doy = (t) => (t - Date.UTC(new Date(t).getUTCFullYear(), 0)) / 864e5,
    gap = (a, b) => {
      const d = Math.abs(a - b) % 365;
      return Math.min(d, 365 - d);
    },
    year = (x) => new Date(x.t).getUTCFullYear();
  let day = 0,
    top = -1;
  for (let d = 0; d < 365; d += 10) {
    const m = {};
    for (const x of list) if (gap(doy(x.t), d) <= 45) m[year(x)] = Math.min(m[year(x)] ?? 99, x.cloud);
    const v = Object.values(m).reduce((s, c) => s + 1 - c / 60, 0);
    if (v > top) {
      top = v;
      day = d;
    }
  }
  const ys = [...new Set(list.map(year))].sort(),
    out = [];
  let done = 0,
    next = 0;
  tell(0, ys.length);
  await Promise.all(
    [0, 1, 2].map(async () => {
      while (next < ys.length && !stop()) {
        const y = ys[next++],
          c = list
            .filter((x) => year(x) === y)
            .map((x) => ({ x, s: x.cloud + Math.max(0, gap(doy(x.t), day) - 45) * 0.6 }))
            .sort((a, b) => a.s - b.s)
            .slice(0, 6);
        let best = null;
        for (const { x } of c) {
          const m = await clarity(x, la, lo).catch(() => null);
          if (stop()) return;
          if (m && m.data > 0.97 && (!best || m.clear > best.clear)) best = { x, clear: m.clear };
          if (best?.clear > 0.95) break;
        }
        if (best?.clear > 0.8) out.push(best.x);
        tell(++done, ys.length);
      }
    }),
  );
  return out.sort((a, b) => a.t - b.t);
}
