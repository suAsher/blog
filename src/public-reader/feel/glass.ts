/** The edge of the glass bends what is behind it. Only Chromium draws an SVG
 * filter there; every other browser shows the frosted glass of the style sheet. */
const SVG = 'http://www.w3.org/2000/svg', EDGE = 16;
const bends = Boolean((navigator as { userAgentData?: { brands?: { brand: string }[] } }).userAgentData?.brands?.some(({ brand }) => brand === 'Chromium'))
  && !matchMedia('(prefers-reduced-transparency: reduce)').matches;
const made = new WeakMap<HTMLElement, { size: string; filter: Element }>();
let shelf: SVGElement | undefined, count = 0;

const node = (name: string, values: Record<string, string | number>) => {
  const made = document.createElementNS(SVG, name);
  for (const [key, value] of Object.entries(values)) made.setAttribute(key, String(value));
  return made;
};

/** Red and green say how far each point looks aside: not at all in the middle,
 * more and more towards the round edge. */
function map(width: number, height: number) {
  const canvas = document.createElement('canvas');
  canvas.width = width; canvas.height = height;
  const pen = canvas.getContext('2d')!, picture = pen.createImageData(width, height), radius = Math.min(width, height) / 2, deep = Math.min(EDGE, radius);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const dx = x + 0.5 - width / 2, dy = y + 0.5 - height / 2;
    const ox = Math.max(Math.abs(dx) - width / 2 + radius, 0), oy = Math.max(Math.abs(dy) - height / 2 + radius, 0), far = Math.hypot(ox, oy);
    const near = Math.max(0, 1 - Math.max(0, radius - far) / deep) ** 3, at = (y * width + x) * 4;
    picture.data[at] = 128 - (far ? (ox / far) * Math.sign(dx) : 0) * near * 127;
    picture.data[at + 1] = 128 - (far ? (oy / far) * Math.sign(dy) : 0) * near * 127;
    picture.data[at + 2] = 128;
    picture.data[at + 3] = 255;
  }
  pen.putImageData(picture, 0, 0);
  return canvas.toDataURL();
}

function bend(glass: HTMLElement, strength: number) {
  const width = Math.round(glass.offsetWidth), height = Math.round(glass.offsetHeight), size = `${width} ${height}`, before = made.get(glass);
  if (!width || !height || before?.size === size) return;
  if (!shelf) {
    shelf = node('svg', { width: 0, height: 0, 'aria-hidden': 'true', class: 'glass-shelf' }) as SVGElement;
    document.body.append(shelf);
  }
  const id = `bend-${++count}`;
  const filter = node('filter', { id, x: 0, y: 0, width, height, filterUnits: 'userSpaceOnUse', primitiveUnits: 'userSpaceOnUse', 'color-interpolation-filters': 'sRGB' });
  filter.append(
    node('feImage', { href: map(width, height), x: 0, y: 0, width, height, preserveAspectRatio: 'none', result: 'map' }),
    node('feDisplacementMap', { in: 'SourceGraphic', in2: 'map', scale: strength, xChannelSelector: 'R', yChannelSelector: 'G' }),
    node('feGaussianBlur', { stdDeviation: 0.35 }), // takes the steps off the bent edge
  );
  shelf.append(filter);
  before?.filter.remove();
  made.set(glass, { size, filter });
  glass.style.setProperty('--bend', `url(#${id})`);
  glass.classList.add('is-bent');
}

export function initGlass(pieces: HTMLElement[], strength = 34) {
  if (!bends) return;
  for (const piece of pieces) {
    let timer = 0;
    // A size that is still changing gets its map when it has settled.
    new ResizeObserver(() => { clearTimeout(timer); timer = window.setTimeout(() => bend(piece, strength), made.has(piece) ? 160 : 0); }).observe(piece);
  }
}

/** Glass swells under the finger and lights up where it is touched; a filled button gives way. */
export function initPress(things: HTMLElement[], filled = false) {
  for (const thing of things) {
    thing.classList.add('springy', filled ? 'solid' : 'lit');
    thing.addEventListener('pointerdown', (event) => {
      if (event.button) return;
      const box = thing.getBoundingClientRect(), stop = new AbortController();
      thing.style.setProperty('--px', `${event.clientX - box.x}px`);
      thing.style.setProperty('--py', `${event.clientY - box.y}px`);
      thing.classList.add('is-down');
      const up = () => { thing.classList.remove('is-down'); stop.abort(); };
      addEventListener('pointerup', up, stop);
      addEventListener('pointercancel', up, stop);
    });
  }
}
