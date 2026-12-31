/* Small helpers shared by the globe and the satellites module. */
export const $ = (id) => document.getElementById(id);
export const RAD = Math.PI / 180;
export const DIST = 7; // camera distance from the globe's centre, in globe radii

export async function get(url) {
  const r = await fetch(url);
  if (!r.ok) throw Error(url + ' ' + r.status);
  return r;
}

/* Creates an element with optional text and class */
export function el(tag, text, className) {
  const e = document.createElement(tag);
  if (text != null) e.textContent = text;
  if (className) e.className = className;
  return e;
}

/* Dates are always shown in UTC */
export const pad = (n) => String(n).padStart(2, '0');
export const hourMinute = (d) => `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`;
export const dayName = (d) => d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' });
export const isoDay = (t) => new Date(t).toISOString().slice(0, 10);
export const isoSecond = (t) => new Date(t).toISOString().slice(0, 19) + 'Z';

/* Unit vector for a latitude and longitude in radians */
export const vec = (la, lo) => [Math.cos(la) * Math.cos(lo), Math.cos(la) * Math.sin(lo), Math.sin(la)];
export const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const coords = (la, lo) =>
  `${Math.abs(la).toFixed(1)}°${la < 0 ? 'S' : 'N'} ${Math.abs(lo).toFixed(1)}°${lo < 0 ? 'W' : 'E'}`;
