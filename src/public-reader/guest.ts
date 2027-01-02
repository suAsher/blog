import { control, make } from '../reader-kit/dom';

/** Without an account the text is for reading here. The buttons that copy are not
 * shown and words cannot be chosen (css/gate.css); this catches the rest and says
 * how it is done. What a browser was sent it also has: this is a closed door, not
 * a lock. */
const OWN = 'input, textarea, [contenteditable], .line-address';
export function initGuest(): void {
  if (!document.documentElement.hasAttribute('data-guest')) return;
  const inside = (target: EventTarget | null) => target instanceof Element && Boolean(target.closest(OWN));
  let box: HTMLElement | undefined, timer = 0;
  const tell = () => {
    box?.remove(); clearTimeout(timer);
    const one = box = make('div', 'snack'), go = make('a', '', '登录');
    go.href = `/login/?next=${encodeURIComponent(location.pathname)}`;
    one.setAttribute('role', 'status');
    one.append(make('span', '', '登录后可以复制'), go, control('知道了', '', () => one.remove()));
    (document.querySelector('dialog[open]') || document.body).append(one);
    timer = window.setTimeout(() => one.remove(), 6000);
  };
  for (const kind of ['copy', 'cut'] as const) document.addEventListener(kind, (event) => {
    const chosen = getSelection(), from = chosen?.anchorNode instanceof Element ? chosen.anchorNode : chosen?.anchorNode?.parentElement;
    if (inside(event.target) || inside(document.activeElement) || inside(from || null)) return;
    event.preventDefault(); tell();
  });
  document.addEventListener('dragstart', (event) => { if (!inside(event.target)) event.preventDefault(); });
  document.addEventListener('contextmenu', (event) => { if (event.target instanceof Element && event.target.closest('.prose img, .prose pre, .viewer img, .viewer pre')) event.preventDefault(); });
}
