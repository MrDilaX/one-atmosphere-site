const $ = id => document.getElementById(id), gl = $('gl').getContext('webgl2', { antialias: false, alpha: false, powerPreference: 'high-performance' });
const fail = m => { $('fail').textContent = m; $('fail').hidden = false; throw Error(m); };
if (!gl) fail('This globe needs WebGL 2, which this browser does not provide.');
const get = async u => { const r = await fetch(u); if (!r.ok) throw Error(u + ' ' + r.status); return r; };
const [LAYERS, TIMES] = await Promise.all(['/layers.json', '/data/times.json'].map(u => get(u).then(r => r.json()))).catch(() => fail('The aerosol data could not be loaded. Reload to try again.'));
const N = LAYERS.length, NT = TIMES.length, SLOTS = 6, TOP = 1.5, DIST = 7, RAD = Math.PI / 180;
const when = TIMES.map(s => new Date(`${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)}T${s.slice(9, 11)}:${s.slice(11)}:00Z`));

/* ---------- quality tier: 'lo' = quarter-size data, simpler shader, 30 fps ---------- */
const params = new URLSearchParams(location.search), forced = ['lo', 'hi'].includes(params.get('q')) ? params.get('q') : null;
let tier = forced || (navigator.connection?.saveData || navigator.deviceMemory <= 3 || gl.getParameter(gl.MAX_TEXTURE_SIZE) < 8192 ? 'lo' : 'hi');
let GW, GH; const setGrid = () => { [GW, GH] = tier === 'lo' ? [576, 361] : [1152, 721]; }; setGrid();

/* ---------- colour ramps: interpolated in OKLab, square-root scale ---------- */
const hex = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16) / 255);
const toLin = c => c <= .04045 ? c / 12.92 : ((c + .055) / 1.055) ** 2.4, toS = c => (c = Math.min(1, Math.max(0, c)), c <= .0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - .055);
const lab = h => { const [r, g, b] = hex(h).map(toLin), l = Math.cbrt(.4122214708 * r + .5363325363 * g + .0514459929 * b), m = Math.cbrt(.2119034982 * r + .6806995451 * g + .1073969566 * b), s = Math.cbrt(.0883024619 * r + .2817188376 * g + .6299787005 * b);
  return [.2104542553 * l + .793617785 * m - .0040720468 * s, 1.9779984951 * l - 2.428592205 * m + .4505937099 * s, .0259040371 * l + .7827717662 * m - .808675766 * s]; };
const unlab = ([L, a, b]) => { const l = (L + .3963377774 * a + .2158037573 * b) ** 3, m = (L - .1055613458 * a - .0638541728 * b) ** 3, s = (L - .0894841775 * a - 1.291485548 * b) ** 3;
  return [4.0767416621 * l - 3.3077115913 * m + .2309699292 * s, -1.2684380046 * l + 2.6097574011 * m - .3413193965 * s, -.0041960863 * l - .7034186147 * m + 1.707614701 * s].map(toS); };
const lut = new Uint8Array(256 * N * 4);
LAYERS.forEach((L, j) => { const st = L.stops.map(([p, h]) => [p, lab(h)]);
  for (let i = 0; i < 256; i++) { const s = i / 255; let k = 0; while (k < st.length - 2 && s > st[k + 1][0]) k++;
    const f = (s - st[k][0]) / (st[k + 1][0] - st[k][0]), c = unlab(st[k][1].map((v, q) => v + (st[k + 1][1][q] - v) * f));
    lut.set([...c.map(v => Math.round(v * 255)), Math.round(255 * .93 * (1 - (1 - Math.max(0, (s - L.fade) / (1 - L.fade))) ** 1.75))], (j * 256 + i) * 4); } });
const over = (j, i) => [4, 6, 17].map((o, k) => { const a = lut[(j * 256 + i) * 4 + 3] / 255; return Math.round(o * (1 - a) + lut[(j * 256 + i) * 4 + k] * a); });

/* ---------- shader ---------- */
const FS = `#version 300 es
precision highp float; precision highp sampler2DArray;
uniform vec2 C; uniform float R, lat0, lon0, tmix; uniform vec3 rim;
uniform float w[${N}], pw[${N}]; uniform vec2 slot[${N}]; uniform int fine; uniform float nightOn; uniform vec2 G;
uniform sampler2D night, lut, photo; uniform vec4 sun;   // sun.w: how much of the daylight photo to show
 uniform sampler2DArray data; out vec4 o;
float lin(vec2 p, float z){ return texture(data, vec3(p / G, z)).r; }
float cub(vec2 p, float z){                       // Catmull-Rom through the grid values, 9 taps
  vec2 c = floor(p - .5) + .5, f = p - c;
  vec2 a = f * (-.5 + f * (1. - .5 * f)), b = 1. + f * f * (-2.5 + 1.5 * f), d = f * (.5 + f * (2. - 1.5 * f)), e = f * f * (-.5 + .5 * f);
  vec2 m = b + d, pm = c + d / m, p0 = c - 1., p3 = c + 2.;
  return max(0., (lin(vec2(p0.x, p0.y), z) * a.x + lin(vec2(pm.x, p0.y), z) * m.x + lin(vec2(p3.x, p0.y), z) * e.x) * a.y
    + (lin(vec2(p0.x, pm.y), z) * a.x + lin(pm, z) * m.x + lin(vec2(p3.x, pm.y), z) * e.x) * m.y
    + (lin(vec2(p0.x, p3.y), z) * a.x + lin(vec2(pm.x, p3.y), z) * m.x + lin(p3, z) * e.x) * e.y);
}
float edge(vec2 p, vec2 m, float z){              // near the limb a pixel spans several cells: average along it
  if (fine < 0) return (lin(p - m * .3, z) + lin(p + m * .3, z)) * .5;
  float s = 0.; for (int k = -3; k <= 3; k++) s += lin(p + m * float(k) / 7., z); return s / 7.;
}
float samp(vec2 p, vec2 m, float mu, float z){ return mu < .45 ? edge(p, m, z) : fine == 1 ? cub(p, z) : lin(p, z); }
float hash(vec2 p){ return fract(52.9829189 * fract(dot(p, vec2(.06711056, .00583715)))); }
void main(){
  vec2 q = (gl_FragCoord.xy - C) / R; float r = length(q), px = 1. / R;
  float F = sqrt(${DIST * DIST - 1}.);
  float h = max(r - 1., 0.), e = .52 * exp(-h / .005) + .10 * exp(-h / .024);
  vec3 air = r < 1.35 ? rim * e : vec3(0.);
  vec2 qs = q * min(1., .99995 / max(r, 1e-6));    // clamp so derivatives stay finite at the limb
  vec3 d = normalize(vec3(qs, -F)); float b = ${DIST}. * d.z, t = -b - sqrt(max(b * b - ${DIST * DIST - 1}., 0.));
  vec3 P = vec3(0, 0, ${DIST}.) + t * d; float mu = max(-dot(P, d), 0.);
  float cl = cos(lat0), sl = sin(lat0), lat = asin(clamp(P.y * cl + P.z * sl, -1., 1.)), lon = lon0 + atan(P.x, P.z * cl - P.y * sl);
  vec2 uv = vec2(fract(lon / 6.2831853 + .5), .5 - lat / 3.14159265);
  float u2 = fract(uv.x + .5) - .5; vec2 dx = dFdx(uv), dy = dFdy(uv);
  float ax = dFdx(u2), ay = dFdy(u2); if (abs(ax) < abs(dx.x)) dx.x = ax; if (abs(ay) < abs(dy.x)) dy.x = ay;
  vec3 col = vec3(.016, .023, .066);
  if (r > 1.35) { o = vec4(0.); return; }
  if (r < 1. + px) {
    vec3 n = textureGrad(night, uv, dx, dy).rgb;
    float dark = clamp(1. - (n.r * 255. - 40.) / 60., 0., 1.); n.r *= 1. - .24 * dark; n.b *= 1. - .08 * dark;
    col = mix(col, n, nightOn) * 1.12 * (.55 + .45 * sqrt(mu));
    if (sun.w > 0.) {
      vec3 ph = textureGrad(photo, uv, dx, dy).rgb, nrm = vec3(cos(lat) * cos(lon), cos(lat) * sin(lon), sin(lat));
      float day = smoothstep(-.1, .14, dot(nrm, sun.xyz)) * smoothstep(.03, .09, max(ph.r, max(ph.g, ph.b)));
      col = mix(col, ph * .92 * (.62 + .38 * sqrt(mu)), day * sun.w);
    }
    vec2 g = vec2(uv.x * G.x + .5, uv.y * (G.y - 1.) + .5);
    vec2 mx = dx * G, my = dy * G, m = dot(mx, mx) > dot(my, my) ? mx : my; vec3 sum = vec3(0.); float wt = 0., clear = 1.;
    for (int i = 0; i < ${N}; i++) { if (w[i] < .002) continue;
      float a = samp(g, m, mu, slot[i].x), c = samp(g, m, mu, slot[i].y);
      a *= ${TOP}; c *= ${TOP};
      float s = pw[i] > 1.5 ? sqrt(mix(a * a, c * c, tmix)) : mix(a, c, tmix); s = min(s, 1.);   // time interpolation is linear in the physical value
      vec4 L = texture(lut, vec2((s * 255. + .5) / 256., (float(i) + .5) / ${N}.));
      float al = L.a * w[i]; sum += L.rgb * al * al; wt += al * al; clear *= 1. - al; }
    if (wt > 0.) col = mix(col, sum / wt, 1. - clear);
    col = mix(col, rim, .34 * pow(1. - mu, 5.));
  }
  o = vec4(mix(col, air, clamp((r - 1.) / px + .5, 0., 1.)) + (r < 1.3 ? (hash(gl_FragCoord.xy) - .5) / 255. : 0.), clamp(1.5 - (r - 1.) / px - 1., 0., 1.));   // the halo adds light over the stars
}`;
const sh = (t, s) => { const x = gl.createShader(t); gl.shaderSource(x, s); gl.compileShader(x); if (!gl.getShaderParameter(x, gl.COMPILE_STATUS)) fail('Shader error: ' + gl.getShaderInfoLog(x)); return x; };
const pr = gl.createProgram();
gl.attachShader(pr, sh(gl.VERTEX_SHADER, `#version 300 es
void main(){ gl_Position = vec4(vec2(gl_VertexID & 1, gl_VertexID >> 1) * 4. - 1., 0, 1); }`));
gl.attachShader(pr, sh(gl.FRAGMENT_SHADER, FS)); gl.linkProgram(pr); gl.useProgram(pr); const vao0 = gl.createVertexArray(); gl.bindVertexArray(vao0);
const U = n => gl.getUniformLocation(pr, n), u = Object.fromEntries(['C', 'R', 'lat0', 'lon0', 'tmix', 'rim', 'w', 'pw', 'slot', 'fine', 'G', 'nightOn', 'night', 'lut', 'data', 'photo', 'sun'].map(n => [n, U(n)]));
const par = (t, f, s, w) => { gl.texParameteri(t, gl.TEXTURE_MIN_FILTER, f); gl.texParameteri(t, gl.TEXTURE_MAG_FILTER, gl.LINEAR); gl.texParameteri(t, gl.TEXTURE_WRAP_S, s); gl.texParameteri(t, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE); };
gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
const tNight = gl.createTexture(), tLut = gl.createTexture(); let tData = null;
gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, tNight); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB8, 1, 1, 0, gl.RGB, gl.UNSIGNED_BYTE, new Uint8Array(3)); par(gl.TEXTURE_2D, gl.LINEAR, gl.REPEAT);
gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, tLut); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, 256, N, 0, gl.RGBA, gl.UNSIGNED_BYTE, lut); par(gl.TEXTURE_2D, gl.LINEAR, gl.CLAMP_TO_EDGE);
const allocData = () => { if (tData) gl.deleteTexture(tData); tData = gl.createTexture(); gl.activeTexture(gl.TEXTURE2); gl.bindTexture(gl.TEXTURE_2D_ARRAY, tData); gl.texStorage3D(gl.TEXTURE_2D_ARRAY, 1, gl.R8, GW, GH, N * SLOTS); par(gl.TEXTURE_2D_ARRAY, gl.LINEAR, gl.REPEAT); gl.uniform2f(u.G, GW, GH); };
allocData();
gl.uniform1fv(u.pw, LAYERS.map(L => L.power)); gl.uniform1i(u.night, 0); gl.uniform1i(u.lut, 1); gl.uniform1i(u.data, 2); gl.uniform1i(u.photo, 3);
let nightT = 0, photoT = 0; const photo = { day: null };
const tPhoto = gl.createTexture(); gl.activeTexture(gl.TEXTURE3); gl.bindTexture(gl.TEXTURE_2D, tPhoto); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB8, 1, 1, 0, gl.RGB, gl.UNSIGNED_BYTE, new Uint8Array(3)); par(gl.TEXTURE_2D, gl.LINEAR, gl.REPEAT);
// The newest whole-Earth daylight picture, taken by NOAA-20 or NOAA-21 and served by NASA GIBS.
// A day can lack an orbit for hours (a black slit), so a tiny preview of each is checked first.
const earth = (n, day, w) => get(`https://gibs.earthdata.nasa.gov/wms/epsg4326/best/wms.cgi?SERVICE=WMS&REQUEST=GetMap&VERSION=1.1.1&SRS=EPSG:4326&LAYERS=VIIRS_NOAA${n}_CorrectedReflectance_TrueColor&FORMAT=image/jpeg&WIDTH=${w}&HEIGHT=${w / 2}&BBOX=-180,-90,180,90&TIME=${day}`).then(r => r.blob()).then(b => createImageBitmap(b));
async function gap(n, day) {                                 // share of empty pixels between 50 N and 50 S
  const b = await earth(n, day, 360), c = document.createElement('canvas'); c.width = 360; c.height = 100; const g = c.getContext('2d'); g.drawImage(b, 0, -40); b.close();
  const a = g.getImageData(0, 0, 360, 100).data; let k = 0; for (let i = 0; i < a.length; i += 4) if (a[i] + a[i + 1] + a[i + 2] < 9) k++; return k / 36000;
}
async function loadPhoto() {
  if (photo.busy) return; photo.busy = true; const w = tier === 'lo' ? 2048 : 4096, seen = [];
  for (let back = 1; back < 4 && !seen.some(x => x.gap < .005); back++) { const day = new Date(Date.now() - back * 864e5).toISOString().slice(0, 10);
    for (const n of [20, 21]) { try { seen.push({ n, day, gap: await gap(n, day) }); } catch (e) { console.warn(e); } if (seen[seen.length - 1]?.gap < .005) break; } }
  for (const { n, day } of seen.sort((a, b) => a.gap - b.gap).slice(0, 3)) try {
    const b = await earth(n, day, w);
    gl.activeTexture(gl.TEXTURE3); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB8, gl.RGB, gl.UNSIGNED_BYTE, b); gl.generateMipmap(gl.TEXTURE_2D); par(gl.TEXTURE_2D, gl.LINEAR_MIPMAP_LINEAR, gl.REPEAT); b.close(); photo.day = day; photo.who = 'NOAA-' + n; photoT = performance.now(); dirty = true; return;
  } catch (e) { console.warn(e); }
  photo.busy = false;
}
{ const big = tier === 'hi' && gl.getParameter(gl.MAX_TEXTURE_SIZE) >= 8192 && Math.min(screen.width, screen.height) * devicePixelRatio > 1100 && !matchMedia('(pointer:coarse)').matches;
  get(`/night-${tier === 'lo' ? 2048 : big ? 8192 : 4096}.webp`).then(r => r.blob()).then(createImageBitmap).then(b => { gl.activeTexture(gl.TEXTURE0); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB8, gl.RGB, gl.UNSIGNED_BYTE, b); gl.generateMipmap(gl.TEXTURE_2D); par(gl.TEXTURE_2D, gl.LINEAR_MIPMAP_LINEAR, gl.REPEAT);
    const x = gl.getExtension('EXT_texture_filter_anisotropic'); if (x) gl.texParameterf(gl.TEXTURE_2D, x.TEXTURE_MAX_ANISOTROPY_EXT, tier === 'lo' ? 2 : 8); b.close(); nightT = performance.now(); dirty = true; }).catch(console.error); }

/* ---------- data streaming ---------- */
const blobs = new Map(), slots = Array.from({ length: N }, () => Array(SLOTS).fill(null)), pending = new Set();
const file = (j, i) => { const k = j * 1000 + i; if (!blobs.has(k)) { const p = get(`/data/${tier === 'lo' ? 'lo/' : ''}${LAYERS[j].id}/${TIMES[i]}.webp`).then(r => r.blob());
  if (blobs.size > (tier === 'lo' ? 60 : 400)) blobs.delete(blobs.keys().next().value); p.catch(() => blobs.delete(k)); blobs.set(k, p); } return blobs.get(k); };
const has = (j, i) => slots[j][i % SLOTS]?.i === i;
let want = 0;
const bitmap = b => createImageBitmap(b, { colorSpaceConversion: 'none', premultiplyAlpha: 'none' }).catch(() => createImageBitmap(b));   // older Safari rejects options
async function load(j, i) {
  const k = j * 1000 + i, t0 = tier; if (has(j, i) || pending.has(k)) return; pending.add(k);
  try { const b = await bitmap(await file(j, i));
    if (i < want || i > want + 4 || t0 !== tier) { b.close(); return; }      // no longer needed after a scrub
    const s = i % SLOTS; slots[j][s]?.b.close(); slots[j][s] = { i, b };
    gl.activeTexture(gl.TEXTURE2); gl.texSubImage3D(gl.TEXTURE_2D_ARRAY, 0, 0, 0, j * SLOTS + s, GW, GH, 1, gl.RED, gl.UNSIGNED_BYTE, b); dirty = true;
  } catch (e) { console.warn(e); await new Promise(r => setTimeout(r, 1500)); } finally { pending.delete(k); }
}

window.__info = () => [tier, scale.toFixed(2)].join('@');
function setTier(t) { tier = t; setGrid(); for (const row of slots) row.forEach((s, k) => { s?.b.close(); row[k] = null; }); blobs.clear(); allocData(); dirty = true; }

/* ---------- state ---------- */
let sel = 0, wCur = LAYERS.map((_, i) => +(i === 0)), T = 0, shown = { i: 0, f: 0 }, playing = !matchMedia('(prefers-reduced-motion:reduce)').matches, spinning = playing, dirty = true;
let lat = LAYERS[0].home[0] * RAD, lon = LAYERS[0].home[1] * RAD, zoom = 1, zoomT = 1, fly = null, vel = [0, 0], rim = [...LAYERS[0].rim];
const ALL = { id: 'all', group: 'aerosol', name: 'Together', role: 'The whole crowd', text: 'All six at once, each in its own colour. Where they mix, the one highest on its own scale leads.', home: [12, 40], spin: 4, accent: '#e8f0f6', rim: [.16, .46, 1] };
const SATS = [
  { id: 'satellites', kind: null, name: 'All satellites', role: 'The night shift', text: 'Real satellites, right where they are now. Tap one to meet it, or tap the ground for its latest photos.', accent: '#ffffff' },
  { id: 'photographers', kind: 'photo', name: 'Photographers', role: 'The ones taking pictures', text: 'They circle pole to pole while the Earth turns beneath, so each pass covers a new strip.', accent: '#ffd166' },
  { id: 'weather-watch', kind: 'weather', name: 'Weather watchers', role: 'The lookouts', text: 'Some hover over one spot and never look away. Others sweep past every hour and a half.', accent: '#6fd3ff' },
  { id: 'science', kind: 'science', name: 'Scientists', role: 'The specialists', text: 'Each one measures a single thing very well: ice, water, gases, soil, or the distant universe.', accent: '#b8f28a' },
  { id: 'stations', kind: 'crew', name: 'Space stations', role: 'The inhabited ones', text: 'People are living aboard these right now, crossing the globe in about 90 minutes.', accent: '#ff9ecb' },
].map(s => ({ ...s, group: 'sat', home: null, spin: 0, rim: [.16, .46, 1] }));
const ITEMS = [...LAYERS, ALL, ...SATS], isSat = () => sel > N;
const cur = () => ITEMS[sel], on = j => sel > N ? false : sel === N ? LAYERS[j].group === 'aerosol' : sel === j;
/* Every layer's value at one place and time, and how it ranks against the rest of the globe (area-weighted) */
async function airAt(la, lo, t) {
  let i = 0; for (let k = 1; k < NT; k++) if (Math.abs(when[k] - t) < Math.abs(when[i] - t)) i = k;
  if (Math.abs(when[i] - t) > 95 * 6e4) return { none: t > when[NT - 1] ? 'NASA has not released the air data for this moment yet.' : `Air data here starts on ${fmtDay(when[0])}, after this photo.` };
  const rows = await Promise.all(LAYERS.map(async L => { const b = await createImageBitmap(await get(`/data/lo/${L.id}/${TIMES[i]}.webp`).then(r => r.blob())), w = b.width, h = b.height, x = Object.assign(document.createElement('canvas'), { width: w, height: h }).getContext('2d', { willReadFrequently: true });
    x.drawImage(b, 0, 0); b.close(); const a = x.getImageData(0, 0, w, h).data, px = Math.round((lo + 180) / 360 * w) % w, py = Math.round((90 - la) / 180 * (h - 1)), g = a[(py * w + px) * 4 + 1]; let less = 0, all = 0;
    for (let y = 0; y < h; y++) { const c = Math.cos((90 - y / (h - 1) * 180) * RAD); let n = 0; for (let q = (y * w) * 4 + 1, e = q + w * 4; q < e; q += 4) if (a[q] < g) n++; less += n * c; all += w * c; }
    const v = L.min + (L.max - L.min) * (g / 255 * TOP) ** L.power; return { id: L.id, name: L.name, group: L.group, v, low: L.min && !g, text: `${L.min && !g ? 'under ' + L.min : v.toFixed(L.digits)}${L.unit && ' ' + L.unit}`, pct: Math.floor(less / all * 100) }; }));
  return { rows, time: when[i] };
}
let deep = location.hash.split('/').slice(1);              // a shared link: #satellites/lat,lon/satellite/time
addEventListener('hashchange', () => { const [id, ...d] = location.hash.slice(1).split('/'), i = ITEMS.findIndex(L => L.id === id); if (i < 0) return; if (sky && d.length) { pick(i); sky.open(d); } else { deep = d; pick(i); } });
let sky = null;                                            // satellites module, loaded the first time it is needed
const openSky = () => { loadPhoto(); import('/sats.js').then(m => m.start({ view: () => ({ x: V.x, y: V.y, r: R(), lat, lon }), pickLL, kinds: SATS, kind: () => cur().kind, active: isSat, photo, wake: () => { dirty = true; }, relayout: resize,
  air: airAt, lite: () => tier === 'lo',
  look: (a, o, z) => { if (z) zoomT = z;  let d = o * RAD - lon; d = Math.atan2(Math.sin(d), Math.cos(d)); fly = { t: 0, a: lat, b: clampLat(a * RAD), c: lon, d }; vel = [0, 0]; } })).then(s => { sky = s; sky.show(true); resize(); if (deep.length) sky.open(deep); deep = []; }).catch(e => { console.error(e); $('text').textContent = 'The satellite positions could not be loaded. Reload to try again.'; }); };
const fmtDay = d => d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' });

ITEMS.forEach((L, j) => { const b = document.createElement('button'); b.textContent = L.name; b.style.setProperty('--c', L.accent); b.onclick = () => pick(j); $('layers').append(b); });
const lastIn = { aerosol: 0, weather: LAYERS.findIndex(L => L.group === 'weather'), sat: N + 1 };      // each group reopens on the layer last seen
for (const [g, n] of [['aerosol', 'Aerosols'], ['weather', 'Weather and gases'], ['sat', 'Satellites']]) { const b = document.createElement('button'); b.textContent = n; b.dataset.g = g; b.onclick = () => { if (cur().group !== g) pick(lastIn[g]); }; $('groups').append(b); }
function pick(j, first) {
  sel = j; const L = cur(); lastIn[L.group] = j;
  [...$('groups').children].forEach(b => b.setAttribute('aria-pressed', b.dataset.g === L.group)); [...$('layers').children].forEach((b, i) => b.hidden = ITEMS[i].group !== L.group); document.documentElement.style.setProperty('--accent', L.accent);
  [...$('layers').children].forEach((b, i) => b.setAttribute('aria-pressed', i === j));
  if (!first) $('layers').children[j].scrollIntoView({ block: 'nearest', inline: 'center', behavior: 'smooth' });
  $('role').textContent = L.role; $('text').textContent = L.text;
  document.body.classList.toggle('sat', isSat()); if (sky) sky.show(isSat()); else if (isSat()) openSky();
  const all = j === N; $('scale').className = all ? 'all' : ''; $('ticks').replaceChildren();
  $('scaleName').textContent = all ? 'Optical depth, zero to the value shown' : L.label;
  if (all) LAYERS.forEach((l, q) => { if (l.group !== 'aerosol') return; const s = document.createElement('span'); s.textContent = `${l.name} ${l.max}+`; s.style.setProperty('--g', `linear-gradient(90deg,${[0, 64, 128, 192, 255].map(i => `rgb(${over(q, i)})`)})`); $('ticks').append(s); });
  else if (!isSat()) { const c = $('bar').getContext('2d'), im = c.createImageData(1024, 1); for (let x = 0; x < 1024; x++) im.data.set([...over(j, x >> 2), 255], x * 4); c.putImageData(im, 0, 0);
    L.ticks.forEach(v => { const s = document.createElement('span'); s.textContent = v === L.max ? v + '+' : v; if (v === L.max) s.className = 'end'; s.style.left = ((v - L.min) / (L.max - L.min)) ** (1 / L.power) * 100 + '%'; $('ticks').append(s); }); }
  if (!first && !L.home) { fly = null; vel = [0, 0]; }
  if (!first && L.home) { let dl = L.home[1] * RAD - lon; dl = Math.atan2(Math.sin(dl), Math.cos(dl)); fly = { t: 0, a: lat, b: L.home[0] * RAD, c: lon, d: dl }; vel = [0, 0]; zoomT = 1; spinning = playing; }
  history.replaceState(null, '', '#' + L.id); $('probe').hidden = true; mouse = null; dirty = true; if (!first) resize();
}
$('time').max = NT - 1;
for (let i = 0; i < 5; i++) { const s = document.createElement('span'); s.textContent = fmtDay(when[Math.round(i * (NT - 1) / 4)]); $('days').append(s); }
const setPlay = p => { playing = p; if (!p) spinning = false; $('play').className = p ? '' : 'paused'; $('play').setAttribute('aria-label', p ? 'Pause' : 'Play'); dirty = true; };
$('play').onclick = () => { setPlay(!playing); if (playing) { spinning = true; hold = 9; } };
$('time').oninput = e => { T = +e.target.value; setPlay(false); };
addEventListener('keydown', e => { if (e.code === 'Space' && !isSat() && !e.target.closest('button, input')) { e.preventDefault(); $('play').click(); }
  if (e.target === $('gl')) { const k = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] }[e.key]; if (k) { e.preventDefault(); spinning = false; fly = null; vel = [k[0] * .7, k[1] * .7]; dirty = true; }
    if (e.key === '+' || e.key === '=') zoomT = Math.min(5, zoomT * 1.25); if (e.key === '-') zoomT = Math.max(1, zoomT / 1.25); dirty = true; } });

/* ---------- view, picking ---------- */
let V = {}, scale = Math.min(devicePixelRatio || 1, tier === 'lo' ? 1.5 : 2), ceiling = scale, pace = [], raises = 0;
// Watch real frame times; trade sharpness for smoothness, then drop to the light tier.
function adapt(ms) {
  if (document.hidden || ms > 400) { pace = []; return; }
  if (pace.push(ms) < 24) return; const m = pace.sort((a, b) => a - b)[14]; pace = []; const lo = tier === 'lo', slow = lo ? 43 : 27, floor = lo ? .6 : 1;
  if (m > slow) { if (scale > floor) { ceiling = scale; scale = Math.max(floor, scale * Math.max(.6, Math.sqrt(slow / m))); raises++; resize(); } else if (!lo && !forced) { setTier('lo'); scale = Math.min(scale, 1); resize(); } }
  else if (m < slow * .7 && scale * 1.15 < ceiling && raises < 4) { scale *= 1.15; resize(); }
}
function resize() { const d = scale, W = innerWidth, H = innerHeight, c = $('gl'); c.width = Math.round(W * d); c.height = Math.round(H * d);
  const stack = W <= 820 || W <= H;
  if (stack) { const top = $(isSat() ? 'find' : 'about').getBoundingClientRect().bottom + 12, bot = $('foot').getBoundingClientRect().top - 12; V = { d, x: W / 2, y: (top + bot) / 2, r: Math.max(90, Math.min(W * .47, (bot - top) / 2)) }; if (isSat()) V.r = Math.max(80, Math.min(W * .4, (bot - top) / 2.45)); }
  else { const left = Math.min(390, W * .36); V = { d, r: Math.min(H * .455, (W - left) * .47), y: H / 2 }; V.x = Math.max(W / 2, left + V.r); }
  dirty = true; }
addEventListener('resize', resize);
const R = () => V.r * zoom;
function pickLL(x, y) { const q = [(x - V.x) / R(), (V.y - y) / R()], F = Math.sqrt(DIST * DIST - 1), n = Math.hypot(...q, F), d = [q[0] / n, q[1] / n, -F / n], b = DIST * d[2], k = b * b - DIST * DIST + 1; if (k < 0) return null;
  const t = -b - Math.sqrt(k), X = t * d[0], Y = t * d[1], Z = DIST + t * d[2];
  let o = lon + Math.atan2(X, Z * Math.cos(lat) - Y * Math.sin(lat)); o = Math.atan2(Math.sin(o), Math.cos(o)); return [Math.asin(Y * Math.cos(lat) + Z * Math.sin(lat)) / RAD, o / RAD]; }
const pc = Object.assign(document.createElement('canvas'), { width: 1, height: 1 }).getContext('2d', { willReadFrequently: true });
const at = (j, i, x, y) => { const s = slots[j][i % SLOTS]; if (s?.i !== i) return null; pc.drawImage(s.b, -x, -y); const L = LAYERS[j]; return L.min + (L.max - L.min) * (pc.getImageData(0, 0, 1, 1).data[1] / 255 * TOP) ** L.power; };
function value(j, la, lo) { const x = Math.round((lo + 180) / 360 * GW) % GW, y = Math.round((90 - la) / 180 * (GH - 1)), a = at(j, shown.i, x, y), b = at(j, Math.min(shown.i + 1, NT - 1), x, y); return a === null || b === null ? null : a + (b - a) * shown.f; }
let mouse = null;
function probe() { if (isSat()) { $('probe').hidden = true; if (mouse) $('gl').style.cursor = sky?.near(...mouse) ? 'pointer' : ''; return; }
  const p = $('probe'), g = mouse && pickLL(...mouse); if (!g) { p.hidden = true; return; }
  const [la, lo] = g, rows = LAYERS.map((L, j) => on(j) && [L, value(j, la, lo)]).filter(r => r && r[1] !== null).sort((a, b) => b[1] - a[1]).slice(0, 3); if (!rows.length) return;
  p.replaceChildren(); const pos = document.createElement('i'); pos.textContent = `${Math.abs(la).toFixed(1)}°${la < 0 ? 'S' : 'N'} ${Math.abs(lo).toFixed(1)}°${lo < 0 ? 'W' : 'E'}`; p.append(pos);
  for (const [L, v] of rows) { const r = document.createElement('div'); const cap = L.min + (L.max - L.min) * TOP ** L.power; r.textContent = `${L.name} ${v >= .995 * cap ? 'over ' + +cap.toFixed(2) : L.min && v <= L.min ? 'under ' + L.min : v.toFixed(L.digits)}${L.unit && ' ' + L.unit}`; r.style.color = L.accent; p.append(r); }
  p.hidden = false; const b = p.getBoundingClientRect(); p.style.left = Math.min(mouse[0] + 16, innerWidth - b.width - 8) + 'px'; p.style.top = Math.max(8, mouse[1] - b.height - 12) + 'px'; }
const pts = new Map(); let pinch = 0, last = 0;
$('gl').onpointerdown = e => { $('gl').setPointerCapture(e.pointerId); pts.set(e.pointerId, [e.clientX, e.clientY]); vel = [0, 0]; fly = null; pinch = 0; if (e.pointerType !== 'mouse') { mouse = [e.clientX, e.clientY]; probe(); } };
$('gl').onpointermove = e => { const p = pts.get(e.pointerId); if (!p) { mouse = [e.clientX, e.clientY]; probe(); return; }
  const dx = e.clientX - p[0], dy = e.clientY - p[1]; if (down && Math.hypot(e.clientX - down[0], e.clientY - down[1]) < 6) return; pts.set(e.pointerId, [e.clientX, e.clientY]); if (!dx && !dy) return; spinning = false; mouse = null; $('probe').hidden = true;
  if (pts.size === 2) { const [a, b] = [...pts.values()], D = Math.hypot(a[0] - b[0], a[1] - b[1]); if (pinch) zoom = zoomT = Math.min(5, Math.max(1, zoom * D / pinch)); pinch = D; }
  else { const dt = Math.max(e.timeStamp - last, 4) / 1000, k = 1 / R(); lon -= dx * k; lat = clampLat(lat + dy * k); vel = [-dx * k / dt * .5 + vel[0] * .5, dy * k / dt * .5 + vel[1] * .5]; }
  last = e.timeStamp; dirty = true; };
let down = null; addEventListener('pointerdown', e => { down = e.target === $('gl') && !pts.size ? [e.clientX, e.clientY, e.timeStamp] : null; }, true);
const up = e => { if (e.type === 'pointerup' && down && pts.size === 1 && isSat() && Math.hypot(e.clientX - down[0], e.clientY - down[1]) < 8 && e.timeStamp - down[2] < 600) sky?.tap(e.clientX, e.clientY);
  pts.delete(e.pointerId); pinch = 0; if (e.timeStamp - last > 80) vel = [0, 0]; };
$('gl').onpointerup = up; $('gl').onpointercancel = up; $('gl').onpointerleave = () => { mouse = null; $('probe').hidden = true; };
$('gl').addEventListener('wheel', e => { e.preventDefault(); zoomT = Math.min(5, Math.max(1, zoomT * Math.exp(-e.deltaY * (e.deltaMode ? .03 : .0015)))); dirty = true; }, { passive: false });
const clampLat = x => Math.min(1.45, Math.max(-1.45, x));

/* ---------- stars: the real sky (Hipparcos stars, Milky Way), drawn behind the globe ---------- */
const sky3 = { n: 0, t: 0 }, prog = (v, f) => { const p = gl.createProgram(); gl.attachShader(p, sh(gl.VERTEX_SHADER, '#version 300 es\n' + v)); gl.attachShader(p, sh(gl.FRAGMENT_SHADER, '#version 300 es\nprecision highp float;\n' + f)); gl.linkProgram(p); return p; };
async function loadStars() {
  const [buf, mw] = await Promise.all([get(tier === 'lo' ? '/stars-lo.bin' : '/stars.bin').then(r => r.arrayBuffer()), get('/milkyway.webp').then(r => r.blob()).then(b => createImageBitmap(b))]);
  sky3.vao = gl.createVertexArray(); gl.bindVertexArray(sky3.vao); gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ARRAY_BUFFER, buf, gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.UNSIGNED_SHORT, true, 6, 0); gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 2, gl.UNSIGNED_BYTE, true, 6, 4); gl.bindVertexArray(vao0);
  gl.activeTexture(gl.TEXTURE4); gl.bindTexture(gl.TEXTURE_2D, gl.createTexture()); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB8, gl.RGB, gl.UNSIGNED_BYTE, mw); par(gl.TEXTURE_2D, gl.LINEAR, gl.REPEAT); mw.close();
  sky3.stars = prog(`layout(location=0) in vec2 p; layout(location=1) in vec2 q; uniform mat3 M; uniform vec4 S; uniform float d, on, ui; out vec3 c;
void main(){ float l = p.x * 6.2831853, b = (p.y - .5) * 3.14159265, m = q.x * 10.2 - 2., t = q.y; vec3 v = vec3(cos(b) * cos(l), cos(b) * sin(l), sin(b)) * M;
  gl_Position = v.z > -.05 ? vec4(2., 2., 2., 1.) : vec4(S.xy * v.xy / -v.z, 0., 1.);
  float f = pow(10., -.17 * m); gl_PointSize = max(2.5, d * (2.2 + 4.2 * f)); float a = min(1.1, 1.5 * f + .2) * smoothstep(8.4, 6.5, m);
  c = mix(mix(vec3(.68, .79, 1.), vec3(1., .97, .92), smoothstep(0., .4, t)), vec3(1., .74, .5), smoothstep(.4, .9, t)) * a * on * mix(.35, 1., smoothstep(ui, ui + .06, gl_Position.x)); }`, `in vec3 c; out vec4 o; void main(){ vec2 p = gl_PointCoord * 2. - 1.; float k = exp(-dot(p, p) * 3.2) - .04; o = vec4(c * max(k, 0.), 0.); }`);
  sky3.glow = prog(`void main(){ gl_Position = vec4(vec2(gl_VertexID & 1, gl_VertexID >> 1) * 4. - 1., 0, 1); }`, `uniform sampler2D mw; uniform mat3 M; uniform vec4 S; uniform float on; out vec4 o;
void main(){ vec2 n = gl_FragCoord.xy * S.zw * 2. - 1.; vec3 v = M * normalize(vec3(n / S.xy, -1.)); float b = asin(clamp(v.z, -1., 1.)) * .63661977; vec2 uv = vec2(atan(v.y, v.x) / 6.2831853, .5 - b);
  float m = abs(b) < .5 ? textureLod(mw, uv, 0.).r : 0.; vec3 c = vec3(.008, .011, .026) + mix(vec3(.09, .11, .2), vec3(.3, .25, .22), m) * m;
  o = vec4(c * on + (fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(.06711056, .00583715)))) - .5) / 255., 1.); }`);
  for (const k of ['stars', 'glow']) sky3[k + 'U'] = Object.fromEntries(['M', 'S', 'd', 'on', 'mw', 'ui'].map(n => [n, gl.getUniformLocation(sky3[k], n)]));
  sky3.n = buf.byteLength / 6; sky3.t = performance.now(); dirty = true;
}
/* The stars drift much less than the globe turns, so dragging and spinning stay calm to watch */
function drawStars(c, on) {
  const a = .1 + lon * .08, e = .43 + lat * .08, r = -1.15, [ca, sa, ce, se, cr, sr] = [Math.cos(a), Math.sin(a), Math.cos(e), Math.sin(e), Math.cos(r), Math.sin(r)];
  const X = [sa, -ca, 0], Y = [-se * ca, -se * sa, ce], Z = [-ce * ca, -ce * sa, -se], mix2 = (p, q, s, t) => p.map((v, i) => v * s + q[i] * t), M = [...mix2(X, Y, cr, sr), ...mix2(X, Y, -sr, cr), ...Z];
  const f = 3 * V.r * V.d, S = [2 * f / c.width, 2 * f / c.height, 1 / c.width, 1 / c.height];
  for (const k of ['glow', 'stars']) { const U = sky3[k + 'U']; gl.useProgram(sky3[k]); gl.uniformMatrix3fv(U.M, false, M); gl.uniform4fv(U.S, S); gl.uniform1f(U.on, on);
    if (k === 'glow') { gl.uniform1i(U.mw, 4); gl.drawArrays(gl.TRIANGLES, 0, 3); } else { gl.uniform1f(U.d, V.d); gl.uniform1f(U.ui, V.x > innerWidth / 2 - 1 && innerWidth > 820 && innerWidth > innerHeight ? 720 / innerWidth - 1 : -3); gl.uniform1f(U.on, V.x > innerWidth / 2 - 1 && innerWidth > innerHeight ? on : on * .7); gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE); gl.bindVertexArray(sky3.vao); gl.drawArrays(gl.POINTS, 0, sky3.n); gl.bindVertexArray(vao0); } }
  gl.useProgram(pr);
}

/* ---------- frame loop ---------- */
const RATE = 135 / 24; let dayNow = 1, prev = 0, lab0 = '', waitT = 0, drew = false, hold = 0;
function tick(now) {
  requestAnimationFrame(tick); if (tier === 'lo' && now - prev < 30) return; const dt = Math.min((now - prev) / 1000, .1); if (drew) adapt(now - prev); drew = false; prev = now; const L = cur();
  const sat = isSat(); let next = T; if (playing && !sat) { next = T + dt * RATE * (tier === 'lo' && sel === N ? .5 : 1); if (T >= NT - 1) { hold += dt; next = NT - 1; if (hold > 1.5) next = 0; } else { hold = 0; next = Math.min(next, NT - 1); } }
  want = Math.min(Math.floor(next), NT - 2); let ready = true;
  for (let j = 0; j < N; j++) if (on(j)) { for (let k = 0; k < (playing ? 5 : 2); k++) if (want + k < NT) load(j, want + k); if (playing && ready) for (let k = 5; k < 13; k++) file(j, (want + k) % NT); if (!has(j, want) || !has(j, want + 1)) ready = false; }
  if (sat) waitT = 0; else if (ready) { if (T !== next || shown.i !== want || shown.f !== next - want) dirty = true; T = next; shown = { i: want, f: T - want }; waitT = 0; } else waitT += dt;
  $('wait').hidden = waitT < .4;
  for (let j = 0; j < N; j++) { const ok = slots[j][shown.i % SLOTS]?.i === shown.i && slots[j][(shown.i + 1) % SLOTS]?.i === shown.i + 1, g = ok && on(j) ? 1 : 0;
    if (!ok) { if (wCur[j]) { wCur[j] = 0; dirty = true; } } else if (wCur[j] !== g) { wCur[j] += Math.sign(g - wCur[j]) * Math.min(Math.abs(g - wCur[j]), dt * 2); dirty = true; }
    if (!on(j) && wCur[j] > 0 && playing) load(j, want + 1);
    if (!on(j) && !wCur[j]) slots[j].forEach((s, k) => { if (s) { s.b.close(); slots[j][k] = null; } }); }      // free hidden layers
  rim = rim.map((v, k) => { const d = L.rim[k] - v; if (Math.abs(d) > .002) dirty = true; return v + d * Math.min(1, dt * 4); });
  if (fly) { fly.t = Math.min(1, fly.t + dt / 1.6); const s = fly.t * fly.t * (3 - 2 * fly.t); lat = fly.a + (fly.b - fly.a) * s; lon = fly.c + fly.d * s; if (fly.t === 1) fly = null; dirty = true; }
  else if (!pts.size) { if (spinning && playing) { lon -= L.spin * RAD * dt; dirty = true; }
    if (Math.hypot(...vel) > .002) { lon += vel[0] * dt; lat = clampLat(lat + vel[1] * dt); const k = Math.exp(-dt * 3); vel = vel.map(v => v * k); dirty = true; } }
  if (Math.abs(zoomT - zoom) > .001) { zoom += (zoomT - zoom) * Math.min(1, dt * 9); dirty = true; }
  $('ui').classList.toggle('zoomed', zoomT > 1.05);
  const nOn = nightT ? Math.min(1, (now - nightT) / 700) : 0; if (nOn < 1 && nightT) dirty = true;
  if (sat && sky && sky.frame(now, dt, dirty)) dirty = true;
  if (!dirty) return; dirty = false; drew = true;
  const d = V.d, c = $('gl'); gl.viewport(0, 0, c.width, c.height); const e = R() * d * 1.12, cx = V.x * d, cy = c.height - V.y * d;
  gl.disable(gl.SCISSOR_TEST); gl.clearColor(0, 0, 0, 1); gl.clear(gl.COLOR_BUFFER_BIT);
  const sOn = sky3.n ? Math.min(1, (now - sky3.t) / 1200) : 0; if (sky3.n) { gl.disable(gl.BLEND); drawStars(c, sOn); if (sOn < 1) dirty = true; } gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA); gl.enable(gl.SCISSOR_TEST); gl.scissor(Math.floor(cx - e), Math.floor(cy - e), Math.ceil(2 * e), Math.ceil(2 * e));
  gl.uniform2f(u.C, V.x * d, c.height - V.y * d); gl.uniform1f(u.R, R() * d); gl.uniform1f(u.lat0, lat); gl.uniform1f(u.lon0, Math.atan2(Math.sin(lon), Math.cos(lon)));
  const pOn = sat && photoT ? Math.min(1, (now - photoT) / 900) : 0; if (sat && photoT && (pOn < 1 || sky && Math.abs(sky.day() - dayNow) > .01)) dirty = true;
  gl.uniform4f(u.sun, ...(sat && sky ? sky.sun() : [1, 0, 0]), sky ? pOn * (dayNow += (sky.day() - dayNow) * Math.min(1, dt * 5)) : 0); gl.uniform1f(u.tmix, shown.f); gl.uniform3fv(u.rim, rim); gl.uniform1fv(u.w, wCur); gl.uniform1f(u.nightOn, nOn); gl.uniform1i(u.fine, tier === 'lo' ? -1 : wCur.filter(v => v > .002).length < 3 ? 1 : 0);
  gl.uniform2fv(u.slot, wCur.flatMap((_, j) => [j * SLOTS + shown.i % SLOTS, j * SLOTS + (shown.i + 1) % SLOTS])); gl.drawArrays(gl.TRIANGLES, 0, 3);
  const w = when[Math.round(T)], s = w.toISOString(); if (s !== lab0) { lab0 = s; $('date').textContent = `${fmtDay(w)} ${w.getUTCFullYear()}`; $('hour').textContent = s.slice(11, 16) + ' UTC'; $('time').setAttribute('aria-valuetext', `${fmtDay(w)} ${s.slice(11, 16)} UTC`); }
  if (document.activeElement !== $('time') || playing) $('time').value = T; $('time').style.setProperty('--p', T / (NT - 1) * 100 + '%');
  if (mouse) probe();
}
const start = ITEMS.findIndex(L => '#' + L.id === location.hash.split('/')[0]); pick(start < 0 ? 0 : start, true);
if (start > 0 && cur().home) { lat = cur().home[0] * RAD; lon = cur().home[1] * RAD; rim = [...cur().rim]; }
const end = when[NT - 1]; $('latest').textContent = `Newest field: ${fmtDay(end)} ${end.toISOString().slice(11, 16)} UTC. `;
// A tab left open picks up newly deployed fields when it is next looked at.
let born = Date.now(); document.addEventListener('visibilitychange', async () => { if (document.hidden || Date.now() - born < 36e5 || !$('card').hidden) return; born = Date.now();
  const t = await get('/data/times.json').then(r => r.json()).catch(() => null); if (t && t[t.length - 1] !== TIMES[NT - 1]) location.reload(); });
setPlay(playing); resize(); loadStars().catch(console.warn); document.fonts.ready.then(resize); requestAnimationFrame(t => { prev = t; tick(t); });
