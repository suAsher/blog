import { make } from '../dom';
import { keptFind, rememberFind } from '../recent';
import { fold, has, wordsOf } from '../terms';

/** Finding one article in a long category: by words, by its number, or by
 * section. The bar stays in sight, so it also says which section is open. */
export function initTools(text: HTMLElement, parts: HTMLElement[], go: (part: number) => void): (reading: number) => void {
  const bar = text.querySelector<HTMLFormElement>('.split-tools');
  const field = bar?.querySelector('input'), jump = bar?.querySelector('select');
  if (!bar || !field || !jump) return () => { /* A short category needs none. */ };
  const rows = parts.flatMap((part) => [...part.querySelectorAll<HTMLElement>('ol > li')].map((row) => ({
    row, number: Number(row.querySelector('.part-number')?.textContent || 0), section: part.id, words: fold(`${row.textContent} | ${part.querySelector('h2')?.textContent}`),
  })));
  const name = fold(bar.dataset.name || '');
  const note = make('p', 'split-found'); note.setAttribute('role', 'status'); note.hidden = true; bar.after(note);
  const several = new Option('多个小节的结果', ''); several.hidden = true;
  const filtered = () => text.classList.contains('is-filtered');
  let reading = 0;
  const say = () => {
    const open = parts.flatMap((part, index) => (part.hidden ? [] : [index]));
    const one = !filtered() ? reading : open.length === 1 ? open[0] : -1;
    if (one < 0) { if (!several.isConnected) jump.append(several); several.text = open.length ? `${open.length} 个小节的结果` : '没有结果'; several.selected = true; return; }
    several.remove();
    if (jump.selectedIndex !== one) jump.selectedIndex = one;
  };
  const filter = () => {
    // "Go 198", "go198" and "198" all mean the same lesson here.
    const asked = wordsOf(field.value).map((word) => (name && word.startsWith(name) && /^\d+$/.test(word.slice(name.length)) ? word.slice(name.length) : word)).filter((word) => word !== name);
    let found = 0;
    for (const { row, number, section, words } of rows) {
      row.hidden = !asked.every((word, index) => (/^\d{2}\.\d*$/.test(word) ? section.startsWith(word) : /^\d{1,3}$/.test(word) && number ? number === Number(word) : has(words, word, index === asked.length - 1)));
      if (!row.hidden) found++;
    }
    parts.forEach((part) => { part.hidden = asked.length > 0 && !part.querySelector('ol > li:not([hidden])'); });
    text.classList.toggle('is-filtered', asked.length > 0);
    note.hidden = !asked.length;
    if (asked.length) {
      note.textContent = found ? `找到 ${found} ${bar.dataset.unit || '篇'}` : '这一类里没有。';
      if (!found) { const link = make('a', '', '到全部目录里找'); link.href = `${bar.getAttribute('action')}?q=${encodeURIComponent(field.value.trim())}`; note.append(link); }
    }
    say();
  };
  let top = 0, later = 0;
  const upTo = () => { const start = text.getBoundingClientRect().top + scrollY - parseFloat(getComputedStyle(bar).top || '0'); if (scrollY > start) scrollTo({ top: start, behavior: 'instant' }); };
  field.addEventListener('input', () => {
    const before = filtered();
    if (!before) top = scrollY;
    filter();
    // Results begin below the bar; an emptied field gives the old place back.
    if (filtered()) upTo(); else if (before) scrollTo({ top, behavior: 'instant' });
    clearTimeout(later); later = window.setTimeout(() => rememberFind(field.value.trim()), 250);
  });
  text.addEventListener('click', () => rememberFind(field.value.trim()), { capture: true });
  bar.addEventListener('submit', (event) => {
    event.preventDefault();
    if (filtered()) text.querySelector<HTMLAnchorElement>('.part:not([hidden]) li:not([hidden]) > a')?.click();
  });
  jump.addEventListener('change', () => {
    const wanted = jump.selectedIndex;
    if (wanted >= parts.length) return;
    if (field.value) { field.value = ''; filter(); rememberFind(''); }
    go(wanted);
  });
  const find = keptFind();
  if (find) { field.value = find; filter(); }
  bar.dataset.ready = '';
  return (now) => { reading = now; if (!filtered()) say(); };
}
