/* Live satellites: positions are calculated in the browser (SGP4) from public orbit data.
   Loaded by main.js the first time a satellite group is opened. */
import { json2satrec } from '../vendor/satellite.js';
import { picture } from './archive.js';
import { SWATH, box, covered, shot } from './gibs.js';
import { positionAt, sunAt } from './orbit.js';
import { createPhotos } from './photos.js';
import { createPlaceCard } from './place-card.js';
import { createScene } from './scene.js';
import { createSearch } from './search.js';
import { $, RAD, coords, dayName, dot, el, hourMinute, pad, vec } from '../util.js';

/* `app` is what main.js offers: view, picking, camera moves and air readings */
export async function start(app) {
  const j = await fetch('/data/sats.json').then((r) => {
    if (!r.ok) throw Error('sats ' + r.status);
    return r.json();
  });
  const sats = j.sats
    .map((s) => ({
      ...s,
      rec: json2satrec(s.omm),
      color: app.kinds.find((k) => k.kind === s.kind).accent,
      trail: [],
      next: 0,
    }))
    .filter((s) => positionAt(s, Date.now()));
  const state = { rp: null, sel: null, spot: null, path: null, pathAt: 0 };
  let ahead = 0,
    ff = false,
    drawn = 0,
    sunV = sunAt(Date.now()),
    shownAt = 0,
    token = 0;
  const current = () => token,
    photos = createPhotos({ sats, lite: app.lite, current }),
    { passes } = photos,
    { draw, visible } = createScene({ app, sats, state });
  const now = () => (state.rp ? state.rp.T : Date.now() + ahead * 6e4);

  const PRE = 210,
    POST = 100,
    RUN = 11000; // seconds shown before and after the photo; milliseconds the replay takes
  async function replay(r, btn) {
    const me = token,
      p = r.pass;
    btn.disabled = true;
    btn.textContent = 'Loading';
    const big = SWATH[p.s.name] > 5,
      bb = box(state.spot.la, state.spot.lo, big ? 15 : 6),
      im = new Image();
    im.crossOrigin = 'anonymous';
    const strip = !r.x || (await covered(r.layer, box(state.spot.la, state.spot.lo, 0.5), r.time).catch(() => 0)) > 0.1;
    if (me !== token) return;
    im.src = !strip
      ? picture(r.x, bb, app.lite() ? 700 : 1400, 'png')
      : shot(r.layer, bb, r.time, (big ? 1024 : 1400) / (app.lite() ? 2 : 1));
    await Promise.race([im.decode().catch(() => {}), new Promise((k) => setTimeout(k, 9000))]);
    btn.disabled = false;
    btn.textContent = 'Replay';
    if (me !== token || !app.active()) return;
    ahead = 0;
    slider.value = 0;
    setFF(false);
    state.rp = {
      p,
      bb,
      img: im.complete && im.naturalWidth ? im : null,
      t0: performance.now(),
      T: p.t - PRE * 1000,
      next: p.t - PRE * 1000,
      swept: [],
    };
    document.body.classList.add('replay');
    app.look(state.spot.la, state.spot.lo, big ? 2.4 : 4.5);
    app.relayout();
    shownAt = 0;
    app.wake();
  }
  function stopReplay() {
    if (!state.rp) return;
    state.rp = null;
    for (const s of sats) s.next = 0;
    document.body.classList.remove('replay');
    if (state.spot) app.look(state.spot.la, state.spot.lo, 1);
    app.relayout();
    shownAt = 0;
    app.wake();
  }
  $('stop').onclick = stopReplay;
  const nearest = (x, y, d = 24) => {
    let best = null;
    for (const s of sats)
      if (s.xy && visible(s)) {
        const k = Math.hypot(s.xy.x - x, s.xy.y - y);
        if (k < d) {
          d = k;
          best = s;
        }
      }
    return best;
  };

  /* ---------- clock ---------- */
  const slider = $('ahead'),
    setFF = (v) => {
      ff = v;
      $('ff').textContent = v ? 'Pause' : ahead ? 'Back to now' : 'Fast-forward';
    };
  slider.oninput = () => {
    ahead = +slider.value;
    setFF(false);
    app.wake();
  };
  $('ff').onclick = () => {
    if (ff) setFF(false);
    else if (ahead) {
      ahead = 0;
      slider.value = 0;
      setFF(false);
    } else setFF(true);
    app.wake();
  };
  function clock() {
    const d = new Date(now());
    $('sdate').textContent = `${dayName(d)} ${d.getUTCFullYear()}`;
    $('shour').textContent =
      `${hourMinute(d)}:${pad(d.getUTCSeconds())} UTC${state.rp ? '' : ahead ? ` (+${Math.floor(ahead / 60)}:${pad(Math.floor(ahead % 60))})` : ''}`;
    $('dot').className = ahead || state.rp ? 'off' : '';
    if (state.rp) {
      const k = Math.round((state.rp.T - state.rp.p.t) / 1000);
      $('rtext').textContent =
        `Replay: ${state.rp.p.s.name}, ${k < 0 ? `photo in ${Math.floor(-k / 60)}:${pad(-k % 60)}` : 'photo taken'}`;
    }
    const age = (Date.now() / 1000 - j.fetched) / 86400;
    $('scredit').textContent =
      `Positions calculated from CelesTrak orbit data${age > 4 ? `, ${Math.round(age)} days old, so they may be off` : ''}. Daylight side: ${app.photo.day ? `${app.photo.who} photos of ${dayName(new Date(app.photo.day))}` : 'loading'}, NASA GIBS. Places: GeoNames.`;
  }

  /* ---------- cards ---------- */
  const card = $('card'),
    close = () => {
      stopReplay();
      token++;
      card.hidden = true;
      state.sel = state.spot = state.path = null;
      app.wake();
    };
  function open(title) {
    token++;
    card.replaceChildren();
    card.classList.remove('place');
    const x = el('button', '×', 'x');
    x.setAttribute('aria-label', 'Close');
    x.onclick = close;
    card.append(x, el('h2', title));
    card.hidden = false;
    card.scrollTop = 0;
    app.wake();
    return token;
  }
  addEventListener('keydown', (e) => {
    if (e.key !== 'Escape' || card.hidden || document.body.classList.contains('bare')) return;
    if (state.rp) stopReplay();
    else close();
  });
  function pickSat(s) {
    state.sel = s;
    state.spot = state.path = null;
    open(s.name);
    const geo = s.omm.MEAN_MOTION < 2;
    card.append(el('p', s.does + '.'));
    const dl = el('dl');
    s.dd = {};
    for (const [k, n] of [
      ['h', 'Height'],
      ['v', 'Speed'],
      ['p', 'Above'],
      ['l', 'Below it'],
      ['o', 'One orbit'],
    ]) {
      s.dd[k] = el('dd');
      dl.append(el('dt', n), s.dd[k]);
    }
    s.dd.o.textContent = geo ? 'one day, matching Earth' : Math.round(1440 / s.omm.MEAN_MOTION) + ' minutes';
    card.append(dl);
    if (geo) card.append(el('p', 'It stays over one state.spot, much farther out than drawn here.'));
    const b = el('button', s.kind === 'photo' || geo ? 'Latest photo below it' : 'Latest photo of the ground below it');
    b.style.cssText = 'margin-top:12px;min-height:40px;text-decoration:underline;text-underline-offset:4px';
    b.onclick = () => {
      const p = positionAt(s, now());
      pickPlace(p.la / RAD, p.lo / RAD);
    };
    card.append(b);
    facts();
  }
  function facts() {
    if (!state.sel || card.hidden) return;
    const p = positionAt(state.sel, now());
    if (!p) return;
    state.sel.dd.h.textContent = Math.round(p.h).toLocaleString('en') + ' km';
    state.sel.dd.v.textContent = Math.round(p.v * 3600).toLocaleString('en') + ' km/h';
    state.sel.dd.p.textContent = coords(p.la / RAD, p.lo / RAD);
    const e = dot(vec(p.la, p.lo), sunV);
    state.sel.dd.l.textContent = e > 0.1 ? 'daylight' : e < -0.1 ? 'night' : 'twilight';
  }

  const select = (la, lo) => {
    state.sel = null;
    state.path = null;
    stopReplay();
    state.spot = { la, lo };
  };
  const pickPlace = createPlaceCard({ app, card, photos, open, current, select, replay }),
    { loadCities } = createSearch({ app, card, open, pickPlace });

  /* Opens a shared link: lat,lon / satellite / time */
  async function openLink([pos, who, time]) {
    const [la, lo] = (pos || '').split(',').map(Number);
    if (!pos || !(Math.abs(la) <= 90) || !(Math.abs(lo) <= 180)) return;
    const n = (who || '').replace(/_/g, ' '),
      t = Date.parse(time),
      good = SWATH[n] && t > Date.UTC(2024, 0) && t < Date.now() + 6e5,
      name = (await loadCities()).find((c) => c[1] === la && c[2] === lo)?.[0];
    app.look(la, lo);
    let want = who === 'timelapse' ? { lapse: true } : null;
    if (good) {
      const me = ++token,
        p = (await passes([n], la, lo, t - 18e5, t + 18e5, 9, me)).sort(
          (a, b) => Math.abs(a.t - t) - Math.abs(b.t - t),
        )[0];
      if (me !== token) return;
      want = { who: n, t, pass: p };
    }
    pickPlace(la, lo, name, want);
  }

  clock();
  return {
    show(v) {
      if (!v) {
        close();
        setFF(false);
      } else {
        stopReplay();
        if (state.sel && !visible(state.sel)) close();
        clock();
      }
      drawn = 0;
    },
    sun: () => sunV,
    day: () => (state.rp ? 0.1 : 1),
    time: () => new Date(now()),
    near: (x, y) => (state.rp ? null : nearest(x, y)),
    open: openLink,
    tap(x, y) {
      if (state.rp) return;
      const s = nearest(x, y);
      if (s) return pickSat(s);
      const p = app.pickLL(x, y);
      if (p) pickPlace(p[0], p[1]);
      else if (!card.hidden) close();
    },
    /* Called every animation frame; returns true when the globe itself needs redrawing */
    frame(t, dt, moved) {
      if (ff) {
        ahead = Math.min(180, ahead + dt);
        slider.value = ahead;
        if (ahead >= 180) setFF(false);
      }
      if (state.rp) {
        const u = (performance.now() - state.rp.t0) / RUN;
        if (u > 1.25) {
          stopReplay();
          return true;
        }
        state.rp.T = state.rp.p.t + (Math.min(u, 1) * (PRE + POST) - PRE) * 1000;
      }
      let need = false;
      if (t - shownAt > 250) {
        shownAt = t;
        clock();
        sunV = sunAt(now());
        facts();
        need = ff || !!state.rp;
      }
      if (moved || ff || state.rp || t - drawn > 100) {
        drawn = t;
        draw(now());
      }
      return need;
    },
    debug: { sats, at: positionAt, passes: (n, a, o, x, y) => passes(n, a, o, x, y, 9, token) },
  };
}
