/* Finds the photos for a place. Each finder resolves to a photo record:
     { layer, bb, time }     a NASA GIBS picture, or
     { url, full, key }      any other picture, with its credit,
     with who, when, note, at (time taken) and pass (the overflight), or { none: 'reason' }.
   `me` is the card the search was started for; when current() differs, the card has changed and the search stops. */
import { HALF, kmBox, newestClear, picture, recent } from './archive.js';
import { HLS, SWATH, VIIRS, box, covered, layerOf } from './gibs.js';
import { positionAt, sunAt } from './orbit.js';
import { RAD, dayName, dot, hourMinute, isoDay, isoSecond, vec } from '../util.js';

export function createPhotos({ sats, lite, current }) {
  /* Daylight passes whose camera strip covers the place, between two times */
  async function passes(names, la, lo, t0, t1, max, me) {
    const out = [],
      q = vec(la * RAD, lo * RAD);
    let n = 0;
    for (const s of sats.filter((s) => names.some((k) => s.name.startsWith(k)))) {
      const lim = SWATH[s.name];
      if (!lim) continue;
      const off = (t) => {
        const p = positionAt(s, t);
        return p ? Math.acos(Math.min(1, dot(vec(p.la, p.lo), q))) / RAD : 180;
      };
      let a = 180,
        b = off(t0),
        k = 0;
      for (let t = t0 + 6e4; t <= t1 && k < max; t += 6e4) {
        const c = off(t);
        if (b < lim + 3 && b <= a && b < c) {
          let best = [b, t - 6e4];
          for (let u = t - 12e4; u <= t; u += 4000) {
            const d = off(u);
            if (d < best[0]) best = [d, u];
          }
          if (best[0] <= lim && dot(q, sunAt(best[1])) > 0.15) {
            out.push({ s, t: best[1], d: best[0] });
            k++;
          }
        }
        a = b;
        b = c;
        if (++n % 400 === 0) {
          await new Promise((r) => setTimeout(r));
          if (me !== current()) return [];
        }
      }
    }
    return out.sort((x, y) => x.t - y.t);
  }
  async function wide(la, lo, me) {
    const bb = box(la, lo, 2.5);
    for (let back = 0; back < 5; back++) {
      const day = isoDay(Date.now() + lo * 24e4 - back * 864e5),
        c = await Promise.all(VIIRS.map((v) => covered(v[1], bb, day).catch(() => 0)));
      if (me !== current()) return;
      if (!(Math.max(...c) > 0.9)) continue;
      const t0 = Date.parse(day) - lo * 24e4,
        end = Math.min(t0 + 864e5, Date.now()),
        best = [];
      for (const i of [0, 1])
        best[i] =
          c[i] > 0.9 ? (await passes([VIIRS[i][0]], la, lo, t0, end, 9, me)).sort((x, y) => x.d - y.d)[0] : null;
      if (me !== current()) return;
      const rank = (i) => (c[i] > 0.9 ? (best[i]?.t ?? 1) : 0),
        k = rank(1) > rank(0) ? 1 : 0,
        p = best[k]; // the newer of the two satellites
      return {
        layer: VIIRS[k][1],
        bb,
        time: day,
        pass: p,
        at: p?.t,
        who: VIIRS[k][0],
        when: p
          ? `${dayName(new Date(p.t))}, about ${hourMinute(new Date(p.t))} UTC`
          : dayName(new Date(Date.parse(day))),
        note: 'About 550 km across. Clouds can hide the ground.',
      };
    }
    return { none: 'No daylight photo here in the last 5 days. Near the poles, winter is too dark.' };
  }
  /* Sentinel-2 and Landsat photos from the sharp archive; scenes are timed at the start of their strip, a few minutes before or after the pass */
  const px = () => (lite() ? 640 : 1000),
    lists = new Map(),
    scenes = (la, lo) => {
      const k = la + ',' + lo;
      if (!lists.has(k))
        lists.set(
          k,
          recent(la, lo, Date.now() - 90 * 864e5, Date.now()).catch((e) => {
            lists.delete(k);
            throw e;
          }),
        );
      return lists.get(k);
    };
  const ofPass = (list, who, t) => list.find((x) => x.who === who && t - x.t > -10 * 6e4 && t - x.t < 60 * 6e4);
  const credit = (who) =>
    who.startsWith('Landsat')
      ? 'Landsat image courtesy of the U.S. Geological Survey.'
      : `Contains modified Copernicus Sentinel data ${new Date().getUTCFullYear()}.`;
  function sharpShot(la, lo, x, pass, extra = '') {
    const bb = kmBox(la, lo, HALF),
      t = pass?.t ?? x.t;
    return {
      key: x.id,
      x,
      layer: layerOf(x.who)[1],
      time: isoDay(x.t),
      url: picture(x, bb, px()),
      full: picture(x, bb, 1000, lite() ? 'jpg' : 'png'),
      thumb: picture(x, bb, 96),
      pass,
      at: t,
      who: x.who,
      when: aboutTime(t),
      note: `10 km across, ${x.who.startsWith('Landsat') ? 30 : 10} m detail. ${extra}${credit(x.who)}`,
      credit: credit(x.who),
    };
  }
  async function closeUp(la, lo, me) {
    let c;
    try {
      c = await newestClear(la, lo, await scenes(la, lo), () => me !== current());
    } catch (e) {
      console.warn(e);
      return softCloseUp(la, lo, me);
    }
    if (me !== current()) return;
    if (!c) return softCloseUp(la, lo, me);
    const p = (await passes([c.x.who], la, lo, c.x.t - 15 * 6e4, c.x.t + 65 * 6e4, 3, me)).sort((a, b) => a.d - b.d)[0];
    if (me !== current()) return;
    const day = (t) => dayName(new Date(t));
    return sharpShot(
      la,
      lo,
      c.x,
      p,
      c.newest !== c.x ? `The newest, from ${day(c.newest.t)}, was cloudier. ` : c.clear < 0.7 ? 'Partly cloudy. ' : '',
    );
  }
  async function softCloseUp(la, lo, me) {
    const bb = box(la, lo, 0.1);
    for (let back = 0; back < 24; back += 4) {
      const jobs = [];
      for (let k = back; k < back + 4; k++) for (const h of HLS) jobs.push({ h, day: isoDay(Date.now() - k * 864e5) });
      const c = await Promise.all(jobs.map((x) => covered(x.h[1], bb, x.day).catch(() => 0)));
      if (me !== current()) return;
      const i = c.findIndex((v) => v > 0.7);
      if (i >= 0) {
        const { h, day } = jobs[i],
          t0 = Date.parse(day),
          p = (await passes([h[0]], la, lo, t0, t0 + 864e5, 3, me)).sort((a, b) => a.d - b.d)[0];
        return {
          layer: h[1],
          bb,
          time: day,
          pass: p,
          at: p?.t,
          who: p ? p.s.name : h[0],
          when: p ? `${dayName(new Date(p.t))}, about ${hourMinute(new Date(p.t))} UTC` : dayName(new Date(t0)),
          note: 'About 22 km across, 30 m detail. Clouds can hide the ground.',
        };
      }
    }
    return { none: 'No close-up here in the last 24 days. These satellites mostly photograph land.' };
  }
  /* Meteosat, from this site's own small cache of EUMETSAT's pictures: 30 degree tiles, joined here */
  async function meteosat(la, lo, me, id, who, note) {
    const { frames } = await fetch('/api/meteosat/' + id).then((r) => r.json()),
      n = 640,
      T = 30,
      half = 6,
      w = half / Math.cos(la * RAD),
      W = lo - w,
      N = la + half;
    for (const t of frames || []) {
      const c = Object.assign(document.createElement('canvas'), { width: n, height: n }),
        g = c.getContext('2d'),
        jobs = [];
      let bad = false;
      for (let x = Math.floor(W / T); x * T < lo + w; x++)
        for (let y = Math.floor((la - half) / T); y * T < N; y++)
          jobs.push(
            fetch(`/api/meteosat/${id}/${t}/${x}/${y}`)
              .then(async (r) => {
                if (!r.ok) {
                  bad = true;
                  return;
                }
                const b = await createImageBitmap(await r.blob()),
                  sx = n / (2 * w),
                  sy = n / (2 * half);
                g.drawImage(b, (x * T - W) * sx, (N - (y + 1) * T) * sy, T * sx + 0.5, T * sy + 0.5);
                b.close();
              })
              .catch(() => {
                bad = true;
              }),
          );
      await Promise.all(jobs);
      if (me !== current()) return null;
      if (bad) continue;
      const a = g.getImageData(0, 0, n, n).data;
      let lit = 0;
      for (let i = 0; i < a.length; i += 64) if (a[i] + a[i + 1] + a[i + 2] > 24) lit++;
      if (lit / (a.length / 64) < 0.5) continue;
      const url = c.toDataURL('image/jpeg', 0.9),
        d = new Date(t),
        min = Math.round((Date.now() - t) / 6e4);
      return {
        key: id + t,
        url,
        full: url,
        at: t,
        who,
        when: `${dayName(d)} ${hourMinute(d)} UTC, ${min < 90 ? min + ' minutes' : Math.round(min / 60) + ' hours'} ago`,
        note: `About 1,300 km across. ${note}Contains modified EUMETSAT Meteosat data ${d.getUTCFullYear()}.`,
        credit: `Contains modified EUMETSAT Meteosat data ${d.getUTCFullYear()}.`,
      };
    }
    return null;
  }
  async function weather(la, lo, me) {
    const q = vec(la * RAD, lo * RAD),
      bb = box(la, lo, 6),
      day = dot(q, sunAt(Date.now() - 6e6)) > 0.15;
    const opts = [
      ['GOES-19', 'GOES-East_ABI_GeoColor', '1km', -75.2],
      ['GOES-18', 'GOES-West_ABI_GeoColor', '1km', -137],
      day
        ? ['Himawari-9', 'Himawari_AHI_Band3_Red_Visible_1km', '1km', 140.7]
        : ['Himawari-9', 'Himawari_AHI_Band13_Clean_Infrared', '2km', 140.7],
    ]
      .map((o) => [...o, Math.acos(dot(q, vec(0, o[3] * RAD))) / RAD])
      .concat(
        Math.abs(la) < 62
          ? [
              ['Meteosat-12', 'm12', '', 0],
              ['Meteosat-9', 'm9', '', 45.5],
            ].map((o) => [...o, Math.acos(dot(q, vec(0, o[3] * RAD))) / RAD])
          : [],
      )
      .filter((o) => o[4] < 66)
      .sort((a, b) => a[4] - b[4]);
    for (const o of opts) {
      if (!o[2]) {
        const sunny = dot(q, sunAt(Date.now() - 45 * 6e4)) > 0.17,
          r = await (
            o[1] === 'm12'
              ? meteosat(la, lo, me, 'm12', o[0], 'At night the city lights are a fixed map, not live. ')
              : sunny
                ? meteosat(la, lo, me, 'm9', o[0], 'Ice clouds look bluish. ')
                : meteosat(la, lo, me, 'm9ir', o[0], 'Heat image, because it is night there. ')
          ).catch(() => null);
        if (me !== current()) return;
        if (r) return r;
        continue;
      }
      const z = isoSecond,
        x = await fetch(
          `https://gibs.earthdata.nasa.gov/wmts/epsg4326/best/1.0.0/${o[1]}/default/${o[2]}/all/${z(Date.now() - 864e5)}--${z(Date.now())}.xml`,
        )
          .then((r) => r.text())
          .catch(() => '');
      if (me !== current()) return;
      const ts = (x.match(/\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ/g) || []).sort(),
        last = Date.parse(ts[ts.length - 1]);
      if (!last) continue;
      // The newest listed images can still be empty, so step back to the newest one that holds a picture
      let t = null;
      for (let k = 0; k < 18 && !t; k += 6) {
        const tt = [0, 1, 2, 3, 4, 5].map((i) => z(last - (k + i) * 6e5)),
          c = await Promise.all(tt.map((v) => covered(o[1], bb, v).catch(() => 0)));
        if (me !== current()) return;
        t = tt[c.findIndex((v) => v > 0.5)];
      }
      if (!t) continue;
      const min = Math.round((Date.now() - Date.parse(t)) / 6e4);
      return {
        layer: o[1],
        bb,
        time: t,
        at: Date.parse(t),
        who: o[0],
        when: `${dayName(new Date(t))} ${t.slice(11, 16)} UTC, ${min < 90 ? min + ' minutes' : Math.round(min / 60) + ' hours'} ago`,
        note:
          'About 1,300 km across.' +
          (/Infrared/.test(o[1])
            ? ' Heat image, because it is night there.'
            : /GeoColor/.test(o[1])
              ? ' At night the city lights are a fixed map, not live.'
              : ''),
      };
    }
    return {
      none: opts.length
        ? 'No weather image is ready for this place right now. Try again later.'
        : 'No weather satellite sees this place well. They sit over the equator, too low in the sky near the poles.',
    };
  }

  /* A photo record for one known pass */
  const aboutTime = (t) => `${dayName(new Date(t))}, about ${hourMinute(new Date(t))} UTC`;
  function passShot(la, lo, who, t, pass) {
    const L = layerOf(who),
      v = VIIRS.includes(L);
    return {
      layer: L[1],
      bb: box(la, lo, v ? 2.5 : 0.1),
      time: isoDay(v ? t + lo * 24e4 : t),
      pass,
      at: pass?.t,
      who,
      when: pass ? aboutTime(t) : dayName(new Date(t)),
      note: v
        ? 'About 550 km across. Clouds can hide the ground.'
        : 'About 22 km across, 30 m detail. Clouds can hide the ground.',
    };
  }
  // NASA files a daily VIIRS picture under the local solar day on the ground (checked over Hawaii); the 30 m layers use the UTC day.

  return { passes, wide, closeUp, weather, photoSize: px, scenes, ofPass, sharpShot, passShot };
}
