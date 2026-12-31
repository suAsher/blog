import { all, lit } from './cascade';
import { make } from './dom';
import { keptFind, rememberFind } from './recent';
import { fold, has, wordsOf } from './terms';

/** What this reader did with an article, if anything. */
export type Known = (id: string) => { read?: boolean | number; progress?: number } | undefined;
const ID = /\/([a-f0-9]{32})\//;

/** A long page of articles, or of points: the sections beside it say where one
 * is and lead to the others, a field narrows it. On a small window the sections
 * fold into one button that always names the open one. */
export function initChapter(root: ParentNode, known?: Known): (() => void) | undefined {
  const page = root.querySelector<HTMLElement>('[data-chapter]'), side = page?.querySelector<HTMLElement>('.ch-side'), parts = page ? all('.part', page) : [];
  if (!page || !side || !parts.length || page.dataset.ready !== undefined) return undefined;
  page.dataset.ready = '';
  const form = side.querySelector<HTMLFormElement>('[data-tools]')!, field = form.querySelector('input'), pick = form.querySelector<HTMLButtonElement>('[data-pick]')!;
  const nav = side.querySelector<HTMLElement>('.ch-secs')!, links = all<HTMLAnchorElement>('a[data-s]', nav), counts = links.map((link) => link.querySelector('small')!.textContent!);
  const unit = form.dataset.unit || '篇', name = fold(form.dataset.name || '');
  const smooth = () => (matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth') as ScrollBehavior;

  /* Where one is. The last sections cannot reach the top: the one that was chosen
     stays chosen until the reader moves the page. */
  let held = false, here = -1;
  const say = (index: number) => {
    if (index === here) return;
    here = index;
    links.forEach((link, at) => { link.classList.toggle('is-on', at === index); if (at === index) link.setAttribute('aria-current', 'true'); else link.removeAttribute('aria-current'); });
    const link = links[index];
    if (!link) return;
    lit(link);
    pick.querySelector('[data-picked]')!.textContent = link.firstElementChild!.textContent;
    pick.querySelector('[data-picked-at]')!.textContent = `${index + 1} / ${links.length}`;
    const row = link.parentElement!;
    if (row.offsetTop < nav.scrollTop + 40 || row.offsetTop + row.offsetHeight > nav.scrollTop + nav.clientHeight - 40) nav.scrollTo({ top: row.offsetTop - nav.clientHeight / 2, behavior: smooth() });
  };
  /** Where a section stands once one has been led to it. */
  const stop = () => (parseFloat(getComputedStyle(document.documentElement).scrollPaddingTop) || 0) + (parseFloat(getComputedStyle(parts[0]).scrollMarginTop) || 0);
  const line = () => stop() + 40;
  const look = () => {
    if (held) return;
    const edge = line(), passed = parts.findLastIndex((part) => !part.hidden && part.getBoundingClientRect().top < edge);
    say(passed >= 0 ? passed : Math.max(0, parts.findIndex((part) => !part.hidden)));
  };
  let queued = 0;
  addEventListener('scroll', () => { queued ||= requestAnimationFrame(() => { queued = 0; look(); }); }, { passive: true });
  for (const kind of ['wheel', 'touchmove', 'keydown'] as const) addEventListener(kind, () => { held = false; }, { passive: true });

  /* The folded list. */
  const open = (wanted: boolean, back = false) => {
    if (side.classList.contains('is-open') === wanted) return;
    side.classList.toggle('is-open', wanted); pick.setAttribute('aria-expanded', String(wanted));
    if (wanted) { const link = links[here] || links[0]; lit(link, true); nav.scrollTop = link.parentElement!.offsetTop - nav.clientHeight / 2; link.focus({ preventScroll: true }); } else if (back) pick.focus({ preventScroll: true });
  };
  pick.addEventListener('click', () => open(!side.classList.contains('is-open')));
  addEventListener('pointerdown', (event) => { if (!side.contains(event.target as Node)) open(false); });
  side.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && side.classList.contains('is-open')) { event.stopPropagation(); open(false, true); return; }
    const at = links.indexOf(document.activeElement as HTMLAnchorElement), step = event.key === 'ArrowDown' ? 1 : event.key === 'ArrowUp' ? -1 : 0;
    if (at < 0 || !step) return;
    event.preventDefault();
    for (let to = at + step; links[to]; to += step) if (!links[to].parentElement!.hidden) { links[to].focus(); break; }
  });
  const go = (index: number) => {
    const part = parts[index];
    open(false);
    history.replaceState(history.state, '', `#${part.id}`); // a copied address leads to what is shown
    held = true;
    part.scrollIntoView({ behavior: 'instant' });
    part.focus({ preventScroll: true });
    say(index);
  };
  nav.addEventListener('click', (event) => {
    const link = (event.target as Element).closest<HTMLAnchorElement>('a[data-s]');
    if (!link || event.metaKey || event.ctrlKey || event.shiftKey) return;
    event.preventDefault();
    go(links.indexOf(link));
  });

  /* Narrowing: by words, by number, and by what has not been read. */
  const rows = parts.flatMap((part, index) => all('ol > li', part).map((row) => ({
    row, index, link: row.querySelector('a')!, id: ID.exec(row.querySelector('a')!.pathname)?.[1] || '', number: Number(row.querySelector('.part-number')?.textContent || 0),
    section: part.id, words: fold(`${row.textContent} | ${part.querySelector('h2')?.textContent}`),
  })));
  const note = make('p', 'ch-found'); note.setAttribute('role', 'status'); note.hidden = true;
  parts[0].before(note);
  let unread = false;
  const narrow = () => {
    // "Go 198", "go198" and "198" all mean the same lesson here.
    const asked = wordsOf(field?.value || '').map((word) => (name && word.startsWith(name) && /^\d+$/.test(word.slice(name.length)) ? word.slice(name.length) : word)).filter((word) => word !== name);
    const on = asked.length > 0 || unread, found = parts.map(() => 0);
    for (const { row, index, id, number, section, words } of rows) {
      row.hidden = !(asked.every((word, at) => (/^\d{2}\.\d*$/.test(word) ? section.startsWith(word) : /^\d{1,3}$/.test(word) && number ? number === Number(word) : has(words, word, at === asked.length - 1))) && !(unread && known?.(id)?.read));
      if (!row.hidden) found[index]++;
    }
    parts.forEach((part, index) => {
      part.hidden = on && !found[index];
      links[index].parentElement!.hidden = part.hidden;
      links[index].querySelector('small')!.textContent = on ? String(found[index]) : counts[index];
    });
    page.classList.toggle('is-filtered', on);
    const total = found.reduce((sum, n) => sum + n, 0);
    note.hidden = !asked.length;
    if (asked.length) {
      const link = make('a', '', '搜全部文章');
      link.href = `${form.getAttribute('action')}?q=${encodeURIComponent(field!.value.trim())}`;
      note.replaceChildren(total ? `这里有 ${total} ${unit}符合。` : '这里没有。', link);
    }
    here = -1; look();
  };
  let top = 0, later = 0;
  field?.addEventListener('input', () => {
    held = false;
    const before = page.classList.contains('is-filtered');
    if (!before) top = scrollY;
    narrow();
    // Results begin below the bar; an emptied field gives the old place back.
    const start = parts[0].parentElement!.getBoundingClientRect().top + scrollY - stop();
    if (page.classList.contains('is-filtered')) { if (scrollY > start) scrollTo({ top: start, behavior: 'instant' }); } else if (before) scrollTo({ top, behavior: 'instant' });
    clearTimeout(later); later = window.setTimeout(() => rememberFind(field.value.trim()), 250);
  });
  const firstFound = () => page.querySelector<HTMLAnchorElement>('.part:not([hidden]) li:not([hidden]) > a');
  field?.addEventListener('keydown', (event) => { if (event.key === 'ArrowDown') { const first = firstFound(); if (first) { event.preventDefault(); event.stopPropagation(); first.focus(); } } });
  form.addEventListener('submit', (event) => { event.preventDefault(); if (field?.value.trim()) firstFound()?.click(); });
  page.addEventListener('click', () => { if (field) rememberFind(field.value.trim()); }, { capture: true });
  const find = keptFind();
  if (find && field) { field.value = find; narrow(); }

  /* What has been read: a mark on each row, and the button goes on from there. */
  const start = page.querySelector<HTMLAnchorElement>('[data-start]'), size = page.querySelector('.ch-size'), first = start?.getAttribute('href');
  const mark = () => {
    if (!known) return;
    let done = 0, next: (typeof rows)[number] | undefined, last = -1;
    rows.forEach((one, at) => {
      const now = one.id ? known(one.id) : undefined, text = now?.read ? '已读' : now?.progress ? `读到 ${Math.round(now.progress)}%` : '';
      let state = one.row.querySelector('.part-state');
      if (!text) state?.remove();
      else { if (!state) { state = make('span', 'part-state'); one.row.append(state); } state.textContent = text; }
      one.row.classList.toggle('is-done', Boolean(now?.read));
      if (now?.read) done++;
      if (text) last = at;
    });
    if (!start || !size || !first) return;
    // On from the last one that was opened: itself when it is not finished, or the next.
    if (last >= 0) next = rows.slice(last).find((one) => !known(one.id)?.read) || rows.find((one) => !known(one.id)?.read);
    start.setAttribute('href', next ? next.link.getAttribute('href')! : first);
    start.firstElementChild!.textContent = next ? `接着读：${next.link.lastElementChild!.textContent}` : '从第一篇读起';
    size.querySelector('.ch-done')?.remove();
    if (done) size.append(make('span', 'ch-done', `，已读 ${done} 篇`));
    let only = page.querySelector<HTMLButtonElement>('.ch-unread');
    if (!done) { only?.remove(); if (unread) { unread = false; narrow(); } return; }
    if (!only) {
      only = make('button', 'ch-unread', '只看没读过的'); only.type = 'button'; only.setAttribute('aria-pressed', 'false');
      only.addEventListener('click', () => { unread = !unread; only!.setAttribute('aria-pressed', String(unread)); held = false; narrow(); });
      form.append(only);
    }
    if (unread) narrow();
  };
  mark();
  /* A link into the page chooses its section, also one that cannot reach the top. */
  const linked = () => { let id = ''; try { id = decodeURIComponent(location.hash.slice(1)); } catch { /* Not one of ours. */ } const at = parts.findIndex((part) => part.id === id && !part.hidden); if (at < 0) return false; held = true; say(at); return true; };
  if (!linked()) look();
  addEventListener('hashchange', linked);
  new ResizeObserver(() => { const link = links[here]; if (link?.offsetHeight) lit(link, true); }).observe(nav);
  return mark;
}
