/* Colour ramps: interpolated in OKLab so steps look even, on each layer's own power scale. */
const hex = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255);
const toLin = (c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4),
  toS = (c) => ((c = Math.min(1, Math.max(0, c))), c <= 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055);
const lab = (h) => {
  const [r, g, b] = hex(h).map(toLin),
    l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b),
    m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b),
    s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ];
};
const unlab = ([L, a, b]) => {
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3,
    m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3,
    s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ].map(toS);
};

/* One 256-pixel RGBA row per layer. Alpha fades out low values. */
export function buildRamps(LAYERS) {
  const lut = new Uint8Array(256 * LAYERS.length * 4);
  LAYERS.forEach((L, j) => {
    const st = L.stops.map(([p, h]) => [p, lab(h)]);
    for (let i = 0; i < 256; i++) {
      const s = i / 255;
      let k = 0;
      while (k < st.length - 2 && s > st[k + 1][0]) k++;
      const f = (s - st[k][0]) / (st[k + 1][0] - st[k][0]),
        c = unlab(st[k][1].map((v, q) => v + (st[k + 1][1][q] - v) * f));
      lut.set(
        [
          ...c.map((v) => Math.round(v * 255)),
          Math.round(255 * 0.93 * (1 - (1 - Math.max(0, (s - L.fade) / (1 - L.fade))) ** 1.75)),
        ],
        (j * 256 + i) * 4,
      );
    }
  });
  return lut;
}

/* The ramp colour as seen over the dark globe, for the legend */
export const overDark = (lut, j, i) =>
  [4, 6, 17].map((o, k) => {
    const a = lut[(j * 256 + i) * 4 + 3] / 255;
    return Math.round(o * (1 - a) + lut[(j * 256 + i) * 4 + k] * a);
  });
