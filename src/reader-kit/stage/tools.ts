import { make } from '../dom';

const plain = (text: string) => text.toLowerCase().replace(/\s+/g, ' ').trim();

/** Finding one article in a long category: by words, by its number, or by
 * section. The bar stays in sight, so it also says which section is open. */
export function initTools(text: HTMLElement, parts: HTMLElement[]): (reading: number) => void {
  const bar = text.querySelector<HTMLFormElement>('.split-tools');
  const field = bar?.querySelector('input'), jump = bar?.querySelector('select');
  if (!bar || !field || !jump) return () => { /* A short category needs none. */ };
  const rows = parts.flatMap((part) => [...part.querySelectorAll<HTMLElement>('ol > li')].map((row) => ({
    row, number: Number(row.querySelector('.part-number')?.textContent || 0), words: plain(`${row.textContent} ${part.querySelector('h2')?.textContent}`),
  })));
  const name = plain(bar.dataset.name || '');
  const note = make('p', 'split-found'); note.setAttribute('role', 'status'); note.hidden = true; bar.after(note);
  const filter = () => {
    // "Go 198", "go198" and "198" all mean the same lesson here.
    const asked = plain(field.value).split(' ').map((word) => (name && word.startsWith(name) && word !== name ? word.slice(name.length) : word)).filter((word) => word && word !== name);
    let found = 0;
    for (const { row, number, words } of rows) {
      row.hidden = !asked.every((word) => (/^\d{1,3}$/.test(word) && number ? number === Number(word) : words.includes(word)));
      if (!row.hidden) found++;
    }
    parts.forEach((part) => { part.hidden = asked.length > 0 && !part.querySelector('ol > li:not([hidden])'); });
    text.classList.toggle('is-filtered', asked.length > 0);
    note.hidden = !asked.length;
    if (asked.length) {
      note.textContent = found ? `找到 ${found} 篇` : '这一类里没有。';
      if (!found) { const link = make('a', '', '到全部目录里找'); link.href = `${bar.getAttribute('action')}?q=${encodeURIComponent(field.value.trim())}`; note.append(link); }
    }
    return asked.length > 0;
  };
  let top = 0;
  field.addEventListener('input', () => {
    const before = text.classList.contains('is-filtered');
    if (!before) top = scrollY;
    const after = filter();
    // Results begin below the bar; an emptied field gives the old place back.
    if (after) { const start = text.getBoundingClientRect().top + scrollY - parseFloat(getComputedStyle(bar).top || '0'); if (scrollY > start) scrollTo({ top: start, behavior: 'instant' }); }
    else if (before) scrollTo({ top, behavior: 'instant' });
  });
  bar.addEventListener('submit', (event) => {
    event.preventDefault();
    if (text.classList.contains('is-filtered')) text.querySelector<HTMLAnchorElement>('.part:not([hidden]) li:not([hidden]) > a')?.click();
  });
  jump.addEventListener('change', () => {
    if (field.value) { field.value = ''; filter(); }
    parts[jump.selectedIndex]?.scrollIntoView({ behavior: 'instant' });
  });
  bar.dataset.ready = '';
  return (reading) => { if (jump.selectedIndex !== reading) jump.selectedIndex = reading; };
}
