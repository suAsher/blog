import { announce, control, make, overlayEntry } from './dom';

/** One dialog for everything that needs more room than the text column: images
 * and diagrams on a plane that zooms, code and tables in a wide sheet. */
interface Picture { kind: 'picture'; src: string; title: string; caption?: string; width: number; height: number; plate?: boolean;
  /** The other pictures of the same text, and which of them this is. */
  set?: () => Picture[]; at?: number }
interface Sheet { kind: 'sheet'; title: string; content: HTMLElement;
  /** What the text says right before it. */
  said?: string; tools?: HTMLElement[]; closing?: () => (() => void) | undefined }

let dialog: HTMLDialogElement | undefined;
let release: (() => void) | undefined;
let opener: HTMLElement | undefined;
let closing: Sheet['closing'];
let leave: (() => void) | undefined;
const MARK = 'asherViewer';

function finish(after?: () => void) {
  release?.();
  release = undefined;
  after?.();
  document.documentElement.classList.remove('viewer-open');
  dialog?.replaceChildren();
  // Back to the same button, without moving the page under the reader.
  if (opener?.isConnected) opener.focus({ preventScroll: true });
  opener = undefined;
}

function frame(): HTMLDialogElement {
  if (dialog) return dialog;
  dialog = make('dialog', 'viewer');
  // What it shows can be measured only while it is still open.
  let settled: (() => void) | undefined;
  const last = () => { settled = closing?.(); closing = undefined; };
  dialog.addEventListener('cancel', last);
  dialog.addEventListener('viewer:closing', last);
  dialog.addEventListener('close', () => {
    finish(settled); settled = undefined;
    // Only our own temporary entry is taken back, never one the reader made.
    leave?.(); leave = undefined;
  });
  window.addEventListener('popstate', () => { if (dialog?.open && !history.state?.[MARK]) shut(dialog); });
  return dialog;
}

const shut = (box: HTMLDialogElement) => { box.dispatchEvent(new Event('viewer:closing')); box.close(); };

export function openViewer(view: Picture | Sheet, from: HTMLElement): void {
  const box = frame();
  if (box.open) return;
  // Inside the article's topic colour, wherever that is set.
  (from.closest('[data-tone]') || document.body).append(box);
  opener = from;
  const title = make('h2', 'viewer-title', view.title);
  title.id = 'viewer-title';
  box.setAttribute('aria-labelledby', title.id);
  const tools = make('div', 'viewer-tools');
  const close = control('关闭', 'viewer-button viewer-close', () => shut(box));
  const bar = make('header', 'viewer-bar');
  bar.append(title, tools, close);
  box.className = `viewer is-${view.kind}`;
  box.replaceChildren(bar);
  closing = view.kind === 'sheet' ? view.closing : undefined;
  if (view.kind === 'sheet') {
    tools.append(...(view.tools || []));
    const sheet = make('div', 'viewer-sheet');
    sheet.append(view.content);
    if (view.said) { const said = make('p', 'viewer-said', view.said); said.title = view.said; box.append(said); }
    box.append(sheet);
  } else picture(box, tools, view);
  // The button may be gone in a wider window; what it belongs to is not.
  const beside = from.closest('.image-row')?.previousElementSibling as HTMLElement | null | undefined;
  leave = overlayEntry(MARK, beside || from.closest<HTMLElement>('.table-box, .code-container, .diagram-figure, figure') || from);
  document.documentElement.classList.add('viewer-open');
  box.showModal();
  close.focus();
}

function picture(box: HTMLDialogElement, tools: HTMLElement, view: Picture) {
  const stage = make('div', 'viewer-stage');
  stage.tabIndex = 0;
  stage.setAttribute('role', 'group');
  stage.setAttribute('aria-label', '可缩放的图面，用方向键移动，加号和减号缩放');
  const image = make('img', view.plate ? 'has-plate' : '');
  image.alt = view.caption || view.title;
  image.draggable = false;
  stage.append(image);
  let scale = 1, x = 0, y = 0, fitted = true;
  const natural = { width: view.width, height: view.height };
  const set = view.set?.() || [], left = new Map<number, { scale: number; x: number; y: number }>();
  let at = view.at || 0;
  const limit = () => ({ least: Math.min(fit(), 1), most: Math.max(4, fit() * 4) });
  const fit = () => {
    const room = stage.getBoundingClientRect();
    return Math.min(room.width / natural.width, room.height / natural.height, view.plate ? 1.6 : 1) || 1;
  };
  const level = control('100%', 'viewer-button viewer-level', () => zoom(1));
  const out = control('−', 'viewer-button', () => zoom(scale / 1.4), '缩小');
  const into = control('＋', 'viewer-button', () => zoom(scale * 1.4), '放大');
  const whole = control('适应', 'viewer-button', () => reset(), '适应窗口，完整显示');
  const wide = control('适宽', 'viewer-button', () => {
    const room = stage.getBoundingClientRect();
    scale = Math.min(limit().most, room.width / natural.width); x = 0; fitted = false;
    y = Math.max(0, (natural.height * scale - room.height) / 2);
    draw();
  }, '适宽，铺满宽度');
  const pan = make('div', 'viewer-pan');
  pan.setAttribute('role', 'group');
  pan.setAttribute('aria-label', '移动图面');
  const move = (dx: number, dy: number) => { x += dx; y += dy; fitted = false; draw(); };
  for (const [sign, name, dx, dy] of [['←', '看左边', 1, 0], ['↑', '看上边', 0, 1], ['↓', '看下边', 0, -1], ['→', '看右边', -1, 0]] as const)
    pan.append(control(sign, 'viewer-button', () => move(dx * 120, dy * 120), name));
  /* From one picture to the next, each as it was left. */
  const count = make('span', 'viewer-count'), previous = control('上一张', 'viewer-button', () => turn(-1)), next = control('下一张', 'viewer-button', () => turn(1));
  const caption = make('p', 'viewer-caption'), heading = box.querySelector('.viewer-title')!;
  const tell = () => {
    caption.textContent = view.caption || ''; caption.hidden = !view.caption || view.caption === view.title;
    heading.textContent = view.title; image.alt = view.caption || view.title; image.classList.toggle('has-plate', Boolean(view.plate));
    count.textContent = `${at + 1} / ${set.length}`; count.setAttribute('aria-label', `第 ${at + 1} 张，共 ${set.length} 张`);
    previous.disabled = at === 0; next.disabled = at === set.length - 1;
  };
  const turn = (by: number) => {
    if (!set[at + by]) return;
    if (fitted) left.delete(at); else left.set(at, { scale, x, y });
    at += by; view = set[at];
    natural.width = view.width; natural.height = view.height;
    const was = left.get(at);
    tell(); retry();
    if (was) { ({ scale, x, y } = was); fitted = false; draw(); } else reset();
    announce(`第 ${at + 1} 张，共 ${set.length} 张`);
  };
  tools.append(...(set.length > 1 ? [previous, count, next] : []), out, level, into, whole, wide);
  function draw() {
    const room = stage.getBoundingClientRect();
    const spareX = Math.max(0, (natural.width * scale - room.width) / 2);
    const spareY = Math.max(0, (natural.height * scale - room.height) / 2);
    x = Math.min(spareX, Math.max(-spareX, x));
    y = Math.min(spareY, Math.max(-spareY, y));
    image.style.width = `${natural.width * scale}px`;
    image.style.height = `${natural.height * scale}px`;
    image.style.transform = `translate(-50%, -50%) translate(${x}px, ${y}px)`;
    level.textContent = `${Math.round(scale * 100)}%`;
    level.setAttribute('aria-label', `${level.textContent}，按原始大小显示`);
    out.disabled = scale <= limit().least * 1.001;
    into.disabled = scale >= limit().most * 0.999;
    const loose = spareX > 1 || spareY > 1;
    stage.classList.toggle('is-loose', loose);
    pan.hidden = !loose;
    wide.hidden = natural.height / natural.width < room.height / room.width * 1.15;
  }
  function reset() { fitted = true; scale = fit(); x = 0; y = 0; draw(); }
  function zoom(next: number, at?: { x: number; y: number }) {
    const { least, most } = limit();
    const target = Math.min(most, Math.max(least, next));
    const room = stage.getBoundingClientRect();
    const px = at ? at.x - room.left - room.width / 2 : 0, py = at ? at.y - room.top - room.height / 2 : 0;
    // The point under the fingers stays where it is.
    x = px - (px - x) * target / scale;
    y = py - (py - y) * target / scale;
    scale = target; fitted = false;
    draw();
  }
  const fingers = new Map<number, { x: number; y: number }>();
  let spread = 0;
  stage.addEventListener('pointerdown', (event) => {
    if (event.pointerType === 'mouse' && event.button) return;
    fingers.set(event.pointerId, { x: event.clientX, y: event.clientY });
    stage.setPointerCapture(event.pointerId);
    spread = 0;
  });
  stage.addEventListener('pointermove', (event) => {
    const last = fingers.get(event.pointerId);
    if (!last) return;
    fingers.set(event.pointerId, { x: event.clientX, y: event.clientY });
    const [a, b] = [...fingers.values()];
    if (b) {
      const distance = Math.hypot(a.x - b.x, a.y - b.y);
      if (spread) zoom(scale * distance / spread, { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
      spread = distance;
    } else move(event.clientX - last.x, event.clientY - last.y);
  });
  const lift = (event: PointerEvent) => { fingers.delete(event.pointerId); spread = 0; };
  stage.addEventListener('pointerup', lift);
  stage.addEventListener('pointercancel', lift);
  stage.addEventListener('dblclick', (event) => { if (fitted) zoom(Math.max(1, scale * 2), event); else reset(); });
  stage.addEventListener('wheel', (event) => {
    event.preventDefault();
    zoom(scale * Math.exp(-event.deltaY * (event.ctrlKey ? 0.01 : 0.0015)), event);
  }, { passive: false });
  const keys = (event: KeyboardEvent) => {
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    const step = { ArrowLeft: [80, 0], ArrowRight: [-80, 0], ArrowUp: [0, 80], ArrowDown: [0, -80] }[event.key];
    if (step) move(step[0], step[1]);
    else if (event.key === '+' || event.key === '=') zoom(scale * 1.4);
    else if (event.key === '-') zoom(scale / 1.4);
    else if (event.key === '0') reset();
    else return;
    event.preventDefault();
  };
  box.addEventListener('keydown', keys);
  box.append(stage, pan);
  box.append(caption); tell();
  const problem = make('div', 'viewer-problem');
  problem.setAttribute('role', 'status');
  problem.hidden = true;
  const retry = () => { problem.hidden = true; image.hidden = false; image.src = view.src; };
  problem.append(make('p', '', '大图暂时没有载入，正文里的图和说明仍然可用。'), control('重新载入', 'viewer-button', retry));
  stage.append(problem);
  image.addEventListener('error', () => { image.hidden = true; problem.hidden = false; announce('大图暂时没有载入'); });
  // One that the page had not fetched yet tells its size only now.
  image.addEventListener('load', () => { if (natural.width === image.naturalWidth || view.plate || !image.naturalWidth) return; natural.width = image.naturalWidth; natural.height = image.naturalHeight; reset(); });
  const watch = new ResizeObserver(() => { if (fitted) reset(); else draw(); });
  watch.observe(stage);
  retry();
  release = () => { watch.disconnect(); box.removeEventListener('keydown', keys); };
}
