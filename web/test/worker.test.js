import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import test from 'node:test';

// Cloudflare's runtime provides this module; the router only needs the class to exist.
const stub = 'data:text/javascript,export class DurableObject {}';
registerHooks({
  resolve: (name, context, next) =>
    name === 'cloudflare:workers' ? { url: stub, shortCircuit: true } : next(name, context),
});
const { default: worker } = await import('../worker/index.js');

const env = {
  ASSETS: { fetch: () => new Response('asset') },
  METEOSAT: { idFromName: (n) => n, get: () => ({ fetch: () => new Response('cache') }) },
};
const ask = async (path, init) => {
  const r = await worker.fetch(new Request('https://example.test' + path, init), env);
  return [r.status, await r.text()];
};

test('the Meteosat cache is only asked for valid tiles', async () => {
  const t = '1798687800000';
  assert.deepEqual(await ask('/api/meteosat/m9'), [200, 'cache']);
  assert.deepEqual(await ask(`/api/meteosat/m12/${t}/0/1`), [200, 'cache']);
  for (const bad of ['m9/123/0/0', `m9/${t}/-6/0`, `m12/${t}/0/9`, `m1/${t}/0/0`, `m9/${t}/0`])
    assert.equal((await ask('/api/meteosat/' + bad))[0], 404, bad);
  assert.equal((await ask('/api/meteosat/m9', { method: 'POST' }))[0], 405);
  assert.deepEqual(await ask('/'), [200, 'asset']);
});

test('the timer starts the update job only when a token is set', async (t) => {
  const calls = [];
  let status = 204;
  t.mock.method(console, 'warn', () => {});
  t.mock.method(console, 'log', () => {});
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    calls.push([url, init]);
    return new Response(null, { status });
  });
  assert.equal(await worker.scheduled({}, { GITHUB_REPO: 'a/b' }), false);
  assert.equal(calls.length, 0);
  const set = { GITHUB_REPO: 'a/b', GITHUB_TOKEN: 'secret' };
  assert.equal(await worker.scheduled({}, set), true);
  assert.equal(calls[0][0], 'https://api.github.com/repos/a/b/actions/workflows/aerosol-live.yml/dispatches');
  assert.equal(calls[0][1].headers.authorization, 'Bearer secret');
  assert.deepEqual(JSON.parse(calls[0][1].body), { ref: 'main', inputs: { only_if_new: 'true' } });
  status = 403;
  await assert.rejects(worker.scheduled({}, set), (e) => /403/.test(e.message) && !/secret/.test(e.message));
});
