/* Live satellites: positions are calculated in the browser (SGP4) from public orbit data.
   Photos come straight from NASA GIBS. */
import { json2satrec, propagate, gstime, eciToGeodetic } from '/satellite.js';
import { HALF, clarity, kmBox, newestClear, picture, recent, years } from '/sharp.js';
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
  const cv = $('sky'), g = cv.getContext('2d'); let rp = null, ahead = 0, ff = false, sel = null, spot = null, drawn = 0, sunV = sunAt(Date.now()), path = null, pathAt = 0, shownAt = 0, token = 0;
  const now = () => rp ? rp.T : Date.now() + ahead * 6e4;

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
    if (sel) { if (!path || Math.abs(t - pathAt) > 20000) { const mins = Math.min(1440 / sel.omm.MEAN_MOTION, 110); path = []; for (let m = 0; m <= mins; m += 1.5) { const p = at(sel, t + m * 6e4); if (p) path.push(p); } pathAt = t; } if (sel.omm.MEAN_MOTION > 2) line(path, V, sel.color, k => .85 * (1 - k * .75), [5, 4]); }
    if (rp) { drawReplay(V, d, t); g.setTransform(d, 0, 0, d, 0, 0); }
    if (spot) { const q = project(spot.la * RAD, spot.lo * RAD, 1, V); if (q.seen) { g.strokeStyle = '#fff'; g.lineWidth = 1.5; g.beginPath(); g.arc(q.x, q.y, 9, 0, 7); g.stroke(); g.beginPath(); g.arc(q.x, q.y, 2, 0, 7); g.fillStyle = '#fff'; g.fill(); } }
    const boxes = [];
    for (const s of [...sats].sort((a, b) => (b === sel) - (a === sel))) { s.xy = null; if (rp ? s !== rp.p.s : !visible(s)) continue; const p = s.pos = at(s, t); if (!p) continue;
      if (s.omm.MEAN_MOTION > 2) { if (Math.abs(t - s.next) > 15000) { s.trail = []; for (let m = 7; m >= 0; m--) { const q = at(s, t - m * 6e4); if (q) s.trail.push(q); } s.next = t; } line([...s.trail, p], V, s.color, k => k * .7); }
      const q = project(p.la, p.lo, radius(p.h), V); if (!q.seen) continue; s.xy = q;
      if (s === sel) { g.strokeStyle = s.color; g.lineWidth = 1.5; g.beginPath(); g.arc(q.x, q.y, 10, 0, 7); g.stroke(); }
      g.fillStyle = s.color; g.beginPath(); g.arc(q.x, q.y, 4, 0, 7); g.fill();
      const w = g.measureText(s.name).width, right = q.x + 14 + w < W, b = [right ? q.x + 11 : q.x - 11 - w, q.y - 8, w, 16];
      if (s === sel || !boxes.some(o => b[0] < o[0] + o[2] + 4 && b[0] + b[2] + 4 > o[0] && b[1] < o[1] + o[3] && b[1] + b[3] > o[1])) { boxes.push(b); g.lineWidth = 3; g.strokeStyle = 'rgba(0,0,0,.75)'; g.strokeText(s.name, b[0], q.y); g.fillStyle = '#e8f0f6'; g.fillText(s.name, b[0], q.y); } }
  }
  /* Ground strip the camera sees at time t: points across the track, plus the direction of travel */
  function strip(s, t) { const p = at(s, t), q = at(s, t + 5000); if (!p || !q) return null; const a = vec(p.la, p.lo), b = vec(q.la, q.lo), k = dot(a, b), dir = b.map((v, i) => v - a[i] * k), m = Math.hypot(...dir), al = dir.map(v => v / m);
    const n = [a[1] * al[2] - a[2] * al[1], a[2] * al[0] - a[0] * al[2], a[0] * al[1] - a[1] * al[0]], w = SWATH[s.name] * RAD, pts = [];
    for (let i = 0; i <= 12; i++) { const h = w * (i / 6 - 1); pts.push(a.map((v, j) => v * Math.cos(h) + n[j] * Math.sin(h))); } return { a, al, pts }; }
  function drawReplay(V, d, t) { const P = v => project(Math.asin(v[2]), Math.atan2(v[1], v[0]), 1, V), s = rp.p.s, c = strip(s, t); if (!c) return;
    while (rp.next <= t) { const q = strip(s, rp.next); if (q) rp.swept.push(q.pts); rp.next += 8000; }
    const rows = [...rp.swept, c.pts].map(r => r.map(P)); g.save(); g.fillStyle = s.color; g.globalAlpha = .12; g.beginPath();
    for (let i = 1; i < rows.length; i++) for (let k = 1; k < 13; k++) { const q = [rows[i - 1][k - 1], rows[i - 1][k], rows[i][k], rows[i][k - 1]]; if (q.every(v => v.seen)) { g.moveTo(q[0].x, q[0].y); for (let m = 1; m < 4; m++) g.lineTo(q[m].x, q[m].y); g.closePath(); } }
    g.fill(); g.globalAlpha = 1;
    // The real photo, laid on the globe and uncovered only where the strip has passed
    if (rp.img) { g.clip(); const M = app.lite() ? 9 : 20, [x0, y0, x1, y1] = rp.bb.split(',').map(Number), iw = rp.img.width / M, ih = rp.img.height / M, G = []; for (let j = 0; j <= M; j++) for (let i = 0; i <= M; i++) G.push(project((y1 - (y1 - y0) * j / M) * RAD, (x0 + (x1 - x0) * i / M) * RAD, 1, V));
      for (let j = 0; j < M; j++) for (let i = 0; i < M; i++) { const A = G[j * (M + 1) + i], B = G[j * (M + 1) + i + 1], C = G[(j + 1) * (M + 1) + i]; if (!A.seen || !B.seen || !C.seen) continue;
        g.setTransform(d * (B.x - A.x) / iw, d * (B.y - A.y) / iw, d * (C.x - A.x) / ih, d * (C.y - A.y) / ih, d * A.x, d * A.y); g.drawImage(rp.img, i * iw, j * ih + (j ? 0 : 2), iw, ih - (j ? 0 : 2), 0, 0, iw * 1.05, ih * 1.05); } }
    g.restore();
    const e = rows[rows.length - 1], o = at(s, t), q = project(o.la, o.lo, radius(o.h), V); g.strokeStyle = s.color; g.lineWidth = 2; g.beginPath(); let pen = false; for (const v of e) { if (!v.seen) { pen = false; continue; } pen ? g.lineTo(v.x, v.y) : g.moveTo(v.x, v.y); pen = true; } g.stroke();
    if (q.seen) { g.lineWidth = 1; g.globalAlpha = .6; for (const v of [e[0], e[12]]) if (v.seen) { g.beginPath(); g.moveTo(q.x, q.y); g.lineTo(v.x, v.y); g.stroke(); } g.globalAlpha = 1; }
  }
  const PRE = 210, POST = 100, RUN = 11000;                // seconds shown before and after the photo; milliseconds the replay takes
  async function replay(r, btn) { const me = token, p = r.pass; btn.disabled = true; btn.textContent = 'Loading'; const big = SWATH[p.s.name] > 5, bb = box(spot.la, spot.lo, big ? 15 : 6), im = new Image(); im.crossOrigin = 'anonymous'; const strip = !r.x || await covered(r.layer, box(spot.la, spot.lo, .5), r.time).catch(() => 0) > .1; if (me !== token) return; im.src = !strip ? picture(r.x, bb, app.lite() ? 700 : 1400, 'png') : shot(r.layer, bb, r.time, (big ? 1024 : 1400) / (app.lite() ? 2 : 1)); await Promise.race([im.decode().catch(() => {}), new Promise(k => setTimeout(k, 9000))]);
    btn.disabled = false; btn.textContent = 'Replay the pass'; if (me !== token || !app.active()) return; ahead = 0; slider.value = 0; setFF(false);
    rp = { p, bb, img: im.complete && im.naturalWidth ? im : null, t0: performance.now(), T: p.t - PRE * 1000, next: p.t - PRE * 1000, swept: [] }; document.body.classList.add('replay'); app.look(spot.la, spot.lo, big ? 2.4 : 4.5); app.relayout(); shownAt = 0; app.wake(); }
  function stopReplay() { if (!rp) return; rp = null; for (const s of sats) s.next = 0; document.body.classList.remove('replay'); if (spot) app.look(spot.la, spot.lo, 1); app.relayout(); shownAt = 0; app.wake(); }
  $('stop').onclick = stopReplay;
  const nearest = (x, y, d = 24) => { let best = null; for (const s of sats) if (s.xy && visible(s)) { const k = Math.hypot(s.xy.x - x, s.xy.y - y); if (k < d) { d = k; best = s; } } return best; };

  /* ---------- clock ---------- */
  const slider = $('ahead'), setFF = v => { ff = v; $('ff').textContent = v ? 'Pause' : ahead ? 'Back to now' : 'Fast-forward'; };
  slider.oninput = () => { ahead = +slider.value; setFF(false); app.wake(); };
  $('ff').onclick = () => { if (ff) setFF(false); else if (ahead) { ahead = 0; slider.value = 0; setFF(false); } else setFF(true); app.wake(); };
  function clock() { const d = new Date(now()); $('sdate').textContent = `${dayName(d)} ${d.getUTCFullYear()}`; $('shour').textContent = `${hm(d)}:${pad(d.getUTCSeconds())} UTC${rp ? '' : ahead ? ` (+${Math.floor(ahead / 60)}:${pad(Math.floor(ahead % 60))})` : ''}`; $('dot').className = ahead || rp ? 'off' : ''; if (rp) { const k = Math.round((rp.T - rp.p.t) / 1000); $('rtext').textContent = `Replay: ${rp.p.s.name}, ${k < 0 ? `photo in ${Math.floor(-k / 60)}:${pad(-k % 60)}` : 'photo taken'}`; }
    const age = (Date.now() / 1000 - j.fetched) / 86400; $('scredit').textContent = `Positions calculated from CelesTrak orbit data${age > 4 ? `, ${Math.round(age)} days old, so they may be off` : ''}. Daylight side: ${app.photo.day ? `${app.photo.who} photos of ${dayName(new Date(app.photo.day))}` : 'loading'}, NASA GIBS. Places: GeoNames.`; }

  /* ---------- cards ---------- */
  const card = $('card'), close = () => { stopReplay(); token++; card.hidden = true; sel = spot = path = null; app.wake(); };
  function open(title) { token++; card.replaceChildren(); const x = el('button', '×', 'x'); x.setAttribute('aria-label', 'Close'); x.onclick = close; card.append(x, el('h2', title)); card.hidden = false; card.scrollTop = 0; app.wake(); return token; }
  addEventListener('keydown', e => { if (e.key !== 'Escape' || card.hidden) return; if (rp) stopReplay(); else close(); });
  function pickSat(s) { sel = s; spot = path = null; open(s.name); const geo = s.omm.MEAN_MOTION < 2; card.append(el('p', s.does + '.')); const dl = el('dl'); s.dd = {};
    for (const [k, n] of [['h', 'Height'], ['v', 'Speed'], ['p', 'Above'], ['l', 'Below it'], ['o', 'One orbit']]) { s.dd[k] = el('dd'); dl.append(el('dt', n), s.dd[k]); } s.dd.o.textContent = geo ? 'one day, matching Earth' : Math.round(1440 / s.omm.MEAN_MOTION) + ' minutes'; card.append(dl);
    if (geo) card.append(el('p', 'It stays over one spot, much farther out than drawn here.'));
    const b = el('button', s.kind === 'photo' || geo ? 'Latest photo below it' : 'Latest photo of the ground below it'); b.style.cssText = 'margin-top:12px;min-height:40px;text-decoration:underline;text-underline-offset:4px'; b.onclick = () => { const p = at(s, now()); pickPlace(p.la / RAD, p.lo / RAD); }; card.append(b); facts(); }
  function facts() { if (!sel || card.hidden) return; const p = at(sel, now()); if (!p) return; sel.dd.h.textContent = Math.round(p.h).toLocaleString('en') + ' km'; sel.dd.v.textContent = Math.round(p.v * 3600).toLocaleString('en') + ' km/h'; sel.dd.p.textContent = coords(p.la / RAD, p.lo / RAD);
    const e = dot(vec(p.la, p.lo), sunV); sel.dd.l.textContent = e > .1 ? 'daylight' : e < -.1 ? 'night' : 'twilight'; }

  /* ---------- photos ---------- */
  const box = (la, lo, half) => { la = Math.max(-90 + half, Math.min(90 - half, la)); const w = Math.min(half / Math.max(Math.cos(la * RAD), .15), 90); lo = Math.max(-180 + w, Math.min(180 - w, lo)); return [lo - w, la - half, lo + w, la + half].map(v => v.toFixed(4)).join(','); };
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
    for (let back = 0; back < 5; back++) { const day = iso(Date.now() + lo * 24e4 - back * 864e5), c = await Promise.all(VIIRS.map(v => covered(v[1], bb, day).catch(() => 0))); if (me !== token) return; if (!(Math.max(...c) > .9)) continue; const t0 = Date.parse(day) - lo * 24e4, end = Math.min(t0 + 864e5, Date.now()), best = [];
      for (const i of [0, 1]) best[i] = c[i] > .9 ? (await passes([VIIRS[i][0]], la, lo, t0, end, 9, me)).sort((x, y) => x.d - y.d)[0] : null; if (me !== token) return;
      const rank = i => c[i] > .9 ? best[i]?.t ?? 1 : 0, k = rank(1) > rank(0) ? 1 : 0, p = best[k];   // the newer of the two satellites
      return { layer: VIIRS[k][1], bb, time: day, pass: p, at: p?.t, who: VIIRS[k][0], when: p ? `${dayName(new Date(p.t))}, about ${hm(new Date(p.t))} UTC` : dayName(new Date(Date.parse(day))), note: 'About 550 km across. Clouds can hide the ground.' }; }
    return { none: 'No daylight photo here in the last 5 days. Near the poles, winter is too dark.' }; }
  /* Sentinel-2 and Landsat photos from the sharp archive; scenes are timed at the start of their strip, a few minutes before or after the pass */
  const px = () => app.lite() ? 640 : 1000, lists = new Map(), scenes = (la, lo) => { const k = la + ',' + lo; if (!lists.has(k)) lists.set(k, recent(la, lo, Date.now() - 90 * 864e5, Date.now()).catch(e => { lists.delete(k); throw e; })); return lists.get(k); };
  const ofPass = (list, who, t) => list.find(x => x.who === who && t - x.t > -10 * 6e4 && t - x.t < 60 * 6e4);
  const credit = who => who.startsWith('Landsat') ? 'Landsat image courtesy of the U.S. Geological Survey.' : `Contains modified Copernicus Sentinel data ${new Date().getUTCFullYear()}.`;
  function sharpShot(la, lo, x, pass, extra = '') { const bb = kmBox(la, lo, HALF), t = pass?.t ?? x.t; return { key: x.id, x, layer: layerOf(x.who)[1], time: iso(x.t), url: picture(x, bb, px()), full: picture(x, bb, 1000, 'png'), thumb: picture(x, bb, 96), pass, at: t, who: x.who, when: aboutTime(t), note: `10 km across, ${x.who.startsWith('Landsat') ? 30 : 10} m detail. ${extra}${credit(x.who)}` }; }
  async function closeUp(la, lo, me) { let c = null; try { c = await newestClear(la, lo, await scenes(la, lo), () => me !== token); } catch (e) { console.warn(e); return softCloseUp(la, lo, me); } if (me !== token) return; if (!c) return softCloseUp(la, lo, me);
    const p = (await passes([c.x.who], la, lo, c.x.t - 15 * 6e4, c.x.t + 65 * 6e4, 3, me)).sort((a, b) => a.d - b.d)[0]; if (me !== token) return; const day = t => dayName(new Date(t));
    return sharpShot(la, lo, c.x, p, c.newest !== c.x ? `The newest, from ${day(c.newest.t)}, was cloudier. ` : c.clear < .7 ? 'Partly cloudy. ' : ''); }
  async function softCloseUp(la, lo, me) { const bb = box(la, lo, .1);
    for (let back = 0; back < 24; back += 4) { const jobs = []; for (let k = back; k < back + 4; k++) for (const h of HLS) jobs.push({ h, day: iso(Date.now() - k * 864e5) });
      const c = await Promise.all(jobs.map(x => covered(x.h[1], bb, x.day).catch(() => 0))); if (me !== token) return; const i = c.findIndex(v => v > .7);
      if (i >= 0) { const { h, day } = jobs[i], t0 = Date.parse(day), p = (await passes([h[0]], la, lo, t0, t0 + 864e5, 3, me)).sort((a, b) => a.d - b.d)[0]; return { layer: h[1], bb, time: day, pass: p, at: p?.t, who: p ? p.s.name : h[0], when: p ? `${dayName(new Date(p.t))}, about ${hm(new Date(p.t))} UTC` : dayName(new Date(t0)), note: 'About 22 km across, 30 m detail. Clouds can hide the ground.' }; } }
    return { none: 'No close-up here in the last 24 days. These satellites mostly photograph land.' }; }
  /* Meteosat, from this site's own small cache of EUMETSAT's pictures: 30 degree tiles, joined here */
  async function meteosat(la, lo, me, id, who, note) { const { frames } = await fetch('/api/meteosat/' + id).then(r => r.json()), n = 640, T = 30, half = 6, w = half / Math.cos(la * RAD), W = lo - w, N = la + half;
    for (const t of frames || []) { const c = Object.assign(document.createElement('canvas'), { width: n, height: n }), g = c.getContext('2d'), jobs = []; let bad = false;
      for (let x = Math.floor(W / T); x * T < lo + w; x++) for (let y = Math.floor((la - half) / T); y * T < N; y++) jobs.push(fetch(`/api/meteosat/${id}/${t}/${x}/${y}`).then(async r => { if (!r.ok) { bad = true; return; } const b = await createImageBitmap(await r.blob()), sx = n / (2 * w), sy = n / (2 * half); g.drawImage(b, (x * T - W) * sx, (N - (y + 1) * T) * sy, T * sx + .5, T * sy + .5); b.close(); }).catch(() => { bad = true; }));
      await Promise.all(jobs); if (me !== token) return null; if (bad) continue; const a = g.getImageData(0, 0, n, n).data; let lit = 0; for (let i = 0; i < a.length; i += 64) if (a[i] + a[i + 1] + a[i + 2] > 24) lit++; if (lit / (a.length / 64) < .5) continue;
      const url = c.toDataURL('image/jpeg', .9), d = new Date(t), min = Math.round((Date.now() - t) / 6e4); return { key: id + t, url, full: url, file: `meteosat-${iso(t)}.jpg`, at: t, who, when: `${dayName(d)} ${hm(d)} UTC, ${min < 90 ? min + ' minutes' : Math.round(min / 60) + ' hours'} ago`, note: `About 1,300 km across. ${note}Contains modified EUMETSAT Meteosat data ${d.getUTCFullYear()}.` }; }
    return null; }
  async function weather(la, lo, me) { const q = vec(la * RAD, lo * RAD), bb = box(la, lo, 6), day = dot(q, sunAt(Date.now() - 6e6)) > .15;
    const opts = [['GOES-19', 'GOES-East_ABI_GeoColor', '1km', -75.2], ['GOES-18', 'GOES-West_ABI_GeoColor', '1km', -137], day ? ['Himawari-9', 'Himawari_AHI_Band3_Red_Visible_1km', '1km', 140.7] : ['Himawari-9', 'Himawari_AHI_Band13_Clean_Infrared', '2km', 140.7]].map(o => [...o, Math.acos(dot(q, vec(0, o[3] * RAD))) / RAD]).concat(Math.abs(la) < 62 ? [['Meteosat-12', 'm12', '', 0], ['Meteosat-9', 'm9', '', 45.5]].map(o => [...o, Math.acos(dot(q, vec(0, o[3] * RAD))) / RAD]) : []).filter(o => o[4] < 66).sort((a, b) => a[4] - b[4]);
    for (const o of opts) {
      if (!o[2]) { const sunny = dot(q, sunAt(Date.now() - 45 * 6e4)) > .17, r = await (o[1] === 'm12' ? meteosat(la, lo, me, 'm12', o[0], 'At night the city lights are a fixed map, not live. ') : sunny ? meteosat(la, lo, me, 'm9', o[0], 'Ice clouds look bluish. ') : meteosat(la, lo, me, 'm9ir', o[0], 'Heat image, because it is night there. ')).catch(() => null); if (me !== token) return; if (r) return r; continue; }
      const z = t => new Date(t).toISOString().slice(0, 19) + 'Z', x = await fetch(`https://gibs.earthdata.nasa.gov/wmts/epsg4326/best/1.0.0/${o[1]}/default/${o[2]}/all/${z(Date.now() - 864e5)}--${z(Date.now())}.xml`).then(r => r.text()).catch(() => ''); if (me !== token) return;
      const ts = (x.match(/\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ/g) || []).sort(), last = Date.parse(ts[ts.length - 1]); if (!last) continue;
      // The newest listed images can still be empty, so step back to the newest one that holds a picture
      let t = null; for (let k = 0; k < 18 && !t; k += 6) { const tt = [0, 1, 2, 3, 4, 5].map(i => z(last - (k + i) * 6e5)), c = await Promise.all(tt.map(v => covered(o[1], bb, v).catch(() => 0))); if (me !== token) return; t = tt[c.findIndex(v => v > .5)]; } if (!t) continue; const min = Math.round((Date.now() - Date.parse(t)) / 6e4);
      return { layer: o[1], bb, time: t, at: Date.parse(t), who: o[0], when: `${dayName(new Date(t))} ${t.slice(11, 16)} UTC, ${min < 90 ? min + ' minutes' : Math.round(min / 60) + ' hours'} ago`, note: 'About 1,300 km across.' + (/Infrared/.test(o[1]) ? ' Heat image, because it is night there.' : /GeoColor/.test(o[1]) ? ' At night the city lights are a fixed map, not live.' : '') }; }
    return { none: opts.length ? 'No weather image is ready for this place right now. Try again later.' : 'No weather satellite sees this place well. They sit over the equator, too low in the sky near the poles.' }; }

  /* A photo record for one known pass */
  const layerOf = n => VIIRS.find(v => v[0] === n) || HLS.find(v => n.startsWith(v[0]));
  const aboutTime = t => `${dayName(new Date(t))}, about ${hm(new Date(t))} UTC`;
  function passShot(la, lo, who, t, pass) { const L = layerOf(who), v = VIIRS.includes(L); return { layer: L[1], bb: box(la, lo, v ? 2.5 : .1), time: iso(v ? t + lo * 24e4 : t), pass, at: pass?.t, who, when: pass ? aboutTime(t) : dayName(new Date(t)), note: v ? 'About 550 km across. Clouds can hide the ground.' : 'About 22 km across, 30 m detail. Clouds can hide the ground.' }; }
  // NASA files a daily VIIRS picture under the local solar day on the ground (checked over Hawaii); the 30 m layers use the UTC day.
  const same = (a, b) => a && b && (a.key || a.layer + a.time) === (b.key || b.layer + b.time);
  const src = r => r.url || shot(r.layer, r.bb, r.time, 640);

  async function pickPlace(la, lo, name, want) { sel = null; path = null; stopReplay(); spot = { la, lo }; const me = open(name || coords(la, lo)), cache = {}; let turn = 0, shown = null, week = [];
    const tabs = el('div', null, 'tabs'), pic = el('div', null, 'shot'), step = el('div', null, 'step'), cap = el('p'), note = el('p', null, 'fine'), acts = el('div', null, 'acts'), air = el('div', null, 'air'); card.append(tabs, pic, step, cap, note, acts, air);
    const mark = b => [...tabs.children].forEach(x => x.setAttribute('aria-pressed', x === b)), wait = () => { const n = ++turn; shown = null; pic.replaceChildren(el('span', 'Looking for the newest photo')); cap.textContent = note.textContent = ''; acts.replaceChildren(); air.replaceChildren(); steps(); return n; };
    function steps() { const k = week.findIndex(w => same(w.r, shown)); step.replaceChildren(); for (const w of week) w.row.firstChild.setAttribute('aria-current', same(w.r, shown)); if (week.length < 2 || k < 0) return;
      const mk = (txt, i) => { const b = el('button', txt); b.disabled = !week[i]; b.onclick = () => choose(i); return b; }; step.append(mk('Newer', k - 1), el('span', `${k + 1} of ${week.length}`), mk('Older', k + 1)); }
    const choose = i => { if (!week[i]) return; mark(null); wait(); show(week[i].r); };
    function show(r) { const n = turn; if (r.none) { pic.replaceChildren(el('span', r.none)); return; } shown = r; steps();
      const im = new Image(); im.draggable = false; im.alt = `Satellite photo of ${name || coords(la, lo)}`; const put = e => { if (n === turn && me === token) pic.replaceChildren(e); }; pic.replaceChildren(el('span', 'Loading the photo')); im.onload = () => put(im); im.onerror = () => put(el('span', 'The photo did not load. Try again in a moment.')); im.src = src(r);
      cap.textContent = `${r.who}, ${r.when}`; note.textContent = r.note;
      if (r.pass) { const b = el('button', 'Replay the pass'); b.onclick = () => replay(r, b); acts.append(b); }
      const sh = el('button', 'Share'); sh.onclick = () => share(r, sh); const a = el('a', 'Open full size'); a.href = r.full || shot(r.layer, r.bb, r.time, 2048).replace('image/png', 'image/jpeg'); if (r.file) { a.textContent = 'Save picture'; a.download = r.file; } a.target = '_blank'; a.rel = 'noopener'; acts.append(sh, a);
      if (r.at) airFor(r, n); }
    async function airFor(r, n) { const h = el('h3', 'The air at that moment'), p = el('p', 'Reading the air data'); air.replaceChildren(h, p); let d; try { d = await app.air(la, lo, r.at); } catch { d = { none: 'The air data did not load.' }; } if (n !== turn || me !== token) return; if (d.none) { p.textContent = d.none; return; }
      const best = d.rows.filter(x => x.group === 'aerosol').sort((x, y) => y.pct - x.pct)[0], rain = d.rows.find(x => x.id === 'rain'), say = [];
      say.push(best.pct >= 90 ? `${best.name} was high here: above ${best.pct}% of the globe.` : 'Nothing in the air stood out here.'); if (rain?.v >= .1) say.push('It was raining or snowing.'); p.textContent = say.join(' ');
      const dl = el('dl'); for (const x of d.rows) dl.append(el('dt', x.name), el('dd', x.text)); const m = el('details'); m.append(el('summary', 'All readings'), dl, el('p', `NASA GEOS-FP model, ${dayName(d.time)} ${hm(d.time)} UTC, for the area around this point.`, 'fine')); air.append(m); }
    async function share(r, b) { const url = `${location.origin}/#satellites/${la.toFixed(2)},${lo.toFixed(2)}` + (r.lapse ? '/timelapse' : r.pass ? `/${r.who.replace(/ /g, '_')}/${new Date(r.at).toISOString().slice(0, 16)}Z` : ''), title = `${name || coords(la, lo)} from space${r.lapse ? ', year by year' : r.pass ? `, ${r.who}, ${r.when}` : ''}`;
      if (navigator.share) { try { await navigator.share({ title, url }); return; } catch (e) { if (e.name === 'AbortError') return; } }
      try { await navigator.clipboard.writeText(url); b.textContent = 'Link copied'; setTimeout(() => { b.textContent = 'Share'; }, 2500); } catch { const i = el('input'); i.readOnly = true; i.value = url; i.setAttribute('aria-label', 'Link to share'); acts.append(i); i.select(); } }
    /* One clear photo a year, played as a loop */
    async function lapse(b) { mark(b); const n = wait(), dead = () => n !== turn || me !== token, msg = el('span', 'Searching ten years of photos'); pic.replaceChildren(msg); let list;
      try { list = await (cache[3] ??= years(la, lo, (d, all) => { if (!dead()) msg.textContent = `Finding a clear photo for each year: ${d} of ${all}`; }, () => me !== token)); } catch (e) { console.warn(e); delete cache[3]; if (!dead()) pic.replaceChildren(el('span', 'The photo archive did not answer. Try again in a moment.')); return; } if (dead()) return;
      if (list.length < 3) { pic.replaceChildren(el('span', 'Not enough clear photos here for a time-lapse.')); return; }
      msg.textContent = 'Loading the photos'; const bb = kmBox(la, lo, HALF), got = await Promise.all(list.map(async x => { const im = new Image(); im.draggable = false; im.alt = `${name || coords(la, lo)} in ${new Date(x.t).getUTCFullYear()}`; im.src = picture(x, bb, px()); try { await im.decode(); return { x, im }; } catch { return null; } })); if (dead()) return;
      const f = got.filter(Boolean); if (f.length < 3) { delete cache[3]; pic.replaceChildren(el('span', 'The photos did not load. Try again in a moment.')); return; }
      let k = 0, run = !matchMedia('(prefers-reduced-motion:reduce)').matches; const btn = el('button'), bar = el('input'), yr = el('span', null, 'year'); bar.type = 'range'; bar.min = 0; bar.max = f.length - 1; bar.step = 1; bar.setAttribute('aria-label', 'Year'); step.replaceChildren(btn, bar); pic.replaceChildren(...f.map(v => v.im), yr);
      const put = i => { k = i; f.forEach((v, j) => { v.im.style.opacity = +(j === i); v.im.setAttribute('aria-hidden', j !== i); }); const d = new Date(f[i].x.t); yr.textContent = d.getUTCFullYear(); bar.value = i; bar.setAttribute('aria-valuetext', yr.textContent); cap.textContent = `${f[i].x.who}, ${dayName(d)} ${d.getUTCFullYear()}`; }, set = v => { run = v; btn.textContent = v ? 'Pause' : 'Play'; };
      btn.onclick = () => set(!run); bar.oninput = () => { set(false); put(+bar.value); }; put(0); set(run); note.textContent = `10 km across, 10 m detail, one clear photo a year from the same orbit. Seasons can differ. Contains modified Copernicus Sentinel data ${new Date(f[0].x.t).getUTCFullYear()}-${new Date(f[f.length - 1].x.t).getUTCFullYear()}.`;
      const sh = el('button', 'Share'); sh.onclick = () => share({ lapse: true }, sh); acts.append(sh); let held = 0; const go = setInterval(() => { if (dead()) return clearInterval(go); if (!run || document.hidden) return; if (k === f.length - 1 && held++ < 2) return; held = 0; put((k + 1) % f.length); }, 850); }
    async function tab(i, b) { if (i === 3) return lapse(b); mark(b); const n = wait(); let r; try { r = await (cache[i] ??= [wide, closeUp, weather][i](la, lo, me)); } catch (e) { delete cache[i]; r = { none: 'The photo service did not answer. Try again in a moment.' }; } if (me !== token || n !== turn || !r) return; show(r); }
    ['Latest', 'Close-up', 'Weather', 'Time-lapse'].forEach((n, i) => { const b = el('button', n); b.onclick = () => tab(i, b); tabs.append(b); });
    if (want) { mark(null); wait(); const n = turn, t = want.pass?.t ?? want.t; if (want.lapse) tab(3, tabs.children[3]); else if (want.who.startsWith('NOAA')) show(passShot(la, lo, want.who, t, want.pass));
      else recent(la, lo, t - 65 * 6e4, t + 15 * 6e4).catch(() => []).then(l => { if (n !== turn || me !== token) return; const x = ofPass(l, want.who, t); show(x ? sharpShot(la, lo, x, want.pass) : passShot(la, lo, want.who, t, want.pass)); }); } else tab(0, tabs.children[0]);
    let sx = null; pic.onpointerdown = e => { sx = [e.clientX, e.clientY]; }; pic.onpointerup = e => { const k = week.findIndex(w => same(w.r, shown)); if (sx && k >= 0) { const dx = e.clientX - sx[0]; if (Math.abs(dx) > 40 && Math.abs(dx) > Math.abs(e.clientY - sx[1])) choose(k + (dx < 0 ? 1 : -1)); } sx = null; }; pic.onpointercancel = () => { sx = null; };

    const t = Date.now(), ul = el('ul'), h7 = el('h3', 'Photographed in the last 7 days'), u7 = el('ul', null, 'week'), n7 = el('p', 'Checking each pass', 'fine'); const h = el('h3', 'Next daylight passes'); ul.append(el('li', 'Calculating')); card.append(h7, u7, n7, h, ul);
    const past = await passes(['NOAA-2', 'Landsat', 'Sentinel-2'], la, lo, t - 7 * 864e5, t, 40, me); if (me !== token) return;
    const one = new Map(); for (const p of past) { const k = p.s.name + passShot(la, lo, p.s.name, p.t, p).time, o = one.get(k); if (!o || p.d < o.d) one.set(k, p); }          // NASA keeps one picture per satellite and day
    const arch = await scenes(la, lo).catch(() => []); if (me !== token) return;
    const all7 = [...one.values()].sort((x, y) => y.t - x.t).map(p => { const x = ofPass(arch, p.s.name, p.t); return x ? sharpShot(la, lo, x, p) : passShot(la, lo, p.s.name, p.t, p); }), ok = []; let none = 0;
    await Promise.all([0, 1, 2, 3].map(async w => { for (let i = w; i < all7.length; i += 4) { const w7 = all7[i]; if (w7.x) { const m = await clarity(w7.x, la, lo).catch(() => null); ok[i] = m?.data > .6; w7.tag = m && m.clear < .4 ? ', cloudy' : ''; } else ok[i] = await covered(w7.layer, w7.bb, w7.time).catch(() => 0) > .6; if (me !== token) return; } })); if (me !== token) return;
    week = all7.filter((r, i) => ok[i] || (none++, false)).map(r => { const row = el('li'), b = el('button'), im = new Image(); im.src = r.thumb || shot(r.layer, r.bb, r.time, 48); im.alt = ''; b.append(im, el('span', r.who + (r.tag || '')), el('span', `${dayName(new Date(r.at))} ${hm(new Date(r.at))} UTC`)); row.append(b); u7.append(row); return { r, row }; });
    week.forEach((w, i) => { w.row.firstChild.onclick = () => { choose(i); card.scrollTo({ top: 0, behavior: 'smooth' }); }; }); steps();
    n7.textContent = (week.length ? '' : 'No photos yet. ') + (none ? `${none} more daylight ${none === 1 ? 'pass has' : 'passes have'} no photo here yet.` : week.length ? 'Times are estimated from the orbits.' : 'No daylight passes either.');
    const a = await passes(['NOAA-2'], la, lo, t, t + 1.5 * 864e5, 2, me); if (me !== token) return; const list = p => ul.replaceChildren(...p.sort((x, y) => x.t - y.t).map(x => { const l = el('li', x.s.name), d = new Date(x.t); l.append(el('span', `${dayName(d)} ${hm(d)} UTC`)); return l; })); list(a.slice(0, 2));
    const c = await passes(['Landsat', 'Sentinel-2'], la, lo, t, t + 7 * 864e5, 1, me); if (me !== token) return; const all = [...a.slice(0, 2), ...c.slice(0, 3)]; if (all.length) list(all); else ul.replaceChildren(el('li', 'None in the next few days')); }

  /* Opens a shared link: lat,lon / satellite / time */
  async function openLink([pos, who, time]) { const [la, lo] = (pos || '').split(',').map(Number); if (!pos || !(Math.abs(la) <= 90) || !(Math.abs(lo) <= 180)) return;
    const n = (who || '').replace(/_/g, ' '), t = Date.parse(time), good = SWATH[n] && t > Date.UTC(2024, 0) && t < Date.now() + 6e5, name = (await loadCities()).find(c => c[1] === la && c[2] === lo)?.[0]; app.look(la, lo);
    let want = who === 'timelapse' ? { lapse: true } : null; if (good) { const me = ++token, p = (await passes([n], la, lo, t - 18e5, t + 18e5, 9, me)).sort((a, b) => Math.abs(a.t - t) - Math.abs(b.t - t))[0]; if (me !== token) return; want = { who: n, t, pass: p }; } pickPlace(la, lo, name, want); }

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
    show(v) { if (!v) { close(); setFF(false); } else { stopReplay(); if (sel && !visible(sel)) close(); clock(); } drawn = 0; },
    sun: () => sunV, day: () => rp ? .1 : 1, near: (x, y) => rp ? null : nearest(x, y),
    open: openLink,
    tap(x, y) { if (rp) return; const s = nearest(x, y); if (s) return pickSat(s); const p = app.pickLL(x, y); if (p) pickPlace(p[0], p[1]); else if (!card.hidden) close(); },
    /* Called every animation frame; returns true when the globe itself needs redrawing */
    frame(t, dt, moved) { if (ff) { ahead = Math.min(180, ahead + dt); slider.value = ahead; if (ahead >= 180) setFF(false); }
      if (rp) { const u = (performance.now() - rp.t0) / RUN; if (u > 1.25) { stopReplay(); return true; } rp.T = rp.p.t + (Math.min(u, 1) * (PRE + POST) - PRE) * 1000; }
      let need = false; if (t - shownAt > 250) { shownAt = t; clock(); sunV = sunAt(now()); facts(); need = ff || !!rp; }
      if (moved || ff || rp || t - drawn > 100) { drawn = t; draw(); } return need; },
    debug: { sats, at, passes: (n, a, o, x, y) => passes(n, a, o, x, y, 9, token) },
  };
}
