import { RAD, dayName, get } from './util.js';

/* Every layer's value at one place and time, and how it ranks against the rest of the globe (area-weighted) */
export function createAir({ LAYERS, TIMES, when, TOP }) {
  const NT = TIMES.length;

  return async function airAt(la, lo, t) {
    let i = 0;
    for (let k = 1; k < NT; k++) if (Math.abs(when[k] - t) < Math.abs(when[i] - t)) i = k;
    if (Math.abs(when[i] - t) > 95 * 6e4)
      return {
        none:
          t > when[NT - 1]
            ? 'NASA has not released the air data for this moment yet.'
            : `Air data here starts on ${dayName(when[0])}, after this photo.`,
      };
    const rows = await Promise.all(
      LAYERS.map(async (L) => {
        const b = await createImageBitmap(await get(`/data/lo/${L.id}/${TIMES[i]}.webp`).then((r) => r.blob())),
          w = b.width,
          h = b.height,
          x = Object.assign(document.createElement('canvas'), { width: w, height: h }).getContext('2d', {
            willReadFrequently: true,
          });
        x.drawImage(b, 0, 0);
        b.close();
        const a = x.getImageData(0, 0, w, h).data,
          px = Math.round(((lo + 180) / 360) * w) % w,
          py = Math.round(((90 - la) / 180) * (h - 1)),
          g = a[(py * w + px) * 4 + 1];
        let less = 0,
          all = 0;
        for (let y = 0; y < h; y++) {
          const c = Math.cos((90 - (y / (h - 1)) * 180) * RAD);
          let n = 0;
          for (let q = y * w * 4 + 1, e = q + w * 4; q < e; q += 4) if (a[q] < g) n++;
          less += n * c;
          all += w * c;
        }
        const v = L.min + (L.max - L.min) * ((g / 255) * TOP) ** L.power;
        return {
          id: L.id,
          name: L.name,
          group: L.group,
          v,
          low: L.min && !g,
          text: `${L.min && !g ? 'under ' + L.min : v.toFixed(L.digits)}${L.unit && ' ' + L.unit}`,
          pct: Math.floor((less / all) * 100),
        };
      }),
    );
    return { rows, time: when[i] };
  };
}
