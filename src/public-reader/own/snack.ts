import { control, make } from '../../reader-kit/dom';

let shown: HTMLElement | undefined, timer = 0;
/** Says what was done, and lets it be taken back for a while. */
export function snack(text: string, act: string, back: () => void) {
  shown?.remove(); clearTimeout(timer);
  const box = shown = make('div', 'snack'), gone = () => { box.remove(); };
  box.setAttribute('role', 'status');
  box.append(make('span', '', text), control(act, '', () => { gone(); back(); }));
  // Over an open dialog only what is inside it can be seen and reached.
  (document.querySelector('dialog[open]') || document.body).append(box);
  const wait = () => { timer = window.setTimeout(gone, 10000); };
  box.addEventListener('pointerenter', () => clearTimeout(timer)); box.addEventListener('pointerleave', wait);
  box.addEventListener('focusin', () => clearTimeout(timer)); box.addEventListener('focusout', wait);
  wait();
}
