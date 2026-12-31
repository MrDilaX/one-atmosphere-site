/* The real sky behind the globe: Hipparcos stars and the Milky Way. */
import { get } from './util.js';
import { GLOW_FRAGMENT, GLOW_VERTEX, STAR_FRAGMENT, STAR_VERTEX } from './shaders.js';

export function createStars(gl, sh, par, vao0) {
  const sky3 = { n: 0, t: 0 },
    prog = (v, f) => {
      const p = gl.createProgram();
      gl.attachShader(p, sh(gl.VERTEX_SHADER, '#version 300 es\n' + v));
      gl.attachShader(p, sh(gl.FRAGMENT_SHADER, '#version 300 es\nprecision highp float;\n' + f));
      gl.linkProgram(p);
      return p;
    };
  async function load(lite) {
    const [buf, mw] = await Promise.all([
      get(lite ? '/stars-lo.bin' : '/stars.bin').then((r) => r.arrayBuffer()),
      get('/milkyway.webp')
        .then((r) => r.blob())
        .then((b) => createImageBitmap(b)),
    ]);
    sky3.vao = gl.createVertexArray();
    gl.bindVertexArray(sky3.vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, buf, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.UNSIGNED_SHORT, true, 6, 0);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 2, gl.UNSIGNED_BYTE, true, 6, 4);
    gl.bindVertexArray(vao0);
    gl.activeTexture(gl.TEXTURE4);
    gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB8, gl.RGB, gl.UNSIGNED_BYTE, mw);
    par(gl.TEXTURE_2D, gl.LINEAR, gl.REPEAT);
    mw.close();
    sky3.stars = prog(STAR_VERTEX, STAR_FRAGMENT);
    sky3.glow = prog(GLOW_VERTEX, GLOW_FRAGMENT);
    for (const k of ['stars', 'glow'])
      sky3[k + 'U'] = Object.fromEntries(
        ['M', 'S', 'd', 'on', 'mw', 'ui'].map((n) => [n, gl.getUniformLocation(sky3[k], n)]),
      );
    sky3.n = buf.byteLength / 6;
    sky3.t = performance.now();
  }
  /* The stars drift much less than the globe turns, so dragging and spinning stay calm to watch */
  /* V is the view from main.js: globe centre, radius and pixel density */
  function draw({ lat, lon, V }, c, on) {
    const a = 0.1 + lon * 0.08,
      e = 0.43 + lat * 0.08,
      r = -1.15,
      [ca, sa, ce, se, cr, sr] = [Math.cos(a), Math.sin(a), Math.cos(e), Math.sin(e), Math.cos(r), Math.sin(r)];
    const X = [sa, -ca, 0],
      Y = [-se * ca, -se * sa, ce],
      Z = [-ce * ca, -ce * sa, -se],
      mix2 = (p, q, s, t) => p.map((v, i) => v * s + q[i] * t),
      M = [...mix2(X, Y, cr, sr), ...mix2(X, Y, -sr, cr), ...Z];
    const f = 3 * V.r * V.d,
      S = [(2 * f) / c.width, (2 * f) / c.height, 1 / c.width, 1 / c.height];
    for (const k of ['glow', 'stars']) {
      const U = sky3[k + 'U'];
      gl.useProgram(sky3[k]);
      gl.uniformMatrix3fv(U.M, false, M);
      gl.uniform4fv(U.S, S);
      gl.uniform1f(U.on, on);
      if (k === 'glow') {
        gl.uniform1i(U.mw, 4);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
      } else {
        gl.uniform1f(U.d, V.d);
        gl.uniform1f(
          U.ui,
          V.x > innerWidth / 2 - 1 && innerWidth > 820 && innerWidth > innerHeight ? 720 / innerWidth - 1 : -3,
        );
        gl.uniform1f(U.on, V.x > innerWidth / 2 - 1 && innerWidth > innerHeight ? on : on * 0.7);
        gl.enable(gl.BLEND);
        gl.blendFunc(gl.ONE, gl.ONE);
        gl.bindVertexArray(sky3.vao);
        gl.drawArrays(gl.POINTS, 0, sky3.n);
        gl.bindVertexArray(vao0);
      }
    }
  }

  return {
    load,
    draw,
    get ready() {
      return sky3.n > 0;
    },
    get since() {
      return sky3.t;
    },
  };
}
