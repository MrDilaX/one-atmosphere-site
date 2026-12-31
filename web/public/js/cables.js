/* Submarine cables, drawn on the 2D canvas over the globe. Loaded by main.js when the group is first opened.
   Lines = mapped by OpenStreetMap contributors, dots = route estimated between landing towns.
   Colour shows the drawn length. The moving lights are decoration, not real traffic. */
import { $, DIST, RAD, dayName, el, get } from './util.js';

const F = Math.sqrt(DIST * DIST - 1), // camera focal length
  STEP = 2; // longest straight piece in degrees, so lines follow the globe

/* Flat [lon, lat, ...] to unit vectors [x, y, z, ...]; crosses the date line the short way */
export function toVectors(line, step = STEP) {
  const out = [];
  const add = (lo, la) => {
    const c = Math.cos(la * RAD);
    out.push(c * Math.cos(lo * RAD), c * Math.sin(lo * RAD), Math.sin(la * RAD));
  };
  add(line[0], line[1]);
  for (let i = 2; i < line.length; i += 2) {
    const [a, b, , d] = line.slice(i - 2, i + 2),
      dx = ((line[i] - a + 540) % 360) - 180,
      n = Math.max(1, Math.ceil(Math.hypot(dx, d - b) / step));
    for (let k = 1; k <= n; k++) add(a + (dx * k) / n, b + ((d - b) * k) / n);
  }
  return new Float32Array(out);
}

/* Distance from a point to a line piece, in the same units */
export function toSegment(px, py, ax, ay, bx, by) {
  const dx = bx - ax,
    dy = by - ay,
    k = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy || 1)));
  return Math.hypot(px - ax - k * dx, py - ay - k * dy);
}

/* Rounds the corners of a [lon, lat, ...] line, cutting at most `most` degrees from each side */
export function rounded(line, most) {
  let p = [[line[0], line[1]]];
  for (let i = 2; i < line.length; i += 2) {
    const last = p[p.length - 1][0]; // keep longitudes continuous across the date line
    p.push([last + ((((line[i] - last + 540) % 360) + 360) % 360) - 180, line[i + 1]]);
  }
  for (let pass = 0; pass < 3; pass++) {
    const out = [p[0]];
    for (let i = 1; i < p.length - 1; i++)
      for (const q of [p[i - 1], p[i + 1]]) {
        const dx = q[0] - p[i][0],
          dy = q[1] - p[i][1],
          k = Math.min(0.25, most / 2 ** pass / (Math.hypot(dx, dy) || 1));
        out.push([p[i][0] + dx * k, p[i][1] + dy * k]);
      }
    out.push(p[p.length - 1]);
    p = out;
  }
  return p.flat();
}

/* Drops points closer together than `gap` degrees; the ends stay */
export function thinned(line, gap) {
  const out = [line[0], line[1]];
  for (let i = 2; i < line.length - 2; i += 2)
    if (Math.hypot(line[i] - out[out.length - 2], line[i + 1] - out[out.length - 1]) >= gap)
      out.push(line[i], line[i + 1]);
  out.push(line[line.length - 2], line[line.length - 1]);
  return out;
}

/* Colour steps from short to long, on a logarithmic length scale */
export const COLOURS = ['#4fe3c1', '#4cc9f0', '#5b9dff', '#8f86ff', '#d27bff', '#ff86b7'];
export const colourStep = (km) =>
  Math.max(0, Math.min(COLOURS.length - 1, Math.floor((Math.log10(km) - 2) / (2.2 / COLOURS.length))));

const FADES = [0.18, 0.5, 1]; // strength near the globe's edge, further in, and facing the viewer

/* `app` is what main.js offers: view(), test() = which cables the open layer shows, lite(), calm(), wake() */
const REST = 90; // pause between two lights on the same cable, in degrees

export async function startCables(app) {
  const lite = app.lite();
  const data = await get('/cables.json').then((r) => r.json());
  const cables = data.cables.map((c) => ({
    ...c,
    title: c.name || 'Unnamed cable',
    step: colourStep(c.km),
    paths: c.lines.map((l) =>
      toVectors(thinned(rounded(l, c.estimated ? 3 : 0.8), lite ? 0.9 : 0.25), lite ? 5 : STEP),
    ),
  }));
  const canvas = $('sky'),
    screen = canvas.getContext('2d'),
    still = document.createElement('canvas'), // the lines without the moving lights
    g = still.getContext('2d'),
    card = $('card');
  let chosen = null,
    rough = false; // the lines were last drawn without their glow

  /* Lights that travel along the longer cables: distance along each path, in degrees */
  const runners = [];
  for (const c of cables)
    for (const p of c.paths) {
      const along = new Float32Array(p.length / 3);
      for (let i = 3; i < p.length; i += 3)
        along[i / 3] = along[i / 3 - 1] + Math.hypot(p[i] - p[i - 3], p[i + 1] - p[i - 2], p[i + 2] - p[i - 1]) / RAD;
      const length = along[along.length - 1];
      if (length > 15) runners.push({ c, p, along, length, offset: (runners.length * 37.7) % (length + REST) });
    }

  /* Returns a function that places point i of a path: [x, y, depth], where depth above 0 is in sight */
  function projector(V) {
    const cl = Math.cos(V.lat),
      sl = Math.sin(V.lat),
      co = Math.cos(V.lon),
      so = Math.sin(V.lon),
      edge = 1 / DIST;
    return (X, Y, H) => {
      const z = X * co + Y * so,
        Z = H * sl + z * cl,
        k = (F / (DIST - Z)) * V.r;
      return [V.x + (Y * co - X * so) * k, V.y - (H * cl - z * sl) * k, (Z - edge) / (1 - edge)];
    };
  }
  /* Calls piece(x0, y0, x1, y1, depth) for every visible piece of a cable */
  function walk(cable, V, piece) {
    const at = projector(V);
    for (const p of cable.paths) {
      let a = at(p[0], p[1], p[2]);
      for (let i = 3; i < p.length; i += 3) {
        const b = at(p[i], p[i + 1], p[i + 2]);
        if (a[2] > 0 && b[2] > 0) piece(a[0], a[1], b[0], b[1], Math.min(a[2], b[2]));
        a = b;
      }
    }
  }
  const visible = () => cables.filter(app.test);
  function size(c, w, h) {
    if (c.width !== w || c.height !== h) {
      c.width = w;
      c.height = h;
    }
  }
  function drawLines(V, d, quick) {
    g.setTransform(d, 0, 0, d, 0, 0);
    g.globalCompositeOperation = 'source-over';
    g.clearRect(0, 0, innerWidth, innerHeight);
    g.globalCompositeOperation = 'lighter';
    g.lineJoin = lite ? 'bevel' : 'round';
    g.lineCap = lite ? 'butt' : 'round';
    // One path per colour, kind and distance from the edge keeps this quick on old phones
    const groups = new Map();
    const add = (c, colour) =>
      walk(c, V, (x0, y0, x1, y1, depth) => {
        const fade = depth < 0.12 ? 0 : depth < 0.3 ? 1 : 2,
          key = `${colour}|${c.estimated ? 1 : 0}|${fade}`;
        let q = groups.get(key);
        if (!q)
          groups.set(key, (q = { path: new Path2D(), colour, dots: c.estimated, fade: FADES[fade], x: NaN, y: NaN }));
        if (q.x !== x0 || q.y !== y0) q.path.moveTo(x0, y0);
        q.path.lineTo(x1, y1);
        q.x = x1;
        q.y = y1;
      });
    const paint = (strength, wide) => {
      for (const q of groups.values()) {
        g.strokeStyle = q.colour;
        const layer = (width, alpha, dash) => {
          g.setLineDash(dash);
          g.lineWidth = width * wide;
          g.globalAlpha = Math.min(1, alpha * q.fade * strength);
          g.stroke(q.path);
        };
        if (q.dots) {
          if (!lite) layer(3.5, 0.07, []);
          layer(1.5, 0.85, lite ? [1.5, 3.5 * wide] : [0.01, 4.5 * wide]);
        } else {
          if (!lite) layer(9, 0.045, []);
          if (!quick) layer(4, 0.13, []);
          layer(1.1, 0.8, []);
        }
      }
    };
    for (const c of visible()) if (c !== chosen) add(c, COLOURS[c.step]);
    paint(chosen ? 0.3 : 1, 1);
    if (chosen) {
      groups.clear();
      add(chosen, COLOURS[chosen.step]);
      paint(1.5, 1.7);
      groups.clear();
      if (!chosen.estimated) add(chosen, '#ffffff');
      paint(0.6, 0.9);
    }
    g.setLineDash([]);
    g.globalAlpha = 1;
  }
  function drawLights(V, d, now) {
    const at = projector(V),
      tail = 4,
      show = visible();
    screen.setTransform(d, 0, 0, d, 0, 0);
    screen.globalCompositeOperation = 'lighter';
    screen.lineCap = 'round';
    for (const { c, p, along, length, offset } of runners) {
      if (chosen ? c !== chosen : !show.includes(c)) continue;
      const head = (offset + (now / 1000) * 7) % (length + REST);
      if (head > length + tail) continue;
      const spot = (s) => {
        let lo = 0,
          hi = along.length - 1;
        while (hi - lo > 1) {
          const m = (lo + hi) >> 1;
          if (along[m] <= s) lo = m;
          else hi = m;
        }
        const k = Math.max(0, Math.min(1, (s - along[lo]) / (along[hi] - along[lo] || 1))),
          i = lo * 3,
          j = hi * 3;
        return at(p[i] + (p[j] - p[i]) * k, p[i + 1] + (p[j + 1] - p[i + 1]) * k, p[i + 2] + (p[j + 2] - p[i + 2]) * k);
      };
      let a = null;
      for (let n = 0; n <= 5; n++) {
        const s = head - tail + (tail * n) / 5;
        const b = s >= 0 && s <= length ? spot(s) : null;
        if (a && b && a[2] > 0.05 && b[2] > 0.05) {
          const alpha = (n / 5) ** 1.5 * Math.min(1, b[2] * 3);
          for (const [width, colour, k] of [
            [4, COLOURS[c.step], 0.35],
            [1.3, '#ffffff', 0.75],
          ]) {
            screen.lineWidth = width;
            screen.strokeStyle = colour;
            screen.globalAlpha = alpha * k;
            screen.beginPath();
            screen.moveTo(a[0], a[1]);
            screen.lineTo(b[0], b[1]);
            screen.stroke();
          }
        }
        a = b;
      }
    }
    screen.globalAlpha = 1;
    screen.globalCompositeOperation = 'source-over';
  }
  /* Called every frame; `moved` = the globe turned or the choice changed, so the lines are drawn again */
  function frame(now, moved) {
    if (!moved && !rough && app.calm()) return;
    const V = app.view(),
      d = V.density || Math.min(devicePixelRatio || 1, lite ? 1.5 : 2),
      w = Math.round(innerWidth * d),
      h = Math.round(innerHeight * d);
    if (still.width !== w || still.height !== h) moved = true;
    size(still, w, h);
    size(canvas, w, h);
    // Old phones skip the glow while the globe turns and add it once it rests
    const quick = lite && moved && !V.density;
    if (moved || rough) drawLines(V, d, quick);
    rough = quick;
    screen.setTransform(1, 0, 0, 1, 0, 0);
    screen.clearRect(0, 0, w, h);
    screen.drawImage(still, 0, 0);
    if (!app.calm()) drawLights(V, d, now);
  }
  function nearest(x, y, reach) {
    const V = app.view();
    let best = null;
    for (const c of visible())
      walk(c, V, (x0, y0, x1, y1) => {
        const k = toSegment(x, y, x0, y0, x1, y1);
        if (k < reach) {
          reach = k;
          best = c;
        }
      });
    return best;
  }

  function close() {
    if (!chosen) return;
    chosen = null;
    card.hidden = true;
    app.wake();
  }
  function choose(c) {
    chosen = c;
    const x = el('button', '×', 'x');
    x.setAttribute('aria-label', 'Close');
    x.onclick = close;
    const facts = el('dl');
    for (const [k, v] of [
      ['Length drawn', `${c.km.toLocaleString('en')} km`],
      ['Operator', c.operator || 'not recorded'],
      ['Route', c.estimated ? 'estimated' : 'mapped'],
    ])
      facts.append(el('dt', k), el('dd', v));
    const note = c.estimated
      ? 'The real path is not in the open data. The dots only join its landing towns by sea.'
      : 'Drawn by OpenStreetMap contributors. It may be simplified, and the cable may no longer be in use.';
    card.classList.remove('place');
    card.replaceChildren(x, el('h2', c.title), facts, el('p', note));
    card.hidden = false;
    card.scrollTop = 0;
    app.wake();
  }
  addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !document.body.classList.contains('bare')) close();
  });

  const made = new Date(data.date);
  return {
    frame,
    close,
    label: (x, y) => nearest(x, y, 9)?.title,
    tap(x, y) {
      const c = nearest(x, y, 18);
      if (c) choose(c);
      else close();
    },
    summary: () => `${visible().length} cables, map data from ${dayName(made)} ${made.getUTCFullYear()}`,
  };
}
