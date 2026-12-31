/* The "Find a city" box and the "Near me" button. */
import { $, coords, el } from '../util.js';

export function createSearch({ app, card, open, pickPlace }) {
  let cities = null;
  const input = $('place'),
    key = (s) =>
      s
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase()
        .trim();
  const loadCities = () =>
    (cities ??= fetch('/cities.json')
      .then((r) => r.json())
      .catch(() => {
        cities = null;
        return [];
      }));
  const suggest = async () => {
    const q = key(input.value),
      all = await loadCities();
    $('cities').replaceChildren(
      ...(q.length < 2 ? [] : all.filter((c) => key(c[0]).startsWith(q)).slice(0, 8)).map((c) => {
        const o = el('option');
        o.value = c[0];
        return o;
      }),
    );
    const hit = all.find((c) => c[0] === input.value);
    if (hit) go(hit);
  };
  const go = (c) => {
    input.blur();
    app.look(c[1], c[2]);
    pickPlace(c[1], c[2], c[0]);
  };
  input.onfocus = loadCities;
  input.oninput = suggest;
  $('find').onsubmit = async (e) => {
    e.preventDefault();
    const v = input.value,
      m = v.match(/^\s*(-?\d+(?:\.\d+)?)\s*[, ]\s*(-?\d+(?:\.\d+)?)\s*$/);
    if (m && Math.abs(m[1]) <= 90 && Math.abs(m[2]) <= 180) return go([coords(+m[1], +m[2]), +m[1], +m[2]]);
    const all = await loadCities(),
      q = key(v),
      hit = q && (all.find((c) => key(c[0]).startsWith(q)) || all.find((c) => key(c[0]).includes(q)));
    if (hit) go(hit);
    else if (q) {
      open('Place not found');
      card.append(el('p', 'Try a larger city nearby, coordinates like 6.9, 79.9, or tap the globe.'));
    }
  };
  $('here').onclick = () => {
    const no = () => {
      open('Location not available');
      card.append(el('p', 'Your browser did not share it. Search for a city or tap the globe instead.'));
    };
    if (!navigator.geolocation) return no();
    navigator.geolocation.getCurrentPosition((p) => go(['Near you', p.coords.latitude, p.coords.longitude]), no, {
      timeout: 10000,
      maximumAge: 6e5,
    });
  };

  return { loadCities };
}
