/* Saving pictures and videos. Everything saved carries its title, date and the credit the data providers require. */
const FONT = 'Plex, system-ui, sans-serif';

function wrap(g, text, width) {
  const lines = [];
  let line = '';
  for (const word of text.split(' ')) {
    const next = line ? line + ' ' + word : word;
    if (line && g.measureText(next).width > width) {
      lines.push(line);
      line = word;
    } else line = next;
  }
  return line ? [...lines, line] : lines;
}

/* Draws a picture with a caption strip below it.
   source: image, bitmap or canvas; crop: [x, y, width, height] inside it
   caption: { title, subtitle, credit, legend }, legend: { label, ramps: [{ colours, ticks: [[position 0..1, text]] }] }
   canvas: reuse this canvas when recording a video */
export function captioned(source, crop, caption, width = crop[2], canvas = document.createElement('canvas')) {
  const height = Math.round((width * crop[3]) / crop[2]);
  const u = width / 1080, // sizes below are for a picture 1080 px wide
    pad = 40 * u,
    inner = width - 2 * pad;
  const g = canvas.getContext('2d');
  const steps = [];
  let y = height + 20 * u;
  const text = (value, size, colour, weight = 400) => {
    g.font = `${weight} ${size * u}px ${FONT}`;
    for (const line of wrap(g, value, inner)) {
      y += size * 1.3 * u;
      const at = y,
        font = g.font;
      steps.push(() => {
        g.font = font;
        g.fillStyle = colour;
        g.fillText(line, pad, at - size * 0.3 * u);
      });
    }
  };
  text(caption.title, 40, '#ffffff', 500);
  if (caption.subtitle) text(caption.subtitle, 28, '#c2ced8');
  if (caption.legend) {
    const { label, ramps } = caption.legend,
      columns = ramps.length > 1 ? 3 : 1,
      gap = 30 * u,
      w = (inner - gap * (columns - 1)) / columns;
    y += 14 * u;
    text(label, 24, '#ffffff');
    const top = y + 12 * u;
    ramps.forEach((ramp, i) => {
      const x = pad + (i % columns) * (w + gap),
        ry = top + Math.floor(i / columns) * 56 * u;
      steps.push(() => {
        const fill = g.createLinearGradient(x, 0, x + w, 0);
        ramp.colours.forEach((c, k) => fill.addColorStop(k / (ramp.colours.length - 1), c));
        g.fillStyle = fill;
        g.fillRect(x, ry, w, 14 * u);
        g.font = `400 ${22 * u}px ${FONT}`;
        g.fillStyle = '#c2ced8';
        for (const [at, tick] of ramp.ticks) {
          const size = g.measureText(tick).width;
          g.fillText(tick, Math.max(x, Math.min(x + w - size, x + at * w - size / 2)), ry + 40 * u);
        }
      });
    });
    y = top + Math.ceil(ramps.length / columns) * 56 * u;
  }
  y += 8 * u;
  text(caption.credit, 20, '#96a7b6');
  const full = 2 * Math.ceil((y + 24 * u) / 2); // video encoders need even sizes
  if (canvas.width !== width || canvas.height !== full) {
    canvas.width = width;
    canvas.height = full;
  }
  g.fillStyle = '#04080e';
  g.fillRect(0, 0, width, full);
  g.drawImage(source, ...crop, 0, 0, width, height);
  for (const step of steps) step();
  return canvas;
}

export const fileName = (...parts) =>
  parts
    .join(' ')
    .normalize('NFD')
    .replace(/[^\w.-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .toLowerCase();

export function saveBlob(blob, name) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 60000);
}

export async function savePicture(canvas, name) {
  const blob = await new Promise((done) => canvas.toBlob(done, 'image/jpeg', 0.93));
  if (!blob) throw Error('The picture could not be made');
  saveBlob(blob, name + '.jpg');
}

/* Downloads a photo from the web and saves it with its caption */
export async function savePhoto(url, caption, name) {
  const r = await fetch(url);
  if (!r.ok) throw Error('photo ' + r.status);
  const photo = await createImageBitmap(await r.blob());
  const canvas = captioned(photo, [0, 0, photo.width, photo.height], caption);
  photo.close();
  await savePicture(canvas, name);
}

const videoType = () =>
  ['video/mp4;codecs=avc1.42E028', 'video/mp4', 'video/webm;codecs=vp9', 'video/webm'].find((t) =>
    window.MediaRecorder?.isTypeSupported(t),
  );
export const canRecord = () => !!videoType() && 'captureStream' in HTMLCanvasElement.prototype;

/* Records a canvas for `ms` milliseconds. draw(time) is called about 15 times a second; stop() ends it early. */
export async function record(canvas, draw, ms, stop) {
  draw(0);
  const type = videoType(),
    recorder = new MediaRecorder(canvas.captureStream(30), { mimeType: type, videoBitsPerSecond: 12e6 }),
    parts = [];
  recorder.ondataavailable = (e) => e.data.size && parts.push(e.data);
  const ended = new Promise((done, failed) => {
    recorder.onstop = done;
    recorder.onerror = failed;
  });
  recorder.start(500);
  const began = performance.now();
  for (let t = 0; t < ms && !stop(); t = performance.now() - began) {
    draw(t);
    await new Promise((next) => setTimeout(next, 66));
  }
  recorder.stop();
  await ended;
  return { blob: new Blob(parts, { type: type.split(';')[0] }), extension: type.includes('mp4') ? '.mp4' : '.webm' };
}
