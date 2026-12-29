/** Field, chapter and section side by side. Every step is a link of its own;
 * here a step shows what lies under it instead of leaving the page. On a phone
 * one step is seen at a time. The last place is kept for this tab. */
const KEPT = 'asher-levels', phone = matchMedia('(max-width: 860px)');
const all = <T extends HTMLElement>(what: string, within: ParentNode) => [...within.querySelectorAll<T>(what)];
const kept = () => { try { return sessionStorage.getItem(KEPT); } catch { return null; } };

const links = (box: HTMLElement, step: 1 | 2) => all<HTMLAnchorElement>(step === 1 ? '.lv-1 a' : '.lv-2 a', box);
const groupOf = (chapter: Element) => chapter.closest<HTMLElement>('[data-lv-of]')!.dataset.lvOf!;

/** Shows one chapter, and the field it stands in. */
function choose(box: HTMLElement, chapter: HTMLAnchorElement) {
  const group = groupOf(chapter);
  const mark = (list: HTMLAnchorElement[], key?: string) => list.forEach((link) => { if (link.dataset.lv === key) link.setAttribute('aria-current', 'true'); else link.removeAttribute('aria-current'); });
  mark(links(box, 1), group); mark(links(box, 2), chapter.dataset.lv);
  all('.lv-2 > [data-lv-of]', box).forEach((part) => { part.hidden = part.dataset.lvOf !== group; });
  all('.lv-3 > [data-lv-of]', box).forEach((part) => { part.hidden = part.dataset.lvOf !== chapter.dataset.lv; });
}

function go(box: HTMLElement, at: number) {
  const from = Number(box.dataset.at);
  box.dataset.at = String(at);
  box.classList.remove('is-in', 'is-out');
  if (!phone.matches || at === from) return;
  void box.offsetWidth; // The same way twice is drawn twice.
  box.classList.add(at > from ? 'is-in' : 'is-out');
  if (box.getBoundingClientRect().top < 0) box.scrollIntoView({ block: 'start' });
  // The focus goes where the reader went, or back to what was opened.
  (at > from ? box.querySelector<HTMLElement>(`.lv-${at} > :not([hidden]) .lv-back`) : box.querySelector<HTMLElement>(`.lv-${at} [aria-current]`))?.focus({ preventScroll: true });
}

function init(box: HTMLElement) {
  if (box.classList.contains('is-live')) return;
  box.classList.add('is-live');
  const inMenu = Boolean(box.closest('.menu-panel'));
  const chapters = links(box, 2), last = new Map<string, HTMLAnchorElement>();
  const show = (chapter: HTMLAnchorElement, remember = true) => {
    choose(box, chapter);
    last.set(groupOf(chapter), chapter);
    if (remember) try { sessionStorage.setItem(KEPT, chapter.dataset.lv!); } catch { /* It opens at its beginning next time. */ }
  };
  // The address knows best, then this tab's last place, then the page itself.
  const asked = new URLSearchParams(location.search), here = /\/catalog\/([^/]+)\/$/.exec(location.pathname)?.[1] || asked.get('chapter') || asked.get('topic');
  const start = chapters.find((link) => link.dataset.lv === here) || (asked.has('group') && !inMenu ? undefined : chapters.find((link) => link.dataset.lv === kept()));
  if (start) show(start, false);
  if (asked.has('group') && !inMenu) box.dataset.at = '2';

  const open = (link: HTMLAnchorElement) => {
    if (link.closest('.lv-1')) {
      const first = chapters.filter((chapter) => groupOf(chapter) === link.dataset.lv);
      show(last.get(link.dataset.lv!) || first[0]); go(box, 2);
    } else { show(link); go(box, 3); }
  };
  box.addEventListener('click', (event) => {
    const target = event.target as Element, back = target.closest<HTMLElement>('[data-lv-back]');
    if (back) { go(box, Number(back.dataset.lvBack)); return; }
    const link = target.closest<HTMLAnchorElement>('a[data-lv]');
    if (!link || event.metaKey || event.ctrlKey || event.shiftKey) return;
    // Pressed again, a chapter that is already shown opens its page.
    if (!phone.matches && link.closest('.lv-2') && link.hasAttribute('aria-current')) return;
    event.preventDefault(); open(link);
  });
  // In the menu, resting on an entry is enough. Passing over it on the way to
  // the next column is not.
  let rest = 0;
  if (inMenu) box.addEventListener('pointerover', (event) => {
    clearTimeout(rest);
    const link = (event.target as Element).closest<HTMLAnchorElement>('a[data-lv]');
    if (event.pointerType === 'mouse' && link && !phone.matches && !link.hasAttribute('aria-current')) rest = window.setTimeout(() => open(link), 140);
  });
  box.addEventListener('keydown', (event) => {
    const at = document.activeElement as HTMLElement, column = at?.closest('.lv');
    if (!column || !at.matches('a') || !['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(event.key)) return;
    const step = column.matches('.lv-1') ? 1 : column.matches('.lv-2') ? 2 : 3;
    const row = all('a', column).filter((link) => link.offsetParent), to = row[row.indexOf(at) + (event.key === 'ArrowDown' ? 1 : -1)];
    event.preventDefault();
    if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
      to?.focus();
      if (to?.dataset.lv && !phone.matches) open(to as HTMLAnchorElement);
    } else if (event.key === 'ArrowRight' && step < 3) {
      if (phone.matches) open(at as HTMLAnchorElement);
      else box.querySelector<HTMLElement>(step === 1 ? '.lv-2 [aria-current]' : '.lv-3 > :not([hidden]) li a')?.focus();
    } else if (event.key === 'ArrowLeft' && step > 1) {
      if (phone.matches) go(box, step - 1);
      else box.querySelector<HTMLElement>(`.lv-${step - 1} [aria-current]`)?.focus();
    }
  });
}

export function initLevels(within: ParentNode = document) { all('[data-levels]', within).forEach(init); }
