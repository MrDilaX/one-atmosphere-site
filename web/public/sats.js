/* Live satellites: positions are calculated in the browser (SGP4) from public orbit data.
   Photos come straight from NASA GIBS. */
import { json2satrec, propagate, gstime, eciToGeodetic } from '/satellite.js';
const $ = id => document.getElementById(id), RAD = Math.PI / 180, RE = 6371, DIST = 7, F = Math.sqrt(DIST * DIST - 1), MAXR = 1.3;
const WMS = 'https://gibs.earthdata.nasa.gov/wms/epsg4326/best/wms.cgi?SERVICE=WMS&REQUEST=GetMap&VERSION=1.1.1&SRS=EPSG:4326&TRANSPARENT=true';
const pad = n => String(n).padStart(2, '0'), hm = d => `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`;
const dayName = d => d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' }), iso = t => new Date(t).toISOString().slice(0, 10);
const el = (t, txt, cls) => { const e = document.createElement(t); if (txt != null) e.textContent = txt; if (cls) e.className = cls; return e; };
const vec = (la, lo) => [Math.cos(la) * Math.cos(lo), Math.cos(la) * Math.sin(lo), Math.sin(la)], dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const coords = (la, lo) => `${Math.abs(la).toFixed(1)}°${la < 0 ? 'S' : 'N'} ${Math.abs(lo).toFixed(1)}°${lo < 0 ? 'W' : 'E'}`;

/* Sun direction in Earth-fixed axes (low-precision almanac formula, good to about 0.01 degrees) */
function sunAt(t) { const n = t / 864e5 + 2440587.5 - 2451545, g = (357.528 + .9856003 * n) * RAD, l = (280.46 + .9856474 * n + 1.915 * Math.sin(g) + .02 * Math.sin(2 * g)) * RAD, e = 23.439 * RAD;
  return vec(Math.asin(Math.sin(e) * Math.sin(l)), Math.atan2(Math.cos(e) * Math.sin(l), Math.cos(l)) - gstime(new Date(t))); }
/* Geodetic position; null if the orbit model fails */
function at(s, t) { const d = new Date(t), p = propagate(s.rec, d); if (!p || !p.position || typeof p.position === 'boolean') return null;
  const g = eciToGeodetic(p.position, gstime(d)), v = p.velocity; return { la: g.latitude, lo: g.longitude, h: g.height, v: Math.hypot(v.x, v.y, v.z) }; }

export async function start(app) {
  const j = await fetch('/data/sats.json').then(r => { if (!r.ok) throw Error('sats ' + r.status); return r.json(); });
  const sats = j.sats.map(s => ({ ...s, rec: json2satrec(s.omm), color: app.kinds.find(k => k.kind === s.kind).accent, trail: [], next: 0 })).filter(s => at(s, Date.now()));
  const cv = $('sky'), g = cv.getContext('2d'); let ahead = 0, ff = false, sel = null, spot = null, drawn = 0, sunV = sunAt(Date.now()), path = null, pathAt = 0, shownAt = 0, token = 0;
  const now = () => Date.now() + ahead * 6e4;

  /* ---------- drawing ---------- */
  function project(la, lo, r, V) { const c = Math.cos(la), y = Math.sin(la), x = c * Math.sin(lo - V.lon), z = c * Math.cos(lo - V.lon), cl = Math.cos(V.lat), sl = Math.sin(V.lat);
    const X = r * x, Y = r * (y * cl - z * sl), Z = r * (y * sl + z * cl), k = F / (DIST - Z), sx = X * k, sy = Y * k;
    return { x: V.x + sx * V.r, y: V.y - sy * V.r, seen: Z > 1 / DIST || Math.hypot(sx, sy) > 1 }; }
  const radius = h => Math.min(1 + h / RE, MAXR), visible = s => app.kind() === null || s.kind === app.kind();
  function line(pts, V, color, alpha, dash) { g.strokeStyle = color; g.setLineDash(dash || []); g.lineWidth = 1.5; let prev = null;
    pts.forEach((p, i) => { const q = project(p.la, p.lo, radius(p.h), V); if (prev && prev.seen && q.seen) { g.globalAlpha = typeof alpha === 'function' ? alpha(i / pts.length) : alpha; g.beginPath(); g.moveTo(prev.x, prev.y); g.lineTo(q.x, q.y); g.stroke(); } prev = q; }); g.setLineDash([]); g.globalAlpha = 1; }
  function draw() {
    const V = app.view(), d = Math.min(devicePixelRatio || 1, 2), W = innerWidth, H = innerHeight, t = now();
    if (cv.width !== Math.round(W * d) || cv.height !== Math.round(H * d)) { cv.width = Math.round(W * d); cv.height = Math.round(H * d); }
    g.setTransform(d, 0, 0, d, 0, 0); g.clearRect(0, 0, W, H); g.font = '13px Plex, system-ui, sans-serif'; g.textBaseline = 'middle';
    if (spot) { const q = project(spot.la * RAD, spot.lo * RAD, 1, V); if (q.seen) { g.strokeStyle = '#fff'; g.lineWidth = 1.5; g.beginPath(); g.arc(q.x, q.y, 9, 0, 7); g.stroke(); g.beginPath(); g.arc(q.x, q.y, 2, 0, 7); g.fillStyle = '#fff'; g.fill(); } }
    if (sel) { if (!path || Math.abs(t - pathAt) > 20000) { const mins = Math.min(1440 / sel.omm.MEAN_MOTION, 110); path = []; for (let m = 0; m <= mins; m += 1.5) { const p = at(sel, t + m * 6e4); if (p) path.push(p); } pathAt = t; } if (sel.omm.MEAN_MOTION > 2) line(path, V, sel.color, k => .85 * (1 - k * .75), [5, 4]); }
    const boxes = [];
    for (const s of [...sats].sort((a, b) => (b === sel) - (a === sel))) { s.xy = null; if (!visible(s)) continue; const p = s.pos = at(s, t); if (!p) continue;
      if (s.omm.MEAN_MOTION > 2) { if (Math.abs(t - s.next) > 15000) { s.trail = []; for (let m = 7; m >= 0; m--) { const q = at(s, t - m * 6e4); if (q) s.trail.push(q); } s.next = t; } line([...s.trail, p], V, s.color, k => k * .7); }
      const q = project(p.la, p.lo, radius(p.h), V); if (!q.seen) continue; s.xy = q;
      if (s === sel) { g.strokeStyle = s.color; g.lineWidth = 1.5; g.beginPath(); g.arc(q.x, q.y, 10, 0, 7); g.stroke(); }
      g.fillStyle = s.color; g.beginPath(); g.arc(q.x, q.y, 4, 0, 7); g.fill();
      const w = g.measureText(s.name).width, right = q.x + 14 + w < W, b = [right ? q.x + 11 : q.x - 11 - w, q.y - 8, w, 16];
      if (s === sel || !boxes.some(o => b[0] < o[0] + o[2] + 4 && b[0] + b[2] + 4 > o[0] && b[1] < o[1] + o[3] && b[1] + b[3] > o[1])) { boxes.push(b); g.lineWidth = 3; g.strokeStyle = 'rgba(0,0,0,.75)'; g.strokeText(s.name, b[0], q.y); g.fillStyle = '#e8f0f6'; g.fillText(s.name, b[0], q.y); } }
  }
  const nearest = (x, y, d = 24) => { let best = null; for (const s of sats) if (s.xy && visible(s)) { const k = Math.hypot(s.xy.x - x, s.xy.y - y); if (k < d) { d = k; best = s; } } return best; };

  /* ---------- clock ---------- */
  const slider = $('ahead'), setFF = v => { ff = v; $('ff').textContent = v ? 'Pause' : ahead ? 'Back to now' : 'Fast-forward'; };
  slider.oninput = () => { ahead = +slider.value; setFF(false); app.wake(); };
  $('ff').onclick = () => { if (ff) setFF(false); else if (ahead) { ahead = 0; slider.value = 0; setFF(false); } else setFF(true); app.wake(); };
  function clock() { const d = new Date(now()); $('sdate').textContent = `${dayName(d)} ${d.getUTCFullYear()}`; $('shour').textContent = `${hm(d)}:${pad(d.getUTCSeconds())} UTC${ahead ? ` (+${Math.floor(ahead / 60)}:${pad(Math.floor(ahead % 60))})` : ''}`; $('dot').className = ahead ? 'off' : '';
    const age = (Date.now() / 1000 - j.fetched) / 86400; $('scredit').textContent = `Positions calculated from CelesTrak orbit data${age > 4 ? `, ${Math.round(age)} days old, so they may be off` : ''}. Daylight side: ${app.photo.day ? `NOAA-20 photos of ${dayName(new Date(app.photo.day))}` : 'loading'}, NASA GIBS. Places: GeoNames.`; }

  /* ---------- cards ---------- */
  const card = $('card'), close = () => { token++; card.hidden = true; sel = spot = path = null; app.wake(); };
  function open(title) { token++; card.replaceChildren(); const x = el('button', '×', 'x'); x.setAttribute('aria-label', 'Close'); x.onclick = close; card.append(x, el('h2', title)); card.hidden = false; card.scrollTop = 0; app.wake(); return token; }
  addEventListener('keydown', e => { if (e.key === 'Escape' && !card.hidden) close(); });
  function pickSat(s) { sel = s; spot = path = null; open(s.name); const geo = s.omm.MEAN_MOTION < 2; card.append(el('p', s.does + '.')); const dl = el('dl'); s.dd = {};
    for (const [k, n] of [['h', 'Height'], ['v', 'Speed'], ['p', 'Above'], ['l', 'Below it'], ['o', 'One orbit']]) { s.dd[k] = el('dd'); dl.append(el('dt', n), s.dd[k]); } s.dd.o.textContent = geo ? 'one day, matching Earth' : Math.round(1440 / s.omm.MEAN_MOTION) + ' minutes'; card.append(dl);
    if (geo) card.append(el('p', 'It stays over one spot, much farther out than drawn here.'));
    const b = el('button', s.kind === 'photo' || geo ? 'Latest photo below it' : 'Latest photo of the ground below it'); b.style.cssText = 'margin-top:12px;min-height:40px;text-decoration:underline;text-underline-offset:4px'; b.onclick = () => { const p = at(s, now()); pickPlace(p.la / RAD, p.lo / RAD); }; card.append(b); facts(); }
  function facts() { if (!sel || card.hidden) return; const p = at(sel, now()); if (!p) return; sel.dd.h.textContent = Math.round(p.h).toLocaleString('en') + ' km'; sel.dd.v.textContent = Math.round(p.v * 3600).toLocaleString('en') + ' km/h'; sel.dd.p.textContent = coords(p.la / RAD, p.lo / RAD);
    const e = dot(vec(p.la, p.lo), sunV); sel.dd.l.textContent = e > .1 ? 'daylight' : e < -.1 ? 'night' : 'twilight'; }

  /* ---------- photos ---------- */
  const box = (la, lo, half) => { la = Math.max(-90 + half, Math.min(90 - half, la)); const w = Math.min(half / Math.max(Math.cos(la * RAD), .15), 90); return [lo - w, la - half, lo + w, la + half].map(v => v.toFixed(4)).join(','); };
  const shot = (layer, bb, time, size, h = size) => `${WMS}&LAYERS=${layer}&FORMAT=image/png&WIDTH=${size}&HEIGHT=${h}&BBOX=${bb}&TIME=${time}`;
  /* Share of a small preview that holds real image data */
  async function covered(layer, bb, time) { const r = await fetch(shot(layer, bb, time, 48)); if (!r.ok || !/png/.test(r.headers.get('content-type'))) return 0; const b = await createImageBitmap(await r.blob()), c = Object.assign(document.createElement('canvas'), { width: 48, height: 48 }), x = c.getContext('2d'); x.drawImage(b, 0, 0); b.close();
    const a = x.getImageData(0, 0, 48, 48).data; let n = 0; for (let i = 0; i < a.length; i += 4) if (a[i + 3] > 128 && a[i] + a[i + 1] + a[i + 2] > 12) n++; return n / 2304; }
  const VIIRS = [['NOAA-21', 'VIIRS_NOAA21_CorrectedReflectance_TrueColor'], ['NOAA-20', 'VIIRS_NOAA20_CorrectedReflectance_TrueColor']];
  const HLS = [['Sentinel-2', 'HLS_S30_Nadir_BRDF_Adjusted_Reflectance'], ['Landsat', 'HLS_L30_Nadir_BRDF_Adjusted_Reflectance']];
  const SWATH = { 'NOAA-20': 13.7, 'NOAA-21': 13.7, 'Landsat 8': .84, 'Landsat 9': .84, 'Sentinel-2A': 1.3, 'Sentinel-2B': 1.3, 'Sentinel-2C': 1.3 };
  /* Daylight passes whose camera strip covers the place, between two times */
  async function passes(names, la, lo, t0, t1, max, me) { const out = [], q = vec(la * RAD, lo * RAD); let n = 0;
    for (const s of sats.filter(s => names.some(k => s.name.startsWith(k)))) { const lim = SWATH[s.name]; if (!lim) continue; const off = t => { const p = at(s, t); return p ? Math.acos(Math.min(1, dot(vec(p.la, p.lo), q))) / RAD : 180; }; let a = 180, b = off(t0), k = 0;
      for (let t = t0 + 6e4; t <= t1 && k < max; t += 6e4) { const c = off(t); if (b < lim + 3 && b <= a && b < c) { let best = [b, t - 6e4]; for (let u = t - 12e4; u <= t; u += 4000) { const d = off(u); if (d < best[0]) best = [d, u]; } if (best[0] <= lim && dot(q, sunAt(best[1])) > .15) { out.push({ s, t: best[1], d: best[0] }); k++; } } a = b; b = c;
        if (++n % 400 === 0) { await new Promise(r => setTimeout(r)); if (me !== token) return []; } } }
    return out.sort((x, y) => x.t - y.t); }
  async function wide(la, lo, me) { const bb = box(la, lo, 2.5);
    for (let back = 0; back < 5; back++) { const day = iso(Date.now() - back * 864e5), c = await Promise.all(VIIRS.map(v => covered(v[1], bb, day).catch(() => 0))); if (me !== token) return; const k = c[1] > c[0] + .02 ? 1 : 0;
      if (c[k] > .9) { const t0 = Date.parse(day), p = (await passes([VIIRS[k][0]], la, lo, t0, Math.min(t0 + 864e5, Date.now()), 9, me)).sort((a, b) => a.d - b.d)[0]; return { layer: VIIRS[k][1], bb, time: day, who: VIIRS[k][0], when: p ? `${dayName(new Date(p.t))}, about ${hm(new Date(p.t))} UTC` : dayName(new Date(t0)), note: 'About 550 km across. Clouds can hide the ground.' }; } }
    return { none: 'No daylight photo here in the last 5 days. Near the poles, winter is too dark.' }; }
  async function closeUp(la, lo, me) { const bb = box(la, lo, .1);
    for (let back = 0; back < 24; back += 4) { const jobs = []; for (let k = back; k < back + 4; k++) for (const h of HLS) jobs.push({ h, day: iso(Date.now() - k * 864e5) });
      const c = await Promise.all(jobs.map(x => covered(x.h[1], bb, x.day).catch(() => 0))); if (me !== token) return; const i = c.findIndex(v => v > .7);
      if (i >= 0) { const { h, day } = jobs[i], t0 = Date.parse(day), p = (await passes([h[0]], la, lo, t0, t0 + 864e5, 3, me)).sort((a, b) => a.d - b.d)[0]; return { layer: h[1], bb, time: day, who: p ? p.s.name : h[0], when: p ? `${dayName(new Date(p.t))}, about ${hm(new Date(p.t))} UTC` : dayName(new Date(t0)), note: 'About 22 km across, 30 m detail. Clouds can hide the ground.' }; } }
    return { none: 'No close-up here in the last 24 days. These satellites mostly photograph land.' }; }
  async function weather(la, lo, me) { const q = vec(la * RAD, lo * RAD), bb = box(la, lo, 6), day = dot(q, sunAt(Date.now() - 6e6)) > .15;
    const opts = [['GOES-19', 'GOES-East_ABI_GeoColor', '1km', -75.2], ['GOES-18', 'GOES-West_ABI_GeoColor', '1km', -137], day ? ['Himawari-9', 'Himawari_AHI_Band3_Red_Visible_1km', '1km', 140.7] : ['Himawari-9', 'Himawari_AHI_Band13_Clean_Infrared', '2km', 140.7]].map(o => [...o, Math.acos(dot(q, vec(0, o[3] * RAD))) / RAD]).filter(o => o[4] < 66).sort((a, b) => a[4] - b[4]);
    for (const o of opts) { const z = t => new Date(t).toISOString().slice(0, 19) + 'Z', x = await fetch(`https://gibs.earthdata.nasa.gov/wmts/epsg4326/best/1.0.0/${o[1]}/default/${o[2]}/all/${z(Date.now() - 864e5)}--${z(Date.now())}.xml`).then(r => r.text()).catch(() => ''); if (me !== token) return;
      const ts = (x.match(/\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ/g) || []).sort(), last = Date.parse(ts[ts.length - 1]); if (!last) continue;
      // The newest listed images can still be empty, so step back to the newest one that holds a picture
      let t = null; for (let k = 0; k < 18 && !t; k += 6) { const tt = [0, 1, 2, 3, 4, 5].map(i => z(last - (k + i) * 6e5)), c = await Promise.all(tt.map(v => covered(o[1], bb, v).catch(() => 0))); if (me !== token) return; t = tt[c.findIndex(v => v > .5)]; } if (!t) continue; const min = Math.round((Date.now() - Date.parse(t)) / 6e4);
      return { layer: o[1], bb, time: t, who: o[0], when: `${dayName(new Date(t))} ${t.slice(11, 16)} UTC, ${min < 90 ? min + ' minutes' : Math.round(min / 60) + ' hours'} ago`, note: 'About 1,300 km across.' + (/Infrared/.test(o[1]) ? ' Heat image, because it is night there.' : /GeoColor/.test(o[1]) ? ' At night the city lights are a fixed map, not live.' : '') }; }
    return { none: opts.length ? 'No weather image is ready for this place right now. Try again later.' : 'NASA serves these for the Americas, the Pacific, East Asia and Australia only.' }; }

  async function pickPlace(la, lo, name) { sel = null; path = null; spot = { la, lo }; const me = open(name || coords(la, lo)), cache = {};
    const tabs = el('div', null, 'tabs'), pic = el('div', null, 'shot'), cap = el('p'), note = el('p'), link = el('p'); note.style.color = 'var(--dim)'; note.style.fontSize = '14px'; card.append(tabs, pic, cap, note, link);
    async function tab(i, b) { [...tabs.children].forEach(x => x.setAttribute('aria-pressed', x === b)); pic.replaceChildren(el('span', 'Looking for the newest photo')); cap.textContent = note.textContent = ''; link.replaceChildren(); tabs.dataset.i = i;
      let r; try { r = await (cache[i] ??= [wide, closeUp, weather][i](la, lo, me)); } catch (e) { delete cache[i]; r = { none: 'The photo service did not answer. Try again in a moment.' }; } if (me !== token || +tabs.dataset.i !== i || !r) return;
      if (r.none) { pic.replaceChildren(el('span', r.none)); return; }
      const im = new Image(); im.alt = `Satellite photo of ${name || coords(la, lo)}`; im.onload = () => { if (+tabs.dataset.i === i) pic.replaceChildren(im); }; im.onerror = () => { if (+tabs.dataset.i === i) pic.replaceChildren(el('span', 'The photo did not load. Try again in a moment.')); }; im.src = shot(r.layer, r.bb, r.time, 640);
      cap.textContent = `${r.who}, ${r.when}`; note.textContent = r.note; const a = el('a', 'Open full size'); a.href = shot(r.layer, r.bb, r.time, 2048).replace('image/png', 'image/jpeg'); a.target = '_blank'; a.rel = 'noopener'; link.append(a); }
    ['Latest', 'Close-up', 'Weather'].forEach((n, i) => { const b = el('button', n); b.onclick = () => tab(i, b); tabs.append(b); }); tab(0, tabs.children[0]);
    const h = el('h3', 'Next daylight passes'), ul = el('ul'); ul.append(el('li', 'Calculating')); card.append(h, ul); const t = Date.now();
    const a = await passes(['NOAA-2'], la, lo, t, t + 1.5 * 864e5, 2, me); if (me !== token) return; const list = p => ul.replaceChildren(...p.sort((x, y) => x.t - y.t).map(x => { const l = el('li', x.s.name), d = new Date(x.t); l.append(el('span', `${dayName(d)} ${hm(d)} UTC`)); return l; })); list(a.slice(0, 2));
    const c = await passes(['Landsat', 'Sentinel-2'], la, lo, t, t + 7 * 864e5, 1, me); if (me !== token) return; const all = [...a.slice(0, 2), ...c.slice(0, 3)]; if (all.length) list(all); else ul.replaceChildren(el('li', 'None in the next few days')); }

  /* ---------- finding places ---------- */
  let cities = null; const input = $('place'), key = s => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
  const loadCities = () => cities ??= fetch('/cities.json').then(r => r.json()).catch(() => { cities = null; return []; });
  const suggest = async () => { const q = key(input.value), all = await loadCities(); $('cities').replaceChildren(...(q.length < 2 ? [] : all.filter(c => key(c[0]).startsWith(q)).slice(0, 8)).map(c => { const o = el('option'); o.value = c[0]; return o; })); const hit = all.find(c => c[0] === input.value); if (hit) go(hit); };
  const go = c => { input.blur(); app.look(c[1], c[2]); pickPlace(c[1], c[2], c[0]); };
  input.onfocus = loadCities; input.oninput = suggest;
  $('find').onsubmit = async e => { e.preventDefault(); const v = input.value, m = v.match(/^\s*(-?\d+(?:\.\d+)?)\s*[, ]\s*(-?\d+(?:\.\d+)?)\s*$/); if (m && Math.abs(m[1]) <= 90 && Math.abs(m[2]) <= 180) return go([coords(+m[1], +m[2]), +m[1], +m[2]]);
    const all = await loadCities(), q = key(v), hit = q && (all.find(c => key(c[0]).startsWith(q)) || all.find(c => key(c[0]).includes(q))); if (hit) go(hit); else if (q) { open('Place not found'); card.append(el('p', 'Try a larger city nearby, coordinates like 6.9, 79.9, or tap the globe.')); } };
  $('here').onclick = () => { const no = () => { open('Location not available'); card.append(el('p', 'Your browser did not share it. Search for a city or tap the globe instead.')); }; if (!navigator.geolocation) return no(); navigator.geolocation.getCurrentPosition(p => go(['Near you', p.coords.latitude, p.coords.longitude]), no, { timeout: 10000, maximumAge: 6e5 }); };

  clock();
  return {
    show(v) { if (!v) { close(); setFF(false); } else { if (sel && !visible(sel)) close(); clock(); } drawn = 0; },
    sun: () => sunV, near: (x, y) => nearest(x, y),
    tap(x, y) { const s = nearest(x, y); if (s) return pickSat(s); const p = app.pickLL(x, y); if (p) pickPlace(p[0], p[1]); else if (!card.hidden) close(); },
    /* Called every animation frame; returns true when the globe itself needs redrawing */
    frame(t, dt, moved) { if (ff) { ahead = Math.min(180, ahead + dt); slider.value = ahead; if (ahead >= 180) setFF(false); }
      let need = false; if (t - shownAt > 250) { shownAt = t; clock(); sunV = sunAt(now()); facts(); need = ff; }
      if (moved || ff || t - drawn > 100) { drawn = t; draw(); } return need; },
    debug: { sats, at, passes: (n, a, o, x, y) => passes(n, a, o, x, y, 9, token) },
  };
}
