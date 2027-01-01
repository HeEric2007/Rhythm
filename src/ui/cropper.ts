import { slider } from './controls.ts';
import { h } from './dom.ts';

const MAX_ZOOM = 4;

/** Chooses the part of a picture that is kept: drag it or use the arrow keys, and a slider for the size. */
export function cropper(img: HTMLImageElement, { width, height, round }: { width: number; height: number; round: boolean }): { el: HTMLElement; focus(): void; draw(): HTMLCanvasElement } {
  const { naturalWidth, naturalHeight } = img;
  /** At zoom 1 the picture just covers the frame. */
  const fit = Math.max(width / naturalWidth, height / naturalHeight);
  let zoom = 1;
  /** Which point of the picture is in the middle of the frame, 0 to 1. */
  let x = 0.5;
  let y = 0.5;

  const view = h('img', { src: img.src, alt: '', draggable: 'false' });
  const frame = h(
    'div',
    { class: 'crop', 'data-round': round, tabindex: '0', role: 'group', 'aria-label': 'Position of the picture. Move it with the arrow keys.', style: { 'aspect-ratio': `${width} / ${height}` } },
    view,
    h('i', { 'aria-hidden': 'true' }),
  );

  const paint = (): void => {
    const w = (naturalWidth * fit * zoom) / width;
    const t = (naturalHeight * fit * zoom) / height;
    x = Math.min(1 - 0.5 / w, Math.max(0.5 / w, x));
    y = Math.min(1 - 0.5 / t, Math.max(0.5 / t, y));
    view.style.width = `${w * 100}%`;
    view.style.height = `${t * 100}%`;
    view.style.left = `${(0.5 - x * w) * 100}%`;
    view.style.top = `${(0.5 - y * t) * 100}%`;
  };
  /** By shares of the frame. */
  const move = (dx: number, dy: number): void => {
    x -= (dx * width) / (naturalWidth * fit * zoom);
    y -= (dy * height) / (naturalHeight * fit * zoom);
    paint();
  };

  let last: PointerEvent | null = null;
  frame.addEventListener('pointerdown', (e) => {
    frame.setPointerCapture(e.pointerId);
    last = e;
  });
  frame.addEventListener('pointermove', (e) => {
    if (last?.pointerId !== e.pointerId) return;
    move((e.clientX - last.clientX) / frame.clientWidth, (e.clientY - last.clientY) / frame.clientHeight);
    last = e;
  });
  for (const type of ['pointerup', 'pointercancel'] as const) frame.addEventListener(type, () => (last = null));
  frame.addEventListener('keydown', (e) => {
    const step = { ArrowLeft: [-0.02, 0], ArrowRight: [0.02, 0], ArrowUp: [0, -0.02], ArrowDown: [0, 0.02] }[e.key];
    if (!step) return;
    e.preventDefault();
    move(step[0], step[1]);
  });

  const size = slider({
    label: 'Size', min: 1, max: MAX_ZOOM, step: 0.01, value: 1, format: (v) => `${Math.round(v * 100)}%`,
    onInput: (v) => {
      zoom = v;
      paint();
    },
  });
  paint();

  return {
    el: h('div', { class: 'stack-8' }, frame, size.el, h('p', { class: 'hint' }, 'Drag the picture to move it.')),
    focus: () => frame.focus(),
    draw() {
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const g = canvas.getContext('2d')!;
      // See-through parts would be black in some browsers.
      g.fillStyle = '#131a2b';
      g.fillRect(0, 0, width, height);
      g.imageSmoothingQuality = 'high';
      const k = fit * zoom;
      g.drawImage(img, width / 2 - x * naturalWidth * k, height / 2 - y * naturalHeight * k, naturalWidth * k, naturalHeight * k);
      return canvas;
    },
  };
}
