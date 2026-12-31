/* Static site plus a small shared cache of EUMETSAT's Meteosat pictures.
   Visitors never ask EUMETSAT directly. Each 30 degree tile of a half-hourly frame is fetched at most once, and
   a budget holds the total to about two requests a minute whatever the traffic (one per satellite). */
import { DurableObject } from 'cloudflare:workers';
export const LAYERS = {
  m12: ['mtg_fd:rgb_geocolour', 0],
  m9: ['msg_iodc:rgb_naturalenhncd', 45.5],
  m9ir: ['msg_iodc:ir108', 45.5],
};
const STEP = 30,
  PX = 1200,
  FRAME = 30 * 6e4,
  CHECK = 5 * 6e4,
  BURST = 12,
  PER_MS = 2 / 6e4,
  KEEP = 2 * FRAME;
const json = (x, s = 200, age = 0) =>
  new Response(JSON.stringify(x), {
    status: s,
    headers: {
      'content-type': 'application/json',
      'cache-control': age ? `public, max-age=${age}` : 'no-store',
      'x-content-type-options': 'nosniff',
    },
  });

export class Meteosat extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    this.busy = new Map();
    this.base = env.EUMETVIEW || 'https://view.eumetsat.int/geoserver';
    this.sql.exec('CREATE TABLE IF NOT EXISTS tiles (k TEXT PRIMARY KEY, layer TEXT, t INTEGER, body BLOB)');
    this.sql.exec('CREATE TABLE IF NOT EXISTS notes (k TEXT PRIMARY KEY, v TEXT)');
  }
  note(k, v) {
    if (v === undefined) {
      const r = this.sql.exec('SELECT v FROM notes WHERE k = ?', k).toArray()[0];
      return r ? JSON.parse(r.v) : null;
    }
    this.sql.exec('INSERT OR REPLACE INTO notes VALUES (?, ?)', k, JSON.stringify(v));
  }
  spend() {
    const now = Date.now(),
      b = this.note('budget') || { n: BURST, at: now },
      n = Math.min(BURST, b.n + (now - b.at) * PER_MS);
    if (n < 1) return false;
    this.note('budget', { n: n - 1, at: now });
    return true;
  }
  once(k, f) {
    if (!this.busy.has(k))
      this.busy.set(
        k,
        f().finally(() => this.busy.delete(k)),
      );
    return this.busy.get(k);
  }
  ask(url) {
    return fetch(url, { headers: { 'user-agent': 'aerosol-globe frame cache' }, signal: AbortSignal.timeout(20000) });
  }

  /* The frames that may be shown, newest first. A new one is taken up at most every half hour. */
  frames(id) {
    return this.once(id, async () => {
      const s = this.note('frames:' + id) || { at: 0, list: [] };
      if (Date.now() - s.at < CHECK || (s.list[0] && Date.now() - s.list[0] < FRAME) || !this.spend()) return s.list;
      s.at = Date.now();
      this.note('frames:' + id, s);
      try {
        const [w, n] = LAYERS[id][0].split(':'),
          r = await this.ask(`${this.base}/${w}/${n}/ows?service=WMS&version=1.3.0&request=GetCapabilities`),
          x = r.ok ? await r.text() : '',
          t = Date.parse((x.match(/<Dimension[^>]*name="time"[^>]*default="([^"]+)"/) || [])[1]);
        if (t && t <= Date.now() && (!s.list[0] || t - s.list[0] >= FRAME)) {
          s.list = [t, ...s.list].slice(0, 2);
          this.note('frames:' + id, s);
          this.sql.exec('DELETE FROM tiles WHERE layer = ? AND t < ?', id, t - KEEP);
        }
      } catch (e) {
        console.warn('frames', id, String(e));
      }
      return s.list;
    });
  }

  async fetch(req) {
    const [id, t, x, y] = new URL(req.url).pathname.split('/').slice(3),
      list = await this.frames(id);
    if (t === undefined) return json({ frames: list }, 200, 60);
    if (!list.includes(+t)) return json({ error: 'unknown frame' }, 404);
    const k = [id, t, x, y].join('/'),
      hit = () => this.sql.exec('SELECT body FROM tiles WHERE k = ?', k).toArray()[0]?.body;
    let b = hit();
    if (!b)
      b = await this.once(k, async () => {
        const again = hit();
        if (again) return again;
        if (!this.spend()) return null;
        try {
          const s = y * STEP,
            w = x * STEP,
            r = await this.ask(
              `${this.base}/wms?service=WMS&version=1.3.0&request=GetMap&layers=${encodeURIComponent(LAYERS[id][0])}&styles=&format=image/jpeg&crs=EPSG:4326&bgcolor=0x000000&bbox=${s},${w},${s + STEP},${w + STEP}&width=${PX}&height=${PX}&time=${new Date(+t).toISOString().slice(0, 19)}Z`,
            );
          if (!r.ok || !/jpeg/.test(r.headers.get('content-type'))) return null;
          const a = await r.arrayBuffer();
          if (a.byteLength > 1.5e6) return null;
          this.sql.exec('INSERT OR REPLACE INTO tiles VALUES (?, ?, ?, ?)', k, id, +t, a);
          return a;
        } catch (e) {
          console.warn('tile', k, String(e));
          return null;
        }
      });
    return b
      ? new Response(b, {
          headers: {
            'content-type': 'image/jpeg',
            'cache-control': 'public, max-age=86400, immutable',
            'x-content-type-options': 'nosniff',
          },
        })
      : json({ error: 'busy, try again in a minute' }, 503);
  }
}

/* Starts the update job on GitHub, whose own timer often runs late or not at all.
   Needs the Worker secret GITHUB_TOKEN; without it nothing is sent. */
export async function startUpdate(env) {
  if (!env.GITHUB_TOKEN || !env.GITHUB_REPO) {
    console.warn('timer: GITHUB_TOKEN or GITHUB_REPO is not set, so no update was started');
    return false;
  }
  const r = await fetch(
    `${env.GITHUB_API || 'https://api.github.com'}/repos/${env.GITHUB_REPO}/actions/workflows/aerosol-live.yml/dispatches`,
    {
      method: 'POST',
      headers: {
        accept: 'application/vnd.github+json',
        authorization: `Bearer ${env.GITHUB_TOKEN}`,
        'content-type': 'application/json',
        'user-agent': 'aerosol-globe timer',
      },
      body: JSON.stringify({ ref: 'main', inputs: { only_if_new: 'true' } }),
      signal: AbortSignal.timeout(20000),
    },
  );
  // Thrown so that the failure shows in Cloudflare's list of past timer runs
  if (!r.ok) throw new Error(`timer: GitHub answered ${r.status}`);
  console.log('timer: update started');
  return true;
}

export default {
  scheduled: (event, env) => startUpdate(env),
  async fetch(req, env) {
    const m = new URL(req.url).pathname.match(/^\/api\/meteosat\/(m12|m9|m9ir)(?:\/(\d{13})\/(-?\d{1,2})\/(-?\d))?$/);
    if (!m)
      return new URL(req.url).pathname.startsWith('/api/') ? json({ error: 'not found' }, 404) : env.ASSETS.fetch(req);
    if (req.method !== 'GET') return json({ error: 'GET only' }, 405);
    if (m[2]) {
      const la = (+m[4] + 0.5) * STEP,
        lo = (+m[3] + 0.5) * STEP;
      if (Math.abs(la) > 80 || Math.abs(lo - LAYERS[m[1]][1]) > 75) return json({ error: 'outside the picture' }, 404);
    }
    return env.METEOSAT.get(env.METEOSAT.idFromName('one')).fetch(req);
  },
};
