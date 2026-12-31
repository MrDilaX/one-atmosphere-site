/* The globe: layers, time, view, input and the frame loop.
   Short names used throughout: j = layer index, i = time step, la/lo = degrees, lat/lon = view centre in radians. */
import { createAir } from './air.js';
import { buildRamps, overDark } from './color.js';
import { newestDaylight } from './daylight.js';
import { ALL, CABLES, SATS } from './groups.js';
import { captioned, fileName, savePicture } from './picture.js';
import { FULLSCREEN, globeFragment } from './shaders.js';
import { createStars } from './stars.js';
import { $, DIST, RAD, coords, dayName, get, hourMinute } from './util.js';

const gl = $('gl').getContext('webgl2', { antialias: false, alpha: false, powerPreference: 'high-performance' });
const fail = (m) => {
  $('fail').textContent = m;
  $('fail').hidden = false;
  throw Error(m);
};
if (!gl) fail('This globe needs WebGL 2, which this browser does not provide.');
const [LAYERS, TIMES] = await Promise.all(
  ['/layers.json', '/data/times.json'].map((u) => get(u).then((r) => r.json())),
).catch(() => fail('The aerosol data could not be loaded. Reload to try again.'));
const N = LAYERS.length,
  NT = TIMES.length,
  SLOTS = 6,
  TOP = 1.5;
const when = TIMES.map(
  (s) => new Date(`${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)}T${s.slice(9, 11)}:${s.slice(11)}:00Z`),
);

/* ---------- quality tier: 'lo' = quarter-size data, simpler shader, 30 fps ---------- */
const params = new URLSearchParams(location.search),
  forced = ['lo', 'hi'].includes(params.get('q')) ? params.get('q') : null;
let tier =
  forced ||
  (navigator.connection?.saveData || navigator.deviceMemory <= 3 || gl.getParameter(gl.MAX_TEXTURE_SIZE) < 8192
    ? 'lo'
    : 'hi');
let GW, GH;
const setGrid = () => {
  [GW, GH] = tier === 'lo' ? [576, 361] : [1152, 721];
};
setGrid();

const lut = buildRamps(LAYERS),
  over = (j, i) => overDark(lut, j, i);

/* ---------- WebGL set-up ---------- */
const sh = (t, s) => {
  const x = gl.createShader(t);
  gl.shaderSource(x, s);
  gl.compileShader(x);
  if (!gl.getShaderParameter(x, gl.COMPILE_STATUS)) fail('Shader error: ' + gl.getShaderInfoLog(x));
  return x;
};
const pr = gl.createProgram();
gl.attachShader(pr, sh(gl.VERTEX_SHADER, FULLSCREEN));
gl.attachShader(pr, sh(gl.FRAGMENT_SHADER, globeFragment(N, TOP, DIST)));
gl.linkProgram(pr);
gl.useProgram(pr);
const vao0 = gl.createVertexArray();
gl.bindVertexArray(vao0);
const U = (n) => gl.getUniformLocation(pr, n),
  u = Object.fromEntries(
    [
      'C',
      'R',
      'lat0',
      'lon0',
      'tmix',
      'rim',
      'w',
      'pw',
      'slot',
      'fine',
      'G',
      'nightOn',
      'night',
      'lut',
      'data',
      'photo',
      'sun',
    ].map((n) => [n, U(n)]),
  );
const par = (t, f, s) => {
  gl.texParameteri(t, gl.TEXTURE_MIN_FILTER, f);
  gl.texParameteri(t, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(t, gl.TEXTURE_WRAP_S, s);
  gl.texParameteri(t, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
};
gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
const tNight = gl.createTexture(),
  tLut = gl.createTexture();
let tData = null;
gl.activeTexture(gl.TEXTURE0);
gl.bindTexture(gl.TEXTURE_2D, tNight);
gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB8, 1, 1, 0, gl.RGB, gl.UNSIGNED_BYTE, new Uint8Array(3));
par(gl.TEXTURE_2D, gl.LINEAR, gl.REPEAT);
gl.activeTexture(gl.TEXTURE1);
gl.bindTexture(gl.TEXTURE_2D, tLut);
gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, 256, N, 0, gl.RGBA, gl.UNSIGNED_BYTE, lut);
par(gl.TEXTURE_2D, gl.LINEAR, gl.CLAMP_TO_EDGE);
const allocData = () => {
  if (tData) gl.deleteTexture(tData);
  tData = gl.createTexture();
  gl.activeTexture(gl.TEXTURE2);
  gl.bindTexture(gl.TEXTURE_2D_ARRAY, tData);
  gl.texStorage3D(gl.TEXTURE_2D_ARRAY, 1, gl.R8, GW, GH, N * SLOTS);
  par(gl.TEXTURE_2D_ARRAY, gl.LINEAR, gl.REPEAT);
  gl.uniform2f(u.G, GW, GH);
};
allocData();
gl.uniform1fv(
  u.pw,
  LAYERS.map((L) => L.power),
);
gl.uniform1i(u.night, 0);
gl.uniform1i(u.lut, 1);
gl.uniform1i(u.data, 2);
gl.uniform1i(u.photo, 3);
const stars = createStars(gl, sh, par, vao0);
let nightT = 0,
  photoT = 0;
const photo = { day: null };
const tPhoto = gl.createTexture();
gl.activeTexture(gl.TEXTURE3);
gl.bindTexture(gl.TEXTURE_2D, tPhoto);
gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB8, 1, 1, 0, gl.RGB, gl.UNSIGNED_BYTE, new Uint8Array(3));
par(gl.TEXTURE_2D, gl.LINEAR, gl.REPEAT);
async function loadPhoto() {
  if (photo.busy) return;
  photo.busy = true;
  const p = await newestDaylight(tier === 'lo' ? 2048 : 4096);
  if (!p) {
    photo.busy = false;
    return;
  }
  gl.activeTexture(gl.TEXTURE3);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB8, gl.RGB, gl.UNSIGNED_BYTE, p.bitmap);
  gl.generateMipmap(gl.TEXTURE_2D);
  par(gl.TEXTURE_2D, gl.LINEAR_MIPMAP_LINEAR, gl.REPEAT);
  p.bitmap.close();
  photo.day = p.day;
  photo.who = p.who;
  photoT = performance.now();
  dirty = true;
}
{
  const big =
    tier === 'hi' &&
    gl.getParameter(gl.MAX_TEXTURE_SIZE) >= 8192 &&
    Math.min(screen.width, screen.height) * devicePixelRatio > 1100 &&
    !matchMedia('(pointer:coarse)').matches;
  get(`/night-${tier === 'lo' ? 2048 : big ? 8192 : 4096}.webp`)
    .then((r) => r.blob())
    .then(createImageBitmap)
    .then((b) => {
      gl.activeTexture(gl.TEXTURE0);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB8, gl.RGB, gl.UNSIGNED_BYTE, b);
      gl.generateMipmap(gl.TEXTURE_2D);
      par(gl.TEXTURE_2D, gl.LINEAR_MIPMAP_LINEAR, gl.REPEAT);
      const x = gl.getExtension('EXT_texture_filter_anisotropic');
      if (x) gl.texParameterf(gl.TEXTURE_2D, x.TEXTURE_MAX_ANISOTROPY_EXT, tier === 'lo' ? 2 : 8);
      b.close();
      nightT = performance.now();
      dirty = true;
    })
    .catch(console.error);
}

/* ---------- data streaming ---------- */
const blobs = new Map(),
  slots = Array.from({ length: N }, () => Array(SLOTS).fill(null)),
  pending = new Set();
const file = (j, i) => {
  const k = j * 1000 + i;
  if (!blobs.has(k)) {
    const p = get(`/data/${tier === 'lo' ? 'lo/' : ''}${LAYERS[j].id}/${TIMES[i]}.webp`).then((r) => r.blob());
    if (blobs.size > (tier === 'lo' ? 60 : 400)) blobs.delete(blobs.keys().next().value);
    p.catch(() => blobs.delete(k));
    blobs.set(k, p);
  }
  return blobs.get(k);
};
const has = (j, i) => slots[j][i % SLOTS]?.i === i;
let want = 0;
const bitmap = (b) =>
  createImageBitmap(b, { colorSpaceConversion: 'none', premultiplyAlpha: 'none' }).catch(() => createImageBitmap(b)); // older Safari rejects options
async function load(j, i) {
  const k = j * 1000 + i,
    t0 = tier;
  if (has(j, i) || pending.has(k)) return;
  pending.add(k);
  try {
    const b = await bitmap(await file(j, i));
    if (i < want || i > want + 4 || t0 !== tier) {
      b.close();
      return;
    } // no longer needed after a scrub
    const s = i % SLOTS;
    slots[j][s]?.b.close();
    slots[j][s] = { i, b };
    gl.activeTexture(gl.TEXTURE2);
    gl.texSubImage3D(gl.TEXTURE_2D_ARRAY, 0, 0, 0, j * SLOTS + s, GW, GH, 1, gl.RED, gl.UNSIGNED_BYTE, b);
    dirty = true;
  } catch (e) {
    console.warn(e);
    await new Promise((r) => setTimeout(r, 1500));
  } finally {
    pending.delete(k);
  }
}

window.__info = () => [tier, scale.toFixed(2)].join('@');
function setTier(t) {
  tier = t;
  setGrid();
  for (const row of slots)
    row.forEach((s, k) => {
      s?.b.close();
      row[k] = null;
    });
  blobs.clear();
  allocData();
  dirty = true;
}

/* ---------- state ---------- */
let bare = false; // menus hidden
let sel = 0,
  wCur = LAYERS.map((_, i) => +(i === 0)),
  T = 0,
  shown = { i: 0, f: 0 },
  playing = !matchMedia('(prefers-reduced-motion:reduce)').matches,
  spinning = playing,
  dirty = true;
let lat = LAYERS[0].home[0] * RAD,
  lon = LAYERS[0].home[1] * RAD,
  zoom = 1,
  zoomT = 1,
  fly = null,
  vel = [0, 0],
  rim = [...LAYERS[0].rim];
const ITEMS = [...LAYERS, ALL, ...SATS, ...CABLES],
  isSat = () => cur().group === 'sat',
  isCable = () => cur().group === 'cable';
const cur = () => ITEMS[sel],
  on = (j) => (sel > N ? false : sel === N ? LAYERS[j].group === 'aerosol' : sel === j);
let deep = location.hash.split('/').slice(1); // a shared link: #satellites/lat,lon/satellite/time
addEventListener('hashchange', () => {
  const [id, ...d] = location.hash.slice(1).split('/'),
    i = ITEMS.findIndex((L) => L.id === id);
  if (i < 0) return;
  if (sky && d.length) {
    pick(i);
    sky.open(d);
  } else {
    deep = d;
    pick(i);
  }
});
let cables = null, // cables module, loaded the first time it is needed
  cablesBusy = false;
const openCables = () => {
  if (cablesBusy) return;
  cablesBusy = true;
  import('./cables.js')
    .then((m) =>
      m.startCables({
        view: () => ({ x: V.x, y: V.y, r: R(), lat, lon, density: snap ? V.d : 0 }),
        test: (c) => cur().test(c),
        lite: () => tier === 'lo',
        calm: () => matchMedia('(prefers-reduced-motion:reduce)').matches,
        wake: () => {
          dirty = true;
        },
      }),
    )
    .then((c) => {
      cables = c;
      dirty = true;
    })
    .catch((e) => {
      console.error(e);
      cablesBusy = false;
      if (isCable()) $('text').textContent = 'The cable map could not be loaded. Reload to try again.';
    });
};
let sky = null; // satellites module, loaded the first time it is needed
const openSky = () => {
  loadPhoto();
  import('./satellites/index.js')
    .then((m) =>
      m.start({
        view: () => ({ x: V.x, y: V.y, r: R(), lat, lon, density: snap ? V.d : 0 }),
        pickLL,
        kinds: SATS,
        kind: () => cur().kind,
        active: isSat,
        photo,
        wake: () => {
          dirty = true;
        },
        relayout: resize,
        air: createAir({ LAYERS, TIMES, when, TOP }),
        lite: () => tier === 'lo',
        look: (a, o, z) => {
          if (z) zoomT = z;
          let d = o * RAD - lon;
          d = Math.atan2(Math.sin(d), Math.cos(d));
          fly = { t: 0, a: lat, b: clampLat(a * RAD), c: lon, d };
          vel = [0, 0];
        },
      }),
    )
    .then((s) => {
      sky = s;
      sky.show(true);
      resize();
      if (deep.length) sky.open(deep);
      deep = [];
    })
    .catch((e) => {
      console.error(e);
      $('text').textContent = 'The satellite positions could not be loaded. Reload to try again.';
    });
};

ITEMS.forEach((L, j) => {
  const b = document.createElement('button');
  b.textContent = L.name;
  b.style.setProperty('--c', L.accent);
  b.onclick = () => pick(j);
  $('layers').append(b);
});
const lastIn = {
  aerosol: 0,
  weather: LAYERS.findIndex((L) => L.group === 'weather'),
  sat: N + 1,
  cable: N + 1 + SATS.length,
}; // each group reopens on the layer last seen
for (const [g, n] of [
  ['aerosol', 'Aerosols'],
  ['weather', 'Weather and gases'],
  ['sat', 'Satellites'],
  ['cable', 'Cables'],
]) {
  const b = document.createElement('button');
  b.textContent = n;
  b.dataset.g = g;
  b.onclick = () => {
    if (cur().group !== g) pick(lastIn[g]);
  };
  $('groups').append(b);
}
function pick(j, first) {
  sel = j;
  const L = cur();
  lastIn[L.group] = j;
  [...$('groups').children].forEach((b) => b.setAttribute('aria-pressed', b.dataset.g === L.group));
  [...$('layers').children].forEach((b, i) => (b.hidden = ITEMS[i].group !== L.group));
  document.documentElement.style.setProperty('--accent', L.accent);
  [...$('layers').children].forEach((b, i) => b.setAttribute('aria-pressed', i === j));
  if (!first) $('layers').children[j].scrollIntoView({ block: 'nearest', inline: 'center', behavior: 'smooth' });
  $('role').textContent = L.role;
  $('text').textContent = L.text;
  document.body.classList.toggle('sat', isSat());
  document.body.classList.toggle('cable', isCable());
  if (sky) sky.show(isSat());
  else if (isSat()) openSky();
  cables?.close();
  if (isCable() && !cables) openCables();
  const all = j === N;
  $('scale').className = all ? 'all' : '';
  $('ticks').replaceChildren();
  $('scaleName').textContent = all ? 'Optical depth, zero to the value shown' : L.label;
  if (all)
    LAYERS.forEach((l, q) => {
      if (l.group !== 'aerosol') return;
      const s = document.createElement('span');
      s.textContent = `${l.name} ${l.max}+`;
      s.style.setProperty('--g', `linear-gradient(90deg,${[0, 64, 128, 192, 255].map((i) => `rgb(${over(q, i)})`)})`);
      $('ticks').append(s);
    });
  else if (j < N) {
    const c = $('bar').getContext('2d'),
      im = c.createImageData(1024, 1);
    for (let x = 0; x < 1024; x++) im.data.set([...over(j, x >> 2), 255], x * 4);
    c.putImageData(im, 0, 0);
    L.ticks.forEach((v) => {
      const s = document.createElement('span');
      s.textContent = v === L.max ? v + '+' : v;
      if (v === L.max) s.className = 'end';
      s.style.left = ((v - L.min) / (L.max - L.min)) ** (1 / L.power) * 100 + '%';
      $('ticks').append(s);
    });
  }
  if (!first && !L.home) {
    fly = null;
    vel = [0, 0];
  }
  if (!first && L.home) {
    let dl = L.home[1] * RAD - lon;
    dl = Math.atan2(Math.sin(dl), Math.cos(dl));
    fly = { t: 0, a: lat, b: L.home[0] * RAD, c: lon, d: dl };
    vel = [0, 0];
    zoomT = 1;
    spinning = playing;
  }
  history.replaceState(null, '', '#' + L.id);
  $('probe').hidden = true;
  mouse = null;
  dirty = true;
  if (!first) resize();
}
$('time').max = NT - 1;
for (let i = 0; i < 5; i++) {
  const s = document.createElement('span');
  s.textContent = dayName(when[Math.round((i * (NT - 1)) / 4)]);
  $('days').append(s);
}
const setPlay = (p) => {
  playing = p;
  if (!p) spinning = false;
  $('play').className = p ? '' : 'paused';
  $('play').setAttribute('aria-label', p ? 'Pause' : 'Play');
  dirty = true;
};
$('play').onclick = () => {
  setPlay(!playing);
  if (playing) {
    spinning = true;
    hold = 9;
  }
};
$('time').oninput = (e) => {
  T = +e.target.value;
  setPlay(false);
};
addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && bare) return setBare(false);
  if (e.code === 'Space' && sel <= N && !e.target.closest('button, input')) {
    e.preventDefault();
    $('play').click();
  }
  if (e.target === $('gl')) {
    const k = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] }[e.key];
    if (k) {
      e.preventDefault();
      spinning = false;
      fly = null;
      vel = [k[0] * 0.7, k[1] * 0.7];
      dirty = true;
    }
    if (e.key === '+' || e.key === '=') zoomT = Math.min(5, zoomT * 1.25);
    if (e.key === '-') zoomT = Math.max(1, zoomT / 1.25);
    dirty = true;
  }
});

/* ---------- view, picking ---------- */
let V = {},
  scale = Math.min(devicePixelRatio || 1, tier === 'lo' ? 1.5 : 2),
  ceiling = scale,
  pace = [],
  raises = 0;
// Watch real frame times; trade sharpness for smoothness, then drop to the light tier.
function adapt(ms) {
  if (document.hidden || ms > 400) {
    pace = [];
    return;
  }
  if (pace.push(ms) < 24) return;
  const m = pace.sort((a, b) => a - b)[14];
  pace = [];
  const lo = tier === 'lo',
    slow = lo ? 43 : 27,
    floor = lo ? 0.6 : 1;
  if (m > slow) {
    if (scale > floor) {
      ceiling = scale;
      scale = Math.max(floor, scale * Math.max(0.6, Math.sqrt(slow / m)));
      raises++;
      resize();
    } else if (!lo && !forced) {
      setTier('lo');
      scale = Math.min(scale, 1);
      resize();
    }
  } else if (m < slow * 0.7 && scale * 1.15 < ceiling && raises < 4) {
    scale *= 1.15;
    resize();
  }
}
function resize() {
  const d = scale,
    W = innerWidth,
    H = innerHeight,
    c = $('gl');
  c.width = Math.round(W * d);
  c.height = Math.round(H * d);
  const stack = W <= 820 || W <= H;
  if (bare) V = { d, x: W / 2, y: H / 2, r: Math.min(W, H) * (isSat() ? 0.38 : 0.46) };
  else if (stack) {
    const top = $(isSat() ? 'find' : 'about').getBoundingClientRect().bottom + 12,
      bot = $('foot').getBoundingClientRect().top - 12;
    V = { d, x: W / 2, y: (top + bot) / 2, r: Math.max(90, Math.min(W * 0.47, (bot - top) / 2)) };
    if (isSat()) V.r = Math.max(80, Math.min(W * 0.4, (bot - top) / 2.45));
  } else {
    const left = Math.min(390, W * 0.36);
    V = { d, r: Math.min(H * 0.455, (W - left) * 0.47), y: H / 2 };
    V.x = Math.max(W / 2, left + V.r);
  }
  dirty = true;
}
addEventListener('resize', resize);
const R = () => V.r * zoom;
function pickLL(x, y) {
  const q = [(x - V.x) / R(), (V.y - y) / R()],
    F = Math.sqrt(DIST * DIST - 1),
    n = Math.hypot(...q, F),
    d = [q[0] / n, q[1] / n, -F / n],
    b = DIST * d[2],
    k = b * b - DIST * DIST + 1;
  if (k < 0) return null;
  const t = -b - Math.sqrt(k),
    X = t * d[0],
    Y = t * d[1],
    Z = DIST + t * d[2];
  let o = lon + Math.atan2(X, Z * Math.cos(lat) - Y * Math.sin(lat));
  o = Math.atan2(Math.sin(o), Math.cos(o));
  return [Math.asin(Y * Math.cos(lat) + Z * Math.sin(lat)) / RAD, o / RAD];
}
const pc = Object.assign(document.createElement('canvas'), { width: 1, height: 1 }).getContext('2d', {
  willReadFrequently: true,
});
const at = (j, i, x, y) => {
  const s = slots[j][i % SLOTS];
  if (s?.i !== i) return null;
  pc.drawImage(s.b, -x, -y);
  const L = LAYERS[j];
  return L.min + (L.max - L.min) * ((pc.getImageData(0, 0, 1, 1).data[1] / 255) * TOP) ** L.power;
};
function value(j, la, lo) {
  const x = Math.round(((lo + 180) / 360) * GW) % GW,
    y = Math.round(((90 - la) / 180) * (GH - 1)),
    a = at(j, shown.i, x, y),
    b = at(j, Math.min(shown.i + 1, NT - 1), x, y);
  return a === null || b === null ? null : a + (b - a) * shown.f;
}
let mouse = null;
function probe() {
  if (isSat()) {
    $('probe').hidden = true;
    if (mouse) $('gl').style.cursor = sky?.near(...mouse) ? 'pointer' : '';
    return;
  }
  const p = $('probe');
  if (isCable()) {
    const name = mouse && cables?.label(...mouse);
    $('gl').style.cursor = name ? 'pointer' : '';
    p.hidden = !name;
    if (name) {
      p.replaceChildren(name);
      placeProbe();
    }
    return;
  }
  const g = mouse && pickLL(...mouse);
  if (!g) {
    p.hidden = true;
    return;
  }
  const [la, lo] = g,
    rows = LAYERS.map((L, j) => on(j) && [L, value(j, la, lo)])
      .filter((r) => r && r[1] !== null)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 3);
  if (!rows.length) return;
  p.replaceChildren();
  const pos = document.createElement('i');
  pos.textContent = coords(la, lo);
  p.append(pos);
  for (const [L, v] of rows) {
    const r = document.createElement('div');
    const cap = L.min + (L.max - L.min) * TOP ** L.power;
    r.textContent = `${L.name} ${v >= 0.995 * cap ? 'over ' + +cap.toFixed(2) : L.min && v <= L.min ? 'under ' + L.min : v.toFixed(L.digits)}${L.unit && ' ' + L.unit}`;
    r.style.color = L.accent;
    p.append(r);
  }
  p.hidden = false;
  placeProbe();
}
function placeProbe() {
  const p = $('probe'),
    b = p.getBoundingClientRect();
  p.style.left = Math.min(mouse[0] + 16, innerWidth - b.width - 8) + 'px';
  p.style.top = Math.max(8, mouse[1] - b.height - 12) + 'px';
}
const pts = new Map();
let pinch = 0,
  last = 0;
$('gl').onpointerdown = (e) => {
  $('gl').setPointerCapture(e.pointerId);
  pts.set(e.pointerId, [e.clientX, e.clientY]);
  vel = [0, 0];
  fly = null;
  pinch = 0;
  if (e.pointerType !== 'mouse' && !isCable()) {
    mouse = [e.clientX, e.clientY];
    probe();
  }
};
$('gl').onpointermove = (e) => {
  const p = pts.get(e.pointerId);
  if (!p) {
    mouse = [e.clientX, e.clientY];
    probe();
    return;
  }
  const dx = e.clientX - p[0],
    dy = e.clientY - p[1];
  if (down && Math.hypot(e.clientX - down[0], e.clientY - down[1]) < 6) return;
  pts.set(e.pointerId, [e.clientX, e.clientY]);
  if (!dx && !dy) return;
  spinning = false;
  mouse = null;
  $('probe').hidden = true;
  if (pts.size === 2) {
    const [a, b] = [...pts.values()],
      D = Math.hypot(a[0] - b[0], a[1] - b[1]);
    if (pinch) zoom = zoomT = Math.min(5, Math.max(1, (zoom * D) / pinch));
    pinch = D;
  } else {
    const dt = Math.max(e.timeStamp - last, 4) / 1000,
      k = 1 / R();
    lon -= dx * k;
    lat = clampLat(lat + dy * k);
    vel = [((-dx * k) / dt) * 0.5 + vel[0] * 0.5, ((dy * k) / dt) * 0.5 + vel[1] * 0.5];
  }
  last = e.timeStamp;
  dirty = true;
};
let down = null;
addEventListener(
  'pointerdown',
  (e) => {
    down = e.target === $('gl') && !pts.size ? [e.clientX, e.clientY, e.timeStamp] : null;
  },
  true,
);
const up = (e) => {
  if (
    e.type === 'pointerup' &&
    down &&
    pts.size === 1 &&
    (isSat() || isCable()) &&
    Math.hypot(e.clientX - down[0], e.clientY - down[1]) < 8 &&
    e.timeStamp - down[2] < 600
  ) {
    spinning = false;
    (isSat() ? sky : cables)?.tap(e.clientX, e.clientY);
  }
  pts.delete(e.pointerId);
  pinch = 0;
  if (e.timeStamp - last > 80) vel = [0, 0];
};
$('gl').onpointerup = up;
$('gl').onpointercancel = up;
$('gl').onpointerleave = () => {
  mouse = null;
  $('probe').hidden = true;
};
$('gl').addEventListener(
  'wheel',
  (e) => {
    e.preventDefault();
    zoomT = Math.min(5, Math.max(1, zoomT * Math.exp(-e.deltaY * (e.deltaMode ? 0.03 : 0.0015))));
    dirty = true;
  },
  { passive: false },
);
const clampLat = (x) => Math.min(1.45, Math.max(-1.45, x));

/* ---------- frame loop ---------- */
let snap = null; // set while a picture is being saved: runs right after the frame is drawn
const RATE = 135 / 24;
let dayNow = 1,
  prev = 0,
  lab0 = '',
  waitT = 0,
  drew = false,
  hold = 0;
function tick(now) {
  requestAnimationFrame(tick);
  if (tier === 'lo' && now - prev < 30) return;
  const dt = Math.min((now - prev) / 1000, 0.1);
  if (drew) adapt(now - prev);
  drew = false;
  prev = now;
  const L = cur();
  const sat = isSat();
  let next = T;
  if (playing && sel <= N) {
    next = T + dt * RATE * (tier === 'lo' && sel === N ? 0.5 : 1);
    if (T >= NT - 1) {
      hold += dt;
      next = NT - 1;
      if (hold > 1.5) next = 0;
    } else {
      hold = 0;
      next = Math.min(next, NT - 1);
    }
  }
  want = Math.min(Math.floor(next), NT - 2);
  let ready = true;
  for (let j = 0; j < N; j++)
    if (on(j)) {
      for (let k = 0; k < (playing ? 5 : 2); k++) if (want + k < NT) load(j, want + k);
      if (playing && ready) for (let k = 5; k < 13; k++) file(j, (want + k) % NT);
      if (!has(j, want) || !has(j, want + 1)) ready = false;
    }
  if (sat) waitT = 0;
  else if (ready) {
    if (T !== next || shown.i !== want || shown.f !== next - want) dirty = true;
    T = next;
    shown = { i: want, f: T - want };
    waitT = 0;
  } else waitT += dt;
  $('wait').hidden = waitT < 0.4;
  for (let j = 0; j < N; j++) {
    const ok = slots[j][shown.i % SLOTS]?.i === shown.i && slots[j][(shown.i + 1) % SLOTS]?.i === shown.i + 1,
      g = ok && on(j) ? 1 : 0;
    if (!ok) {
      if (wCur[j]) {
        wCur[j] = 0;
        dirty = true;
      }
    } else if (wCur[j] !== g) {
      wCur[j] += Math.sign(g - wCur[j]) * Math.min(Math.abs(g - wCur[j]), dt * 2);
      dirty = true;
    }
    if (!on(j) && wCur[j] > 0 && playing) load(j, want + 1);
    if (!on(j) && !wCur[j])
      slots[j].forEach((s, k) => {
        if (s) {
          s.b.close();
          slots[j][k] = null;
        }
      });
  } // free hidden layers
  rim = rim.map((v, k) => {
    const d = L.rim[k] - v;
    if (Math.abs(d) > 0.002) dirty = true;
    return v + d * Math.min(1, dt * 4);
  });
  if (fly) {
    fly.t = Math.min(1, fly.t + dt / 1.6);
    const s = fly.t * fly.t * (3 - 2 * fly.t);
    lat = fly.a + (fly.b - fly.a) * s;
    lon = fly.c + fly.d * s;
    if (fly.t === 1) fly = null;
    dirty = true;
  } else if (!pts.size) {
    if (spinning && playing && !(isCable() && tier === 'lo')) {
      lon -= L.spin * RAD * dt;
      dirty = true;
    }
    if (Math.hypot(...vel) > 0.002) {
      lon += vel[0] * dt;
      lat = clampLat(lat + vel[1] * dt);
      const k = Math.exp(-dt * 3);
      vel = vel.map((v) => v * k);
      dirty = true;
    }
  }
  if (Math.abs(zoomT - zoom) > 0.001) {
    zoom += (zoomT - zoom) * Math.min(1, dt * 9);
    dirty = true;
  }
  $('ui').classList.toggle('zoomed', zoomT > 1.05);
  const nOn = nightT ? Math.min(1, (now - nightT) / 700) : 0;
  if (nOn < 1 && nightT) dirty = true;
  if (sat && sky && sky.frame(now, dt, dirty)) dirty = true;
  if (isCable()) cables?.frame(now, dirty);
  if (!dirty) return;
  dirty = false;
  drew = !snap;
  const d = V.d,
    c = $('gl');
  gl.viewport(0, 0, c.width, c.height);
  const e = R() * d * 1.12,
    cx = V.x * d,
    cy = c.height - V.y * d;
  gl.disable(gl.SCISSOR_TEST);
  gl.clearColor(0, 0, 0, 1);
  gl.clear(gl.COLOR_BUFFER_BIT);
  const sOn = stars.ready ? Math.min(1, (now - stars.since) / 1200) : 0;
  if (stars.ready) {
    gl.disable(gl.BLEND);
    stars.draw({ lat, lon, V }, c, sOn);
    gl.useProgram(pr);
    if (sOn < 1) dirty = true;
  }
  gl.enable(gl.BLEND);
  gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
  gl.enable(gl.SCISSOR_TEST);
  gl.scissor(Math.floor(cx - e), Math.floor(cy - e), Math.ceil(2 * e), Math.ceil(2 * e));
  gl.uniform2f(u.C, V.x * d, c.height - V.y * d);
  gl.uniform1f(u.R, R() * d);
  gl.uniform1f(u.lat0, lat);
  gl.uniform1f(u.lon0, Math.atan2(Math.sin(lon), Math.cos(lon)));
  const pOn = sat && photoT ? Math.min(1, (now - photoT) / 900) : 0;
  if (sat && photoT && (pOn < 1 || (sky && Math.abs(sky.day() - dayNow) > 0.01))) dirty = true;
  gl.uniform4f(
    u.sun,
    ...(sat && sky ? sky.sun() : [1, 0, 0]),
    sky ? pOn * (dayNow += (sky.day() - dayNow) * Math.min(1, dt * 5)) : 0,
  );
  gl.uniform1f(u.tmix, shown.f);
  gl.uniform3fv(u.rim, rim);
  gl.uniform1fv(u.w, wCur);
  gl.uniform1f(u.nightOn, nOn);
  gl.uniform1i(u.fine, tier === 'lo' ? -1 : wCur.filter((v) => v > 0.002).length < 3 ? 1 : 0);
  gl.uniform2fv(
    u.slot,
    wCur.flatMap((_, j) => [j * SLOTS + (shown.i % SLOTS), j * SLOTS + ((shown.i + 1) % SLOTS)]),
  );
  gl.drawArrays(gl.TRIANGLES, 0, 3);
  const w = when[Math.round(T)],
    s = w.toISOString();
  if (s !== lab0) {
    lab0 = s;
    $('date').textContent = `${dayName(w)} ${w.getUTCFullYear()}`;
    $('hour').textContent = s.slice(11, 16) + ' UTC';
    $('time').setAttribute('aria-valuetext', `${dayName(w)} ${s.slice(11, 16)} UTC`);
  }
  if (document.activeElement !== $('time') || playing) $('time').value = T;
  $('time').style.setProperty('--p', (T / (NT - 1)) * 100 + '%');
  if (mouse) probe();
  if (snap) {
    snap();
    snap = null;
  }
}

/* ---------- full screen and saving ---------- */
/* Draws one sharper frame, cuts out the globe and adds title, date, legend and credit */
async function saveView() {
  const span = 2.7 * V.r,
    keep = scale,
    limit = Math.min(4096, gl.getParameter(gl.MAX_RENDERBUFFER_SIZE)) / Math.max(innerWidth, innerHeight);
  scale = Math.max(1, Math.min(limit, (tier === 'lo' ? 1080 : 2160) / Math.min(span, innerWidth)));
  resize();
  const canvas = await new Promise((done) => {
    snap = () => {
      const c = $('gl'),
        d = V.d,
        x = Math.max(0, V.x - span / 2) * d,
        y = Math.max(0, V.y - span / 2) * d,
        crop = [x, y, Math.min(c.width - x, span * d), Math.min(c.height - y, span * d)].map(Math.floor);
      const picture = document.createElement('canvas');
      [picture.width, picture.height] = crop.slice(2);
      const g = picture.getContext('2d');
      g.drawImage(c, ...crop, 0, 0, crop[2], crop[3]);
      if (sel > N) g.drawImage($('sky'), ...crop, 0, 0, crop[2], crop[3]);
      done(picture);
    };
    dirty = true;
  });
  scale = keep;
  pace = [];
  resize();
  const L = cur(),
    sat = isSat(),
    time = sat && sky ? sky.time() : when[Math.round(T)],
    ramp = (j) => Array.from({ length: 33 }, (_, i) => `rgb(${over(j, Math.min(255, i * 8))})`);
  const legend =
    sel > N
      ? null
      : sel === N
        ? {
            label: 'Optical depth, zero to the value shown',
            ramps: LAYERS.flatMap((l, j) =>
              l.group === 'aerosol' ? [{ colours: ramp(j), ticks: [[0, `${l.name} ${l.max}+`]] }] : [],
            ),
          }
        : {
            label: L.label,
            ramps: [
              {
                colours: ramp(sel),
                ticks: L.ticks.map((v) => [
                  ((v - L.min) / (L.max - L.min)) ** (1 / L.power),
                  v === L.max ? v + '+' : String(v),
                ]),
              },
            ],
          };
  const credit = sat
    ? $('scredit').textContent
    : isCable()
      ? 'Colour shows length. Dotted routes are estimates. ' + $('ccredit').textContent.trim().replace(/\s+/g, ' ')
      : 'Data: NASA GMAO GEOS-FP. Night lights: NASA Black Marble 2016. Stars: Hipparcos, d3-celestial.';
  const caption = {
    title: sel === N ? 'Aerosols together' : L.name,
    subtitle: isCable()
      ? cables?.summary() || ''
      : `${dayName(time)} ${time.getUTCFullYear()}, ${hourMinute(time)} UTC`,
    legend,
    credit: `${credit} ${location.host}`,
  };
  const all = [0, 0, canvas.width, canvas.height];
  await savePicture(
    captioned(canvas, all, caption),
    isCable() ? fileName(L.id) : fileName(L.id, time.toISOString().slice(0, 16)),
  );
}
$('snap').onclick = async () => {
  const b = $('snap');
  b.disabled = true;
  b.textContent = 'Saving';
  try {
    await saveView();
    b.textContent = 'Saved';
  } catch (e) {
    console.warn(e);
    b.textContent = 'Not saved, try again';
  }
  b.disabled = false;
  setTimeout(() => {
    b.textContent = 'Save picture';
  }, 2500);
};
/* Hides the menus; also uses the browser's own full screen where it exists (not on iPhones) */
function setBare(v) {
  bare = v;
  document.body.classList.toggle('bare', v);
  $('leave').hidden = !v;
  if (v) {
    document.documentElement.requestFullscreen?.().catch(() => {});
    $('gl').focus({ preventScroll: true });
  } else if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
  resize();
}
$('full').onclick = () => setBare(true);
$('leave').onclick = () => setBare(false);
addEventListener('fullscreenchange', () => {
  if (bare && !document.fullscreenElement) setBare(false);
});
const start = ITEMS.findIndex((L) => '#' + L.id === location.hash.split('/')[0]);
pick(start < 0 ? 0 : start, true);
if (start > 0 && cur().home) {
  lat = cur().home[0] * RAD;
  lon = cur().home[1] * RAD;
  rim = [...cur().rim];
}
const end = when[NT - 1];
$('latest').textContent = `Newest field: ${dayName(end)} ${end.toISOString().slice(11, 16)} UTC. `;
// A tab left open picks up newly deployed fields when it is next looked at.
let born = Date.now();
document.addEventListener('visibilitychange', async () => {
  if (document.hidden || Date.now() - born < 36e5 || !$('card').hidden) return;
  born = Date.now();
  const t = await get('/data/times.json')
    .then((r) => r.json())
    .catch(() => null);
  if (t && t[t.length - 1] !== TIMES[NT - 1]) location.reload();
});
setPlay(playing);
resize();
stars
  .load(tier === 'lo')
  .then(() => {
    dirty = true;
  })
  .catch(console.warn);
document.fonts.ready.then(resize);
requestAnimationFrame((t) => {
  prev = t;
  tick(t);
});
