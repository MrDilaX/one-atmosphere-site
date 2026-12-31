/* GLSL for the globe and the sky. */

/* Draws one big triangle that covers the screen */
export const FULLSCREEN = `#version 300 es
void main(){ gl_Position = vec4(vec2(gl_VertexID & 1, gl_VertexID >> 1) * 4. - 1., 0, 1); }`;

/* The globe is ray-traced per pixel: night lights, daylight photo, then the data layers.
   N layers, TOP = headroom above each scale maximum, DIST = camera distance. */
export function globeFragment(N, TOP, DIST) {
  return `#version 300 es
precision highp float; precision highp sampler2DArray;
uniform vec2 C; uniform float R, lat0, lon0, tmix; uniform vec3 rim;
uniform float w[${N}], pw[${N}]; uniform vec2 slot[${N}]; uniform int fine; uniform float nightOn; uniform vec2 G;
uniform sampler2D night, lut, photo; uniform vec4 sun;   // sun.w: how much of the daylight photo to show
uniform sampler2DArray data; out vec4 o;
float lin(vec2 p, float z){ return texture(data, vec3(p / G, z)).r; }
float cub(vec2 p, float z){                       // Catmull-Rom through the grid values, 9 taps
  vec2 c = floor(p - .5) + .5, f = p - c;
  vec2 a = f * (-.5 + f * (1. - .5 * f)), b = 1. + f * f * (-2.5 + 1.5 * f), d = f * (.5 + f * (2. - 1.5 * f)), e = f * f * (-.5 + .5 * f);
  vec2 m = b + d, pm = c + d / m, p0 = c - 1., p3 = c + 2.;
  return max(0., (lin(vec2(p0.x, p0.y), z) * a.x + lin(vec2(pm.x, p0.y), z) * m.x + lin(vec2(p3.x, p0.y), z) * e.x) * a.y
    + (lin(vec2(p0.x, pm.y), z) * a.x + lin(pm, z) * m.x + lin(vec2(p3.x, pm.y), z) * e.x) * m.y
    + (lin(vec2(p0.x, p3.y), z) * a.x + lin(vec2(pm.x, p3.y), z) * m.x + lin(p3, z) * e.x) * e.y);
}
float edge(vec2 p, vec2 m, float z){              // near the limb a pixel spans several cells: average along it
  if (fine < 0) return (lin(p - m * .3, z) + lin(p + m * .3, z)) * .5;
  float s = 0.; for (int k = -3; k <= 3; k++) s += lin(p + m * float(k) / 7., z); return s / 7.;
}
float samp(vec2 p, vec2 m, float mu, float z){ return mu < .45 ? edge(p, m, z) : fine == 1 ? cub(p, z) : lin(p, z); }
float hash(vec2 p){ return fract(52.9829189 * fract(dot(p, vec2(.06711056, .00583715)))); }
void main(){
  vec2 q = (gl_FragCoord.xy - C) / R; float r = length(q), px = 1. / R;
  float F = sqrt(${DIST * DIST - 1}.);
  float h = max(r - 1., 0.), e = .52 * exp(-h / .005) + .10 * exp(-h / .024);
  vec3 air = r < 1.35 ? rim * e : vec3(0.);
  vec2 qs = q * min(1., .99995 / max(r, 1e-6));    // clamp so derivatives stay finite at the limb
  vec3 d = normalize(vec3(qs, -F)); float b = ${DIST}. * d.z, t = -b - sqrt(max(b * b - ${DIST * DIST - 1}., 0.));
  vec3 P = vec3(0, 0, ${DIST}.) + t * d; float mu = max(-dot(P, d), 0.);
  float cl = cos(lat0), sl = sin(lat0), lat = asin(clamp(P.y * cl + P.z * sl, -1., 1.)), lon = lon0 + atan(P.x, P.z * cl - P.y * sl);
  vec2 uv = vec2(fract(lon / 6.2831853 + .5), .5 - lat / 3.14159265);
  float u2 = fract(uv.x + .5) - .5; vec2 dx = dFdx(uv), dy = dFdy(uv);
  float ax = dFdx(u2), ay = dFdy(u2); if (abs(ax) < abs(dx.x)) dx.x = ax; if (abs(ay) < abs(dy.x)) dy.x = ay;
  vec3 col = vec3(.016, .023, .066);
  if (r > 1.35) { o = vec4(0.); return; }
  if (r < 1. + px) {
    vec3 n = textureGrad(night, uv, dx, dy).rgb;
    float dark = clamp(1. - (n.r * 255. - 40.) / 60., 0., 1.); n.r *= 1. - .24 * dark; n.b *= 1. - .08 * dark;
    col = mix(col, n, nightOn) * 1.12 * (.55 + .45 * sqrt(mu));
    if (sun.w > 0.) {
      vec3 ph = textureGrad(photo, uv, dx, dy).rgb, nrm = vec3(cos(lat) * cos(lon), cos(lat) * sin(lon), sin(lat));
      float day = smoothstep(-.1, .14, dot(nrm, sun.xyz)) * smoothstep(.03, .09, max(ph.r, max(ph.g, ph.b)));
      col = mix(col, ph * .92 * (.62 + .38 * sqrt(mu)), day * sun.w);
    }
    vec2 g = vec2(uv.x * G.x + .5, uv.y * (G.y - 1.) + .5);
    vec2 mx = dx * G, my = dy * G, m = dot(mx, mx) > dot(my, my) ? mx : my; vec3 sum = vec3(0.); float wt = 0., clear = 1.;
    for (int i = 0; i < ${N}; i++) { if (w[i] < .002) continue;
      float a = samp(g, m, mu, slot[i].x), c = samp(g, m, mu, slot[i].y);
      a *= ${TOP}; c *= ${TOP};
      float s = pw[i] > 1.5 ? sqrt(mix(a * a, c * c, tmix)) : mix(a, c, tmix); s = min(s, 1.);   // time interpolation is linear in the physical value
      vec4 L = texture(lut, vec2((s * 255. + .5) / 256., (float(i) + .5) / ${N}.));
      float al = L.a * w[i]; sum += L.rgb * al * al; wt += al * al; clear *= 1. - al; }
    if (wt > 0.) col = mix(col, sum / wt, 1. - clear);
    col = mix(col, rim, .34 * pow(1. - mu, 5.));
  }
  o = vec4(mix(col, air, clamp((r - 1.) / px + .5, 0., 1.)) + (r < 1.3 ? (hash(gl_FragCoord.xy) - .5) / 255. : 0.), clamp(1.5 - (r - 1.) / px - 1., 0., 1.));   // the halo adds light over the stars
}`;
}

export const STAR_VERTEX = `layout(location=0) in vec2 p; layout(location=1) in vec2 q; uniform mat3 M; uniform vec4 S; uniform float d, on, ui; out vec3 c;
void main(){ float l = p.x * 6.2831853, b = (p.y - .5) * 3.14159265, m = q.x * 10.2 - 2., t = q.y; vec3 v = vec3(cos(b) * cos(l), cos(b) * sin(l), sin(b)) * M;
  gl_Position = v.z > -.05 ? vec4(2., 2., 2., 1.) : vec4(S.xy * v.xy / -v.z, 0., 1.);
  float f = pow(10., -.17 * m); gl_PointSize = max(2.5, d * (2.2 + 4.2 * f)); float a = min(1.1, 1.5 * f + .2) * smoothstep(8.4, 6.5, m);
  c = mix(mix(vec3(.68, .79, 1.), vec3(1., .97, .92), smoothstep(0., .4, t)), vec3(1., .74, .5), smoothstep(.4, .9, t)) * a * on * mix(.35, 1., smoothstep(ui, ui + .06, gl_Position.x)); }`;
export const STAR_FRAGMENT = `in vec3 c; out vec4 o; void main(){ vec2 p = gl_PointCoord * 2. - 1.; float k = exp(-dot(p, p) * 3.2) - .04; o = vec4(c * max(k, 0.), 0.); }`;

export const GLOW_VERTEX = `void main(){ gl_Position = vec4(vec2(gl_VertexID & 1, gl_VertexID >> 1) * 4. - 1., 0, 1); }`;
export const GLOW_FRAGMENT = `uniform sampler2D mw; uniform mat3 M; uniform vec4 S; uniform float on; out vec4 o;
void main(){ vec2 n = gl_FragCoord.xy * S.zw * 2. - 1.; vec3 v = M * normalize(vec3(n / S.xy, -1.)); float b = asin(clamp(v.z, -1., 1.)) * .63661977; vec2 uv = vec2(atan(v.y, v.x) / 6.2831853, .5 - b);
  float m = abs(b) < .5 ? textureLod(mw, uv, 0.).r : 0.; vec3 c = vec3(.008, .011, .026) + mix(vec3(.09, .11, .2), vec3(.3, .25, .22), m) * m;
  o = vec4(c * on + (fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(.06711056, .00583715)))) - .5) / 255., 1.); }`;
