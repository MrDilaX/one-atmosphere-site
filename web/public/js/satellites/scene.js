/* Draws the satellites, their trails and the pass replay on the 2D canvas over the globe. */
import { SWATH } from './gibs.js';
import { positionAt } from './orbit.js';
import { $, DIST, RAD, dot, vec } from '../util.js';

const RE = 6371,
  F = Math.sqrt(DIST * DIST - 1),
  MAXR = 1.3; // Earth radius in km; camera focal length; highest drawn orbit

/* `state` is shared with index.js: sel = chosen satellite, spot = chosen place, rp = running replay, path = orbit ahead */
export function createScene({ app, sats, state }) {
  const cv = $('sky'),
    g = cv.getContext('2d');
  function project(la, lo, r, V) {
    const c = Math.cos(la),
      y = Math.sin(la),
      x = c * Math.sin(lo - V.lon),
      z = c * Math.cos(lo - V.lon),
      cl = Math.cos(V.lat),
      sl = Math.sin(V.lat);
    const X = r * x,
      Y = r * (y * cl - z * sl),
      Z = r * (y * sl + z * cl),
      k = F / (DIST - Z),
      sx = X * k,
      sy = Y * k;
    return { x: V.x + sx * V.r, y: V.y - sy * V.r, seen: Z > 1 / DIST || Math.hypot(sx, sy) > 1 };
  }
  const radius = (h) => Math.min(1 + h / RE, MAXR),
    visible = (s) => app.kind() === null || s.kind === app.kind();
  function line(pts, V, color, alpha, dash) {
    g.strokeStyle = color;
    g.setLineDash(dash || []);
    g.lineWidth = 1.5;
    let prev = null;
    pts.forEach((p, i) => {
      const q = project(p.la, p.lo, radius(p.h), V);
      if (prev && prev.seen && q.seen) {
        g.globalAlpha = typeof alpha === 'function' ? alpha(i / pts.length) : alpha;
        g.beginPath();
        g.moveTo(prev.x, prev.y);
        g.lineTo(q.x, q.y);
        g.stroke();
      }
      prev = q;
    });
    g.setLineDash([]);
    g.globalAlpha = 1;
  }
  function draw(t) {
    const V = app.view(),
      d = V.density || Math.min(devicePixelRatio || 1, 2),
      W = innerWidth,
      H = innerHeight;
    if (cv.width !== Math.round(W * d) || cv.height !== Math.round(H * d)) {
      cv.width = Math.round(W * d);
      cv.height = Math.round(H * d);
    }
    g.setTransform(d, 0, 0, d, 0, 0);
    g.clearRect(0, 0, W, H);
    g.font = '13px Plex, system-ui, sans-serif';
    g.textBaseline = 'middle';
    if (state.sel) {
      if (!state.path || Math.abs(t - state.pathAt) > 20000) {
        const mins = Math.min(1440 / state.sel.omm.MEAN_MOTION, 110);
        state.path = [];
        for (let m = 0; m <= mins; m += 1.5) {
          const p = positionAt(state.sel, t + m * 6e4);
          if (p) state.path.push(p);
        }
        state.pathAt = t;
      }
      if (state.sel.omm.MEAN_MOTION > 2) line(state.path, V, state.sel.color, (k) => 0.85 * (1 - k * 0.75), [5, 4]);
    }
    if (state.rp) {
      drawReplay(V, d, t);
      g.setTransform(d, 0, 0, d, 0, 0);
    }
    if (state.spot) {
      const q = project(state.spot.la * RAD, state.spot.lo * RAD, 1, V);
      if (q.seen) {
        g.strokeStyle = '#fff';
        g.lineWidth = 1.5;
        g.beginPath();
        g.arc(q.x, q.y, 9, 0, 7);
        g.stroke();
        g.beginPath();
        g.arc(q.x, q.y, 2, 0, 7);
        g.fillStyle = '#fff';
        g.fill();
      }
    }
    const boxes = [];
    for (const s of [...sats].sort((a, b) => (b === state.sel) - (a === state.sel))) {
      s.xy = null;
      if (state.rp ? s !== state.rp.p.s : !visible(s)) continue;
      const p = (s.pos = positionAt(s, t));
      if (!p) continue;
      if (s.omm.MEAN_MOTION > 2) {
        if (Math.abs(t - s.next) > 15000) {
          s.trail = [];
          for (let m = 7; m >= 0; m--) {
            const q = positionAt(s, t - m * 6e4);
            if (q) s.trail.push(q);
          }
          s.next = t;
        }
        line([...s.trail, p], V, s.color, (k) => k * 0.7);
      }
      const q = project(p.la, p.lo, radius(p.h), V);
      if (!q.seen) continue;
      s.xy = q;
      if (s === state.sel) {
        g.strokeStyle = s.color;
        g.lineWidth = 1.5;
        g.beginPath();
        g.arc(q.x, q.y, 10, 0, 7);
        g.stroke();
      }
      g.fillStyle = s.color;
      g.beginPath();
      g.arc(q.x, q.y, 4, 0, 7);
      g.fill();
      const w = g.measureText(s.name).width,
        right = q.x + 14 + w < W,
        b = [right ? q.x + 11 : q.x - 11 - w, q.y - 8, w, 16];
      if (
        s === state.sel ||
        !boxes.some((o) => b[0] < o[0] + o[2] + 4 && b[0] + b[2] + 4 > o[0] && b[1] < o[1] + o[3] && b[1] + b[3] > o[1])
      ) {
        boxes.push(b);
        g.lineWidth = 3;
        g.strokeStyle = 'rgba(0,0,0,.75)';
        g.strokeText(s.name, b[0], q.y);
        g.fillStyle = '#e8f0f6';
        g.fillText(s.name, b[0], q.y);
      }
    }
  }
  /* Ground strip the camera sees at time t: points across the track, plus the direction of travel */
  function strip(s, t) {
    const p = positionAt(s, t),
      q = positionAt(s, t + 5000);
    if (!p || !q) return null;
    const a = vec(p.la, p.lo),
      b = vec(q.la, q.lo),
      k = dot(a, b),
      dir = b.map((v, i) => v - a[i] * k),
      m = Math.hypot(...dir),
      al = dir.map((v) => v / m);
    const n = [a[1] * al[2] - a[2] * al[1], a[2] * al[0] - a[0] * al[2], a[0] * al[1] - a[1] * al[0]],
      w = SWATH[s.name] * RAD,
      pts = [];
    for (let i = 0; i <= 12; i++) {
      const h = w * (i / 6 - 1);
      pts.push(a.map((v, j) => v * Math.cos(h) + n[j] * Math.sin(h)));
    }
    return { a, al, pts };
  }
  function drawReplay(V, d, t) {
    const P = (v) => project(Math.asin(v[2]), Math.atan2(v[1], v[0]), 1, V),
      s = state.rp.p.s,
      c = strip(s, t);
    if (!c) return;
    while (state.rp.next <= t) {
      const q = strip(s, state.rp.next);
      if (q) state.rp.swept.push(q.pts);
      state.rp.next += 8000;
    }
    const rows = [...state.rp.swept, c.pts].map((r) => r.map(P));
    g.save();
    g.fillStyle = s.color;
    g.globalAlpha = 0.12;
    g.beginPath();
    for (let i = 1; i < rows.length; i++)
      for (let k = 1; k < 13; k++) {
        const q = [rows[i - 1][k - 1], rows[i - 1][k], rows[i][k], rows[i][k - 1]];
        if (q.every((v) => v.seen)) {
          g.moveTo(q[0].x, q[0].y);
          for (let m = 1; m < 4; m++) g.lineTo(q[m].x, q[m].y);
          g.closePath();
        }
      }
    g.fill();
    g.globalAlpha = 1;
    // The real photo, laid on the globe and uncovered only where the strip has passed
    if (state.rp.img) {
      g.clip();
      const M = app.lite() ? 9 : 20,
        [x0, y0, x1, y1] = state.rp.bb.split(',').map(Number),
        iw = state.rp.img.width / M,
        ih = state.rp.img.height / M,
        G = [];
      for (let j = 0; j <= M; j++)
        for (let i = 0; i <= M; i++)
          G.push(project((y1 - ((y1 - y0) * j) / M) * RAD, (x0 + ((x1 - x0) * i) / M) * RAD, 1, V));
      for (let j = 0; j < M; j++)
        for (let i = 0; i < M; i++) {
          const A = G[j * (M + 1) + i],
            B = G[j * (M + 1) + i + 1],
            C = G[(j + 1) * (M + 1) + i];
          if (!A.seen || !B.seen || !C.seen) continue;
          g.setTransform(
            (d * (B.x - A.x)) / iw,
            (d * (B.y - A.y)) / iw,
            (d * (C.x - A.x)) / ih,
            (d * (C.y - A.y)) / ih,
            d * A.x,
            d * A.y,
          );
          g.drawImage(state.rp.img, i * iw, j * ih + (j ? 0 : 2), iw, ih - (j ? 0 : 2), 0, 0, iw * 1.05, ih * 1.05);
        }
    }
    g.restore();
    const e = rows[rows.length - 1],
      o = positionAt(s, t),
      q = project(o.la, o.lo, radius(o.h), V);
    g.strokeStyle = s.color;
    g.lineWidth = 2;
    g.beginPath();
    let pen = false;
    for (const v of e) {
      if (!v.seen) {
        pen = false;
        continue;
      }
      pen ? g.lineTo(v.x, v.y) : g.moveTo(v.x, v.y);
      pen = true;
    }
    g.stroke();
    if (q.seen) {
      g.lineWidth = 1;
      g.globalAlpha = 0.6;
      for (const v of [e[0], e[12]])
        if (v.seen) {
          g.beginPath();
          g.moveTo(q.x, q.y);
          g.lineTo(v.x, v.y);
          g.stroke();
        }
      g.globalAlpha = 1;
    }
  }

  return { draw, visible };
}
