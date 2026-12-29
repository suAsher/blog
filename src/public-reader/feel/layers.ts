import { make } from '../../reader-kit/dom';
import { calm, rubber, Spring } from './spring';

/** Layers grow out of what was pressed and return into it. On a phone they are
 * sheets that rise from the lower edge and can be drawn away. */
const phone = matchMedia('(max-width: 640px)');
/** These keep one form at every width. */
const NO_SHEET = '.find-box, .viewer, .menu';
interface Move { spring: Spring; clean: () => void }
const states = new WeakMap<HTMLElement, { from: HTMLElement | null; move?: Move; closing?: boolean; wired?: boolean }>();
let pressed: HTMLElement | null = null;
addEventListener('pointerdown', (event) => { pressed = (event.target as Element).closest?.<HTMLElement>('a, button, label') || null; }, true);
addEventListener('keydown', () => { pressed = null; }, true);

const isSheet = (box: HTMLElement) => phone.matches && !box.matches(NO_SHEET);

function grow(box: HTMLElement, from: HTMLElement | null): Move {
  const end = box.getBoundingClientRect(), start = from?.getBoundingClientRect(), round = parseFloat(getComputedStyle(box).borderTopLeftRadius) || 0;
  const parts = [...box.children].filter((part): part is HTMLElement => part instanceof HTMLElement), sheet = isSheet(box);
  const near = !sheet && start && start.width > 0 && start.width < end.width && !box.matches('.viewer') ? start : undefined;
  const spring = new Spring(0, (value) => {
    const open = Math.min(1, Math.max(0, value));
    if (sheet) box.style.transform = `translateY(${(1 - value) * (end.height + 30)}px)`;
    else if (near) {
      const right = near.x + near.width / 2 > end.x + end.width / 2, height = near.height + (end.height - near.height) * open, cut = (end.width - near.width) * (1 - open);
      const corner = Math.min(near.height / 2 + (round - near.height / 2) * open, height / 2);
      box.style.clipPath = open === 1 ? '' : `inset(0 ${right ? 0 : cut}px ${end.height - height}px ${right ? cut : 0}px round ${corner}px)`;
      // Near the button the layer gives way to it.
      const last = Math.min(1, open / 0.35), closing = states.get(box)?.closing;
      box.style.opacity = closing ? String(last) : '';
      if (closing && open < 0.35) lend(from, false);
      box.style.transform = `translate(${(right ? near.right - end.right : near.x - end.x) * (1 - value)}px, ${(near.y - end.y) * (1 - value)}px)`;
    } else {
      box.style.transform = `scale(${0.92 + 0.08 * value})`;
      box.style.opacity = String(open);
    }
    box.style.setProperty('--shown', String(open));
    if (sheet) return;
    for (const part of parts) {
      part.style.opacity = String(Math.max(0, (open - 0.25) / 0.75));
      part.style.filter = open > 0.96 ? '' : `blur(${(1 - open) * 8}px)`;
    }
  }, 0.42, 0.14);
  return { spring, clean: () => {
    for (const name of ['transform', 'clip-path', 'opacity', '--shown']) box.style.removeProperty(name);
    for (const part of parts) { part.style.opacity = ''; part.style.filter = ''; }
  } };
}

/** The button is the layer while the layer is there. */
function lend(from: HTMLElement | null, gone: boolean) { if (from?.matches('.find, .now, .tone, .cats')) from.style.visibility = gone ? 'hidden' : ''; }

export function rise(box: HTMLElement, from: HTMLElement | null) {
  const state = states.get(box) || { from };
  states.set(box, state);
  if (state.closing && state.move) { // Asked for again on its way out.
    state.closing = false;
    lend(state.from, true);
    state.move.spring.feel(0.42, 0.14).to(1, state.move.clean);
    return;
  }
  state.from = from;
  if (calm.matches) return;
  const move = state.move = grow(box, from);
  move.spring.set(0);
  lend(from, true);
  move.spring.to(1, move.clean);
}

export function sink(box: HTMLElement, gone: () => void) {
  const state = states.get(box) || { from: null };
  states.set(box, state);
  if (state.closing) return;
  const end = () => { state.closing = false; state.move?.clean(); state.move = undefined; lend(state.from, false); gone(); };
  if (calm.matches) { end(); return; }
  state.closing = true;
  if (!state.move?.spring.moving) { state.move = grow(box, state.from?.isConnected ? state.from : null); state.move.spring.set(1); }
  state.move.spring.feel(0.34, 0).to(0, end);
}

/** A sheet is held by its head; far enough or fast enough, it goes. */
function hold(box: HTMLDialogElement) {
  let grip: { from: number; at: number; time: number; speed: number } | undefined;
  box.addEventListener('pointerdown', (event) => {
    if (!isSheet(box) || event.clientY - box.getBoundingClientRect().y > 70 || (event.target as Element).closest('button, input, a, select')) return;
    grip = { from: event.clientY, at: event.clientY, time: event.timeStamp, speed: 0 };
    box.setPointerCapture(event.pointerId);
  });
  box.addEventListener('pointermove', (event) => {
    if (!grip) return;
    grip.speed = (event.clientY - grip.at) / Math.max(1, event.timeStamp - grip.time);
    grip.at = event.clientY; grip.time = event.timeStamp;
    const by = event.clientY - grip.from;
    box.style.transform = `translateY(${by < 0 ? rubber(by, 80) : by}px)`;
  });
  const end = () => {
    if (!grip) return;
    const by = grip.at - grip.from, tall = box.offsetHeight + 30, { speed } = grip, state = states.get(box)!;
    grip = undefined;
    box.style.transform = '';
    const move = state.move = grow(box, null);
    move.spring.set(1 - by / tall);
    move.spring.speed = (-speed * 1000) / tall;
    if (by > tall * 0.4 || speed > 0.6) { move.spring.moving = false; move.spring.to(0, () => undefined); box.close(); } else move.spring.to(1, move.clean);
  };
  box.addEventListener('pointerup', end);
  box.addEventListener('pointercancel', end);
}

/** Every dialog of the page, also those of the shared reading tools, which open
 * and close themselves with the browser's own two calls. */
export function initLayers() {
  const { showModal, close } = HTMLDialogElement.prototype;
  HTMLDialogElement.prototype.showModal = function (this: HTMLDialogElement) {
    const state = states.get(this);
    if (!(this.open && state?.closing)) showModal.call(this);
    rise(this, pressed?.isConnected ? pressed : this.matches('.find-box') ? document.querySelector<HTMLElement>('.find') : null);
    const now = states.get(this)!;
    if (now.wired) return;
    now.wired = true;
    this.addEventListener('cancel', (event) => { event.preventDefault(); this.close(); });
    hold(this);
  };
  HTMLDialogElement.prototype.close = function (this: HTMLDialogElement, value?: string) {
    if (this.open) sink(this, () => close.call(this, value));
  };
}

/** A few choices that grow out of their button. */
export function openMenu(from: HTMLElement, label: string, choices: { name: string; icon?: string; chosen?: boolean; choose: () => void }[], head = '') {
  const menu = make('div', 'menu glass'), stop = new AbortController(), at = from.getBoundingClientRect();
  menu.setAttribute('role', 'menu');
  menu.setAttribute('aria-label', label);
  const shut = (back = false) => {
    stop.abort();
    from.setAttribute('aria-expanded', 'false');
    sink(menu, () => { menu.remove(); if (back) from.focus({ preventScroll: true }); });
  };
  const buttons = choices.map(({ name, icon, chosen, choose }) => {
    const button = make('button');
    button.type = 'button';
    button.setAttribute('role', chosen === undefined ? 'menuitem' : 'menuitemradio');
    if (chosen !== undefined) button.setAttribute('aria-checked', String(chosen));
    // Icons are constants of this site.
    button.innerHTML = `${icon || ''}<span></span>${chosen === undefined ? '' : '<svg viewBox="0 0 24 24" class="ic tick" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>'}`;
    button.querySelector('span')!.textContent = name;
    button.addEventListener('click', () => { shut(true); choose(); });
    return button;
  });
  if (head) menu.dataset.head = head; // the label of the menu says it aloud
  menu.append(...buttons);
  menu.style.top = `${at.top}px`;
  menu.style.right = `${document.documentElement.clientWidth - at.right}px`;
  document.body.append(menu);
  from.setAttribute('aria-expanded', 'true');
  rise(menu, from);
  buttons[Math.max(0, choices.findIndex(({ chosen }) => chosen))].focus({ preventScroll: true });
  menu.addEventListener('keydown', (event) => {
    const now = buttons.indexOf(document.activeElement as HTMLButtonElement), step = { ArrowDown: 1, ArrowUp: -1 }[event.key];
    if (step) { event.preventDefault(); buttons[(now + step + buttons.length) % buttons.length].focus(); }
    if (event.key === 'Escape' || event.key === 'Tab') { event.preventDefault(); shut(true); }
    event.stopPropagation();
  });
  setTimeout(() => { if (!stop.signal.aborted) addEventListener('pointerdown', (event) => { if (!menu.contains(event.target as Node)) shut(); }, stop); });
}
