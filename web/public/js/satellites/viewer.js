/* Full-screen photo viewer: pinch, scroll or double-tap to zoom, drag to move, swipe or arrow keys for the next photo. */
import { savePhoto } from '../picture.js';
import { el } from '../util.js';

const MAX = 8;

/* items: [{ url, preview, image (already loaded, borrowed until the viewer closes), caption: { title, subtitle, credit }, name }]
   options.film: the photos show the same ground, so zoom is kept and they can play as a loop
   options.onclose(index) */
export function openViewer(items, index, { film = false, onclose } = {}) {
  const box = el('dialog', null, 'viewer'),
    stage = el('div', null, 'stage'),
    bar = el('div', null, 'bar'),
    label = el('p'),
    buttons = el('div', null, 'buttons');
  box.setAttribute('aria-label', 'Photo, full screen');
  const button = (text, action) => {
    const b = el('button', text);
    b.type = 'button';
    b.onclick = action;
    buttons.append(b);
    return b;
  };
  let scale = 1,
    x = 0,
    y = 0,
    image = null,
    timer = 0;

  const place = () => {
    const w = stage.clientWidth,
      h = stage.clientHeight,
      side = Math.min(w, h * (image?.naturalWidth / image?.naturalHeight || 1)),
      tall = side / (image?.naturalWidth / image?.naturalHeight || 1);
    const limitX = Math.max(0, (side * scale - w) / 2),
      limitY = Math.max(0, (tall * scale - h) / 2);
    x = Math.max(-limitX, Math.min(limitX, x));
    y = Math.max(-limitY, Math.min(limitY, y));
    if (image) image.style.transform = `translate(${x}px, ${y}px) scale(${scale})`;
  };
  /* Zooms about a point given in page pixels */
  const zoom = (to, px = innerWidth / 2, py = stage.clientHeight / 2) => {
    const next = Math.max(1, Math.min(MAX, to)),
      r = stage.getBoundingClientRect(),
      cx = px - r.left - r.width / 2,
      cy = py - r.top - r.height / 2;
    x = cx - ((cx - x) * next) / scale;
    y = cy - ((cy - y) * next) / scale;
    scale = next;
    place();
  };

  function show(i) {
    if (!items[i]) return;
    index = i;
    const item = items[i];
    if (!film) {
      scale = 1;
      x = y = 0;
    }
    const make = (url) => {
      const im = new Image();
      im.crossOrigin = 'anonymous';
      im.draggable = false;
      im.alt = `${item.caption.title}, ${item.caption.subtitle}`;
      im.src = url;
      return im;
    };
    const put = (im) => {
      if (index !== i || !box.open) return;
      image = im;
      im.style.opacity = 1;
      stage.replaceChildren(im);
      place();
    };
    const sharp = (item.image ??= make(item.url));
    // Swap only once the picture is ready to paint, so playing never flashes black
    sharp.decode().then(
      () => put(sharp),
      () => {
        if (index === i && !image) stage.replaceChildren(el('span', 'The photo did not load.'));
      },
    );
    if (!sharp.complete) {
      if (item.preview) {
        const quick = make(item.preview);
        quick.onload = () => image !== sharp && put(quick);
      } else if (!film) stage.replaceChildren(el('span', 'Loading the photo'));
    }
    label.textContent = `${item.caption.title}, ${item.caption.subtitle}`;
    previous.disabled = !items[i - 1];
    next.disabled = !items[i + 1];
  }

  const previous = button(film ? 'Earlier' : 'Newer', () => (stop(), show(index - 1))),
    next = button(film ? 'Later' : 'Older', () => (stop(), show(index + 1)));
  previous.hidden = next.hidden = items.length < 2;
  const stop = () => {
    clearInterval(timer);
    timer = 0;
    if (film) play.textContent = 'Play';
  };
  const play =
    film &&
    button('Play', () => {
      if (timer) return stop();
      play.textContent = 'Pause';
      timer = setInterval(() => {
        const i = (index + 1) % items.length;
        if (items[i].image?.complete) show(i); // wait for a frame that is still loading
      }, 850);
    });
  button('Zoom in', () => zoom(scale * 1.6));
  button('Zoom out', () => zoom(scale / 1.6));
  const save = button('Download', async () => {
    const item = items[index];
    save.disabled = true;
    save.textContent = 'Saving';
    try {
      await savePhoto(item.url, item.caption, item.name);
      save.textContent = 'Saved';
    } catch (e) {
      console.warn(e);
      save.textContent = 'Not saved, try again';
    }
    save.disabled = false;
    setTimeout(() => {
      save.textContent = 'Download';
    }, 2500);
  });
  const close = el('button', '×', 'x');
  close.type = 'button';
  close.setAttribute('aria-label', 'Close');
  close.onclick = () => box.close();

  /* ---------- touch and mouse ---------- */
  const points = new Map();
  let start = null,
    pinch = 0,
    lastTap = 0;
  stage.onpointerdown = (e) => {
    stage.setPointerCapture(e.pointerId);
    points.set(e.pointerId, [e.clientX, e.clientY]);
    start = points.size === 1 ? [e.clientX, e.clientY] : null;
    pinch = 0;
  };
  stage.onpointermove = (e) => {
    const p = points.get(e.pointerId);
    if (!p) return;
    points.set(e.pointerId, [e.clientX, e.clientY]);
    if (points.size === 2) {
      const [a, b] = [...points.values()],
        d = Math.hypot(a[0] - b[0], a[1] - b[1]);
      if (pinch) zoom((scale * d) / pinch, (a[0] + b[0]) / 2, (a[1] + b[1]) / 2);
      pinch = d;
    } else if (scale > 1) {
      x += e.clientX - p[0];
      y += e.clientY - p[1];
      place();
    }
  };
  stage.onpointerup = (e) => {
    points.delete(e.pointerId);
    pinch = 0;
    if (!start) return;
    const dx = e.clientX - start[0],
      dy = e.clientY - start[1];
    start = null;
    if (Math.hypot(dx, dy) < 10) {
      if (e.timeStamp - lastTap < 350) {
        zoom(scale > 1 ? 1 : 3, e.clientX, e.clientY);
        lastTap = 0;
      } else lastTap = e.timeStamp;
    } else if (scale === 1 && Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy)) {
      stop();
      show(index + (dx < 0 ? 1 : -1));
    }
  };
  stage.onpointercancel = (e) => {
    points.delete(e.pointerId);
    start = null;
    pinch = 0;
  };
  stage.addEventListener(
    'wheel',
    (e) => {
      e.preventDefault();
      zoom(scale * Math.exp(-e.deltaY * (e.deltaMode ? 0.05 : 0.002)), e.clientX, e.clientY);
    },
    { passive: false },
  );
  // Caught on the window first: the globe and the card have their own keys, and focus may be outside the dialog
  const keys = (e) => {
    e.stopPropagation();
    if (e.key === 'ArrowLeft') (stop(), show(index - 1));
    if (e.key === 'ArrowRight') (stop(), show(index + 1));
    if (e.key === '+' || e.key === '=') zoom(scale * 1.6);
    if (e.key === '-') zoom(scale / 1.6);
  };
  addEventListener('keydown', keys, true);
  addEventListener('resize', place);
  box.onclose = () => {
    stop();
    removeEventListener('keydown', keys, true);
    removeEventListener('resize', place);
    box.remove();
    onclose?.(index);
  };

  bar.append(label, buttons);
  box.append(stage, bar, close);
  document.body.append(box);
  box.showModal();
  show(index);
}
