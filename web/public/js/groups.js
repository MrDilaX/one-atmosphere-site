/* Menu entries that are not data layers. The data layers themselves are in /layers.json. */
/* All aerosols together */
export const ALL = {
  id: 'all',
  group: 'aerosol',
  name: 'Together',
  role: 'The whole crowd',
  text: 'All six at once, each in its own colour. Where they mix, the one highest on its own scale leads.',
  home: [12, 40],
  spin: 4,
  accent: '#e8f0f6',
  rim: [0.16, 0.46, 1],
};

/* The satellite groups; `kind` matches the satellites in data/sats.json */
export const SATS = [
  {
    id: 'satellites',
    kind: null,
    name: 'All satellites',
    role: 'The night shift',
    text: 'Real satellites, right where they are now. Tap one to meet it, or tap the ground for its latest photos.',
    accent: '#ffffff',
  },
  {
    id: 'photographers',
    kind: 'photo',
    name: 'Photographers',
    role: 'The ones taking pictures',
    text: 'They circle pole to pole while the Earth turns beneath, so each pass covers a new strip.',
    accent: '#ffd166',
  },
  {
    id: 'weather-watch',
    kind: 'weather',
    name: 'Weather watchers',
    role: 'The lookouts',
    text: 'Some hover over one spot and never look away. Others sweep past every hour and a half.',
    accent: '#6fd3ff',
  },
  {
    id: 'science',
    kind: 'science',
    name: 'Scientists',
    role: 'The specialists',
    text: 'Each one measures a single thing very well: ice, water, gases, soil, or the distant universe.',
    accent: '#b8f28a',
  },
  {
    id: 'stations',
    kind: 'crew',
    name: 'Space stations',
    role: 'The inhabited ones',
    text: 'People are living aboard these right now, crossing the globe in about 90 minutes.',
    accent: '#ff9ecb',
  },
].map((s) => ({ ...s, group: 'sat', home: null, spin: 0, rim: [0.16, 0.46, 1] }));
