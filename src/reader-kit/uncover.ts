/** What the keyboard has reached stands clear of the bars that float over the
 * page: a finger on it must not meet the bar instead. */
const BARS = '.top .tabs, .top .find, .now';

/** The height from which the floating bars cover the window. */
export function covered(): number {
  const tops = [...document.querySelectorAll<HTMLElement>(BARS)].filter((bar) => { const look = getComputedStyle(bar); return look.position === 'fixed' && look.visibility !== 'hidden' && look.display !== 'none' && bar.offsetHeight > 0; }).map((bar) => bar.getBoundingClientRect().top).filter((top) => top > innerHeight / 2);
  return Math.min(innerHeight, ...tops);
}
/** Moves the page by as much as it takes to see all of it. What must stay in sight
 * above it, usually itself, is never pushed under the top bar. */
export function uncover(target: HTMLElement, room = 16, above: HTMLElement = target): void {
  const low = covered();
  if (low >= innerHeight) return;
  const box = target.getBoundingClientRect(), by = Math.min(box.bottom - low + room, above.getBoundingClientRect().top - 80);
  if (by > 0) scrollBy({ top: by, behavior: 'instant' });
}
export function initUncover(): void {
  // Only on the way through the page: focus given back by a closed window moves nothing.
  let walking = false;
  addEventListener('keydown', (event) => { walking = event.key === 'Tab' || event.key.startsWith('Arrow'); setTimeout(() => { walking = false; }); }, true);
  document.addEventListener('focusin', (event) => {
    const target = event.target as HTMLElement;
    if (!walking || target.closest(`dialog, ${BARS}, .top, .look-box`)) return;
    // One bar makes way for another when the page moves, so it is looked at once more.
    requestAnimationFrame(() => { uncover(target); setTimeout(() => { if (document.activeElement === target) uncover(target); }, 320); });
  });
}
