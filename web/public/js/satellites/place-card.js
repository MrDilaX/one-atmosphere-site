/* The card for a place: photos, share links, air readings, time-lapse and the 7-day list. */
import { HALF, clarity, kmBox, picture, recent, years } from './archive.js';
import { covered, same, shot, src } from './gibs.js';
import { coords, dayName, el, hourMinute } from '../util.js';

/* open(title) starts a new card and returns its number; current() is the number of the card on screen */
export function createPlaceCard({ app, card, photos, open, current, select, replay }) {
  const { passes, wide, closeUp, weather, photoSize, scenes, ofPass, sharpShot, passShot } = photos;
  async function pickPlace(la, lo, name, want) {
    select(la, lo);
    const me = open(name || coords(la, lo)),
      cache = {};
    let turn = 0,
      shown = null,
      week = [];
    const tabs = el('div', null, 'tabs'),
      pic = el('div', null, 'shot'),
      step = el('div', null, 'step'),
      cap = el('p'),
      note = el('p', null, 'fine'),
      acts = el('div', null, 'acts'),
      air = el('div', null, 'air');
    card.append(tabs, pic, step, cap, note, acts, air);
    const mark = (b) => [...tabs.children].forEach((x) => x.setAttribute('aria-pressed', x === b)),
      wait = () => {
        const n = ++turn;
        shown = null;
        pic.replaceChildren(el('span', 'Looking for the newest photo'));
        cap.textContent = note.textContent = '';
        acts.replaceChildren();
        air.replaceChildren();
        steps();
        return n;
      };
    function steps() {
      const k = week.findIndex((w) => same(w.r, shown));
      step.replaceChildren();
      for (const w of week) w.row.firstChild.setAttribute('aria-current', same(w.r, shown));
      if (week.length < 2 || k < 0) return;
      const mk = (txt, i) => {
        const b = el('button', txt);
        b.disabled = !week[i];
        b.onclick = () => choose(i);
        return b;
      };
      step.append(mk('Newer', k - 1), el('span', `${k + 1} of ${week.length}`), mk('Older', k + 1));
    }
    const choose = (i) => {
      if (!week[i]) return;
      mark(null);
      wait();
      show(week[i].r);
    };
    function show(r) {
      const n = turn;
      if (r.none) {
        pic.replaceChildren(el('span', r.none));
        return;
      }
      shown = r;
      steps();
      const im = new Image();
      im.draggable = false;
      im.alt = `Satellite photo of ${name || coords(la, lo)}`;
      const put = (e) => {
        if (n === turn && me === current()) pic.replaceChildren(e);
      };
      pic.replaceChildren(el('span', 'Loading the photo'));
      im.onload = () => put(im);
      im.onerror = () => put(el('span', 'The photo did not load. Try again in a moment.'));
      im.src = src(r);
      cap.textContent = `${r.who}, ${r.when}`;
      note.textContent = r.note;
      if (r.pass) {
        const b = el('button', 'Replay the pass');
        b.onclick = () => replay(r, b);
        acts.append(b);
      }
      const sh = el('button', 'Share');
      sh.onclick = () => share(r, sh);
      const a = el('a', 'Open full size');
      a.href = r.full || shot(r.layer, r.bb, r.time, 2048).replace('image/png', 'image/jpeg');
      if (r.file) {
        a.textContent = 'Save picture';
        a.download = r.file;
      }
      a.target = '_blank';
      a.rel = 'noopener';
      acts.append(sh, a);
      if (r.at) airFor(r, n);
    }
    async function airFor(r, n) {
      const h = el('h3', 'The air at that moment'),
        p = el('p', 'Reading the air data');
      air.replaceChildren(h, p);
      let d;
      try {
        d = await app.air(la, lo, r.at);
      } catch {
        d = { none: 'The air data did not load.' };
      }
      if (n !== turn || me !== current()) return;
      if (d.none) {
        p.textContent = d.none;
        return;
      }
      const best = d.rows.filter((x) => x.group === 'aerosol').sort((x, y) => y.pct - x.pct)[0],
        rain = d.rows.find((x) => x.id === 'rain'),
        say = [];
      say.push(
        best.pct >= 90
          ? `${best.name} was high here: above ${best.pct}% of the globe.`
          : 'Nothing in the air stood out here.',
      );
      if (rain?.v >= 0.1) say.push('It was raining or snowing.');
      p.textContent = say.join(' ');
      const dl = el('dl');
      for (const x of d.rows) dl.append(el('dt', x.name), el('dd', x.text));
      const m = el('details');
      m.append(
        el('summary', 'All readings'),
        dl,
        el(
          'p',
          `NASA GEOS-FP model, ${dayName(d.time)} ${hourMinute(d.time)} UTC, for the area around this point.`,
          'fine',
        ),
      );
      air.append(m);
    }
    async function share(r, b) {
      const url =
          `${location.origin}/#satellites/${la.toFixed(2)},${lo.toFixed(2)}` +
          (r.lapse
            ? '/timelapse'
            : r.pass
              ? `/${r.who.replace(/ /g, '_')}/${new Date(r.at).toISOString().slice(0, 16)}Z`
              : ''),
        title = `${name || coords(la, lo)} from space${r.lapse ? ', year by year' : r.pass ? `, ${r.who}, ${r.when}` : ''}`;
      if (navigator.share) {
        try {
          await navigator.share({ title, url });
          return;
        } catch (e) {
          if (e.name === 'AbortError') return;
        }
      }
      try {
        await navigator.clipboard.writeText(url);
        b.textContent = 'Link copied';
        setTimeout(() => {
          b.textContent = 'Share';
        }, 2500);
      } catch {
        const i = el('input');
        i.readOnly = true;
        i.value = url;
        i.setAttribute('aria-label', 'Link to share');
        acts.append(i);
        i.select();
      }
    }
    /* One clear photo a year, played as a loop */
    async function lapse(b) {
      mark(b);
      const n = wait(),
        dead = () => n !== turn || me !== current(),
        msg = el('span', 'Searching ten years of photos');
      pic.replaceChildren(msg);
      let list;
      try {
        list = await (cache[3] ??= years(
          la,
          lo,
          (d, all) => {
            if (!dead()) msg.textContent = `Finding a clear photo for each year: ${d} of ${all}`;
          },
          () => me !== current(),
        ));
      } catch (e) {
        console.warn(e);
        delete cache[3];
        if (!dead()) pic.replaceChildren(el('span', 'The photo archive did not answer. Try again in a moment.'));
        return;
      }
      if (dead()) return;
      if (list.length < 3) {
        pic.replaceChildren(el('span', 'Not enough clear photos here for a time-lapse.'));
        return;
      }
      msg.textContent = 'Loading the photos';
      const bb = kmBox(la, lo, HALF),
        got = await Promise.all(
          list.map(async (x) => {
            const im = new Image();
            im.draggable = false;
            im.alt = `${name || coords(la, lo)} in ${new Date(x.t).getUTCFullYear()}`;
            im.src = picture(x, bb, photoSize());
            try {
              await im.decode();
              return { x, im };
            } catch {
              return null;
            }
          }),
        );
      if (dead()) return;
      const f = got.filter(Boolean);
      if (f.length < 3) {
        delete cache[3];
        pic.replaceChildren(el('span', 'The photos did not load. Try again in a moment.'));
        return;
      }
      let k = 0,
        run = !matchMedia('(prefers-reduced-motion:reduce)').matches;
      const btn = el('button'),
        bar = el('input'),
        yr = el('span', null, 'year');
      bar.type = 'range';
      bar.min = 0;
      bar.max = f.length - 1;
      bar.step = 1;
      bar.setAttribute('aria-label', 'Year');
      step.replaceChildren(btn, bar);
      pic.replaceChildren(...f.map((v) => v.im), yr);
      const put = (i) => {
          k = i;
          f.forEach((v, j) => {
            v.im.style.opacity = +(j === i);
            v.im.setAttribute('aria-hidden', j !== i);
          });
          const d = new Date(f[i].x.t);
          yr.textContent = d.getUTCFullYear();
          bar.value = i;
          bar.setAttribute('aria-valuetext', yr.textContent);
          cap.textContent = `${f[i].x.who}, ${dayName(d)} ${d.getUTCFullYear()}`;
        },
        set = (v) => {
          run = v;
          btn.textContent = v ? 'Pause' : 'Play';
        };
      btn.onclick = () => set(!run);
      bar.oninput = () => {
        set(false);
        put(+bar.value);
      };
      put(0);
      set(run);
      note.textContent = `10 km across, 10 m detail, one clear photo a year from the same orbit. Seasons can differ. Contains modified Copernicus Sentinel data ${new Date(f[0].x.t).getUTCFullYear()}-${new Date(f[f.length - 1].x.t).getUTCFullYear()}.`;
      const sh = el('button', 'Share');
      sh.onclick = () => share({ lapse: true }, sh);
      acts.append(sh);
      let held = 0;
      const go = setInterval(() => {
        if (dead()) return clearInterval(go);
        if (!run || document.hidden) return;
        if (k === f.length - 1 && held++ < 2) return;
        held = 0;
        put((k + 1) % f.length);
      }, 850);
    }
    async function tab(i, b) {
      if (i === 3) return lapse(b);
      mark(b);
      const n = wait();
      let r;
      try {
        r = await (cache[i] ??= [wide, closeUp, weather][i](la, lo, me));
      } catch {
        delete cache[i];
        r = { none: 'The photo service did not answer. Try again in a moment.' };
      }
      if (me !== current() || n !== turn || !r) return;
      show(r);
    }
    ['Latest', 'Close-up', 'Weather', 'Time-lapse'].forEach((n, i) => {
      const b = el('button', n);
      b.onclick = () => tab(i, b);
      tabs.append(b);
    });
    if (want) {
      mark(null);
      wait();
      const n = turn,
        t = want.pass?.t ?? want.t;
      if (want.lapse) tab(3, tabs.children[3]);
      else if (want.who.startsWith('NOAA')) show(passShot(la, lo, want.who, t, want.pass));
      else
        recent(la, lo, t - 65 * 6e4, t + 15 * 6e4)
          .catch(() => [])
          .then((l) => {
            if (n !== turn || me !== current()) return;
            const x = ofPass(l, want.who, t);
            show(x ? sharpShot(la, lo, x, want.pass) : passShot(la, lo, want.who, t, want.pass));
          });
    } else tab(0, tabs.children[0]);
    let sx = null;
    pic.onpointerdown = (e) => {
      sx = [e.clientX, e.clientY];
    };
    pic.onpointerup = (e) => {
      const k = week.findIndex((w) => same(w.r, shown));
      if (sx && k >= 0) {
        const dx = e.clientX - sx[0];
        if (Math.abs(dx) > 40 && Math.abs(dx) > Math.abs(e.clientY - sx[1])) choose(k + (dx < 0 ? 1 : -1));
      }
      sx = null;
    };
    pic.onpointercancel = () => {
      sx = null;
    };

    const t = Date.now(),
      ul = el('ul'),
      h7 = el('h3', 'Photographed in the last 7 days'),
      u7 = el('ul', null, 'week'),
      n7 = el('p', 'Checking each pass', 'fine');
    const h = el('h3', 'Next daylight passes');
    ul.append(el('li', 'Calculating'));
    card.append(h7, u7, n7, h, ul);
    const past = await passes(['NOAA-2', 'Landsat', 'Sentinel-2'], la, lo, t - 7 * 864e5, t, 40, me);
    if (me !== current()) return;
    const one = new Map();
    for (const p of past) {
      const k = p.s.name + passShot(la, lo, p.s.name, p.t, p).time,
        o = one.get(k);
      if (!o || p.d < o.d) one.set(k, p);
    } // NASA keeps one picture per satellite and day
    const arch = await scenes(la, lo).catch(() => []);
    if (me !== current()) return;
    const all7 = [...one.values()]
        .sort((x, y) => y.t - x.t)
        .map((p) => {
          const x = ofPass(arch, p.s.name, p.t);
          return x ? sharpShot(la, lo, x, p) : passShot(la, lo, p.s.name, p.t, p);
        }),
      ok = [];
    let none = 0;
    await Promise.all(
      [0, 1, 2, 3].map(async (w) => {
        for (let i = w; i < all7.length; i += 4) {
          const w7 = all7[i];
          if (w7.x) {
            const m = await clarity(w7.x, la, lo).catch(() => null);
            ok[i] = m?.data > 0.6;
            w7.tag = m && m.clear < 0.4 ? ', cloudy' : '';
          } else ok[i] = (await covered(w7.layer, w7.bb, w7.time).catch(() => 0)) > 0.6;
          if (me !== current()) return;
        }
      }),
    );
    if (me !== current()) return;
    week = all7
      .filter((r, i) => ok[i] || (none++, false))
      .map((r) => {
        const row = el('li'),
          b = el('button'),
          im = new Image();
        im.src = r.thumb || shot(r.layer, r.bb, r.time, 48);
        im.alt = '';
        b.append(
          im,
          el('span', r.who + (r.tag || '')),
          el('span', `${dayName(new Date(r.at))} ${hourMinute(new Date(r.at))} UTC`),
        );
        row.append(b);
        u7.append(row);
        return { r, row };
      });
    week.forEach((w, i) => {
      w.row.firstChild.onclick = () => {
        choose(i);
        card.scrollTo({ top: 0, behavior: 'smooth' });
      };
    });
    steps();
    n7.textContent =
      (week.length ? '' : 'No photos yet. ') +
      (none
        ? `${none} more daylight ${none === 1 ? 'pass has' : 'passes have'} no photo here yet.`
        : week.length
          ? 'Times are estimated from the orbits.'
          : 'No daylight passes either.');
    const a = await passes(['NOAA-2'], la, lo, t, t + 1.5 * 864e5, 2, me);
    if (me !== current()) return;
    const list = (p) =>
      ul.replaceChildren(
        ...p
          .sort((x, y) => x.t - y.t)
          .map((x) => {
            const l = el('li', x.s.name),
              d = new Date(x.t);
            l.append(el('span', `${dayName(d)} ${hourMinute(d)} UTC`));
            return l;
          }),
      );
    list(a.slice(0, 2));
    const c = await passes(['Landsat', 'Sentinel-2'], la, lo, t, t + 7 * 864e5, 1, me);
    if (me !== current()) return;
    const all = [...a.slice(0, 2), ...c.slice(0, 3)];
    if (all.length) list(all);
    else ul.replaceChildren(el('li', 'None in the next few days'));
  }

  return pickPlace;
}
