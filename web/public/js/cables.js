/* Submarine cables, drawn on the 2D canvas over the globe. Loaded by main.js when the group is first opened.
   Solid = mapped by OpenStreetMap contributors, dashed = route estimated between landing towns. */
import { $, DIST, RAD, dayName, el, get } from './util.js';

const F = Math.sqrt(DIST * DIST - 1), // camera focal length
  STEP = 2; // longest straight piece in degrees, so lines follow the globe

/* Flat [lon, lat, ...] to unit vectors [x, y, z, ...]; crosses the date line the short way */
export function toVectors(line) {
  const out = [];
  const add = (lo, la) => {
    const c = Math.cos(la * RAD);
    out.push(c * Math.cos(lo * RAD), c * Math.sin(lo * RAD), Math.sin(la * RAD));
  };
  add(line[0], line[1]);
  for (let i = 2; i < line.length; i += 2) {
    const [a, b, , d] = line.slice(i - 2, i + 2),
      dx = ((line[i] - a + 540) % 360) - 180,
      n = Math.max(1, Math.ceil(Math.hypot(dx, d - b) / STEP));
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

/* `app` is what main.js offers: view(), test() = which cables the open layer shows, accent(), wake() */
export async function startCables(app) {
  const data = await get('/cables.json').then((r) => r.json());
  const cables = data.cables.map((c) => ({ ...c, title: c.name || 'Unnamed cable', paths: c.lines.map(toVectors) }));
  const canvas = $('sky'),
    g = canvas.getContext('2d'),
    card = $('card');
  let chosen = null;

  /* Calls piece(x0, y0, x1, y1, joined) for every visible piece of a cable */
  function walk(cable, V, piece) {
    const cl = Math.cos(V.lat),
      sl = Math.sin(V.lat),
      co = Math.cos(V.lon),
      so = Math.sin(V.lon);
    for (const p of cable.paths) {
      let seen = false,
        joined = false,
        x0 = 0,
        y0 = 0;
      for (let i = 0; i < p.length; i += 3) {
        const z = p[i] * co + p[i + 1] * so,
          Z = p[i + 2] * sl + z * cl,
          front = Z > 1 / DIST;
        let x = 0,
          y = 0;
        if (front) {
          const k = (F / (DIST - Z)) * V.r;
          x = V.x + (p[i + 1] * co - p[i] * so) * k;
          y = V.y - (p[i + 2] * cl - z * sl) * k;
        }
        const both = front && seen;
        if (both) piece(x0, y0, x, y, joined);
        joined = both;
        seen = front;
        x0 = x;
        y0 = y;
      }
    }
  }
  function stroke(list, V, dash, width, colour, alpha) {
    g.setLineDash(dash);
    g.lineWidth = width;
    g.strokeStyle = colour;
    g.globalAlpha = alpha;
    g.beginPath();
    for (const c of list)
      walk(c, V, (x0, y0, x1, y1, joined) => {
        if (!joined) g.moveTo(x0, y0);
        g.lineTo(x1, y1);
      });
    g.stroke();
  }
  const visible = () => cables.filter(app.test);
  function draw() {
    const V = app.view(),
      d = V.density || Math.min(devicePixelRatio || 1, 2),
      w = Math.round(innerWidth * d),
      h = Math.round(innerHeight * d);
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }
    g.setTransform(d, 0, 0, d, 0, 0);
    g.globalAlpha = 1;
    g.clearRect(0, 0, innerWidth, innerHeight);
    g.lineJoin = 'round';
    const list = visible(),
      dim = chosen ? 0.35 : 1,
      colour = app.accent();
    for (const estimated of [true, false])
      stroke(
        list.filter((c) => c !== chosen && !!c.estimated === estimated),
        V,
        estimated ? [5, 4] : [],
        1.3,
        colour,
        (estimated ? 0.6 : 0.85) * dim,
      );
    if (chosen) stroke([chosen], V, chosen.estimated ? [7, 4] : [], 3, '#ffffff', 1);
    g.setLineDash([]);
    g.globalAlpha = 1;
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
      ? 'The real path is not in the open data. This line only joins its landing towns by sea.'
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
    draw,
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
