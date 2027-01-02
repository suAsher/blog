import { announce, control, copyExact, make, takes } from './dom';

/** Rows of a table, chosen to be copied or laid side by side. What is shown is
 * what the author wrote: nothing is sorted, rounded or worked out. */
const said = (cell: Element) => (cell.textContent || '').replace(/[ \t\u00a0]+/g, ' ').trim();

/** A cell for a spreadsheet. One that a spreadsheet would take for a formula
 * gets an apostrophe in front; signed figures are left as they are. */
export function forSheet(cell: string): { text: string; guarded: boolean } {
  const guarded = /^[=@\t\r]/.test(cell) || /^[+-]/.test(cell) && !/^[+-]\s?[\d.,]+\s*[%‰]?(?:\s?[a-zA-Zμµ/·]+)?$/.test(cell), text = guarded ? `'${cell}` : cell;
  return { text: /["\t\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text, guarded };
}
export function sheetOf(rows: string[][]): { text: string; guarded: number } {
  let guarded = 0;
  const text = rows.map((row) => row.map((cell) => { const one = forSheet(cell); if (one.guarded) guarded++; return one.text; }).join('\t')).join('\n');
  return { text, guarded };
}
/** The columns in which two rows say different things. */
export const differ = (one: string[], other: string[]) => one.map((cell, index) => (cell !== other[index] ? index : -1)).filter((index) => index >= 0);

export function chooseRows(body: HTMLElement, table: HTMLTableElement, title: string, resize: () => void) {
  const heads = [...table.rows[0].cells], rows = [...table.rows].slice(1), chosen = new Set<number>();
  let on = false, panel: HTMLElement | undefined, onlyDifferent = false;
  const marks = rows.map((row, index) => {
    const mark = make('input');
    mark.type = 'checkbox'; mark.className = 'row-mark'; mark.dataset.readerTools = '';
    mark.setAttribute('aria-label', `选第 ${index + 1} 行：${said(row.cells[0])}${row.cells[0].dataset.also ? ` ${row.cells[0].dataset.also}` : ''}`);
    mark.addEventListener('change', () => { if (mark.checked) chosen.add(index); else chosen.delete(index); tell(); });
    return mark;
  });
  const say = make('b', 'row-say'), copy: HTMLButtonElement = takes(control('复制所选', 'viewer-button', () => take([...chosen].sort((a, b) => a - b)))), lay = control('对照这两行', 'viewer-button', () => compare()), done = control('完成', 'viewer-button', () => stop());
  say.setAttribute('role', 'status');
  const strip = make('div', 'line-strip row-strip');
  strip.setAttribute('role', 'group'); strip.setAttribute('aria-label', '选中的行'); strip.append(say, lay, copy, done);
  const tell = () => {
    rows.forEach((row, index) => { row.classList.toggle('is-chosen', chosen.has(index)); marks[index].checked = chosen.has(index); });
    say.textContent = !chosen.size ? '选两行来对照' : chosen.size === 1 ? '已选 1 行，再选一行' : `已选 ${chosen.size} 行`;
    lay.disabled = chosen.size !== 2; copy.hidden = !chosen.size;
  };
  const cellsOf = (index: number) => [...rows[index].cells].map(said);
  const take = (list: number[]) => {
    const { text, guarded } = sheetOf([heads.map(said), ...list.map(cellsOf)]);
    void copyExact(text, copy, table).then(() => announce(`已复制 ${list.length} 行，带表头${guarded ? `。${guarded} 格开头像公式，前面加了撇号` : ''}`));
  };
  const fill = (into: HTMLElement, from: Element) => { for (const node of from.childNodes) if (!(node instanceof Element && node.matches('.row-mark'))) into.append(node.cloneNode(true)); if (!into.textContent?.trim() && !into.firstElementChild) into.textContent = '—'; return into; };
  function compare() {
    const [a, b] = [...chosen].sort((one, other) => one - other), one = cellsOf(a), other = cellsOf(b);
    panel?.remove();
    const box = panel = make('div', 'row-pair'), grid = make('table'), head = make('tr'), sum = make('p', 'pair-sum');
    const names = rows[a].cells[0].dataset.also !== undefined ? 2 : 1, called = (index: number) => { const cells = cellsOf(index).slice(0, names); return cells.filter(Boolean).join(' · ') || `第 ${index + 1} 行`; };
    // What names the rows stands above them already.
    const apart = new Set(differ(one, other).filter((index) => index >= names)), all = apart.size === heads.length - names, list = heads.map(said).filter((_, index) => apart.has(index));
    box.classList.toggle('is-all', all);
    sum.textContent = !apart.size ? '名称以外，每一格都相同' : all ? '每一项都不同' : `${apart.size} 项不同：${list.slice(0, 5).join('、')}${list.length > 5 ? '等' : ''}`;
    const corner = make('th', '', '项目'); corner.scope = 'col';
    head.append(corner, ...[a, b].map((index) => { const cell = make('th'); cell.scope = 'col'; cell.append(called(index), make('small', '', `第 ${index + 1} 行`)); return cell; }));
    grid.append(make('thead')); grid.tHead!.append(head);
    const lines = make('tbody');
    heads.forEach((name, index) => {
      if (index < names) return;
      const row = make('tr', apart.has(index) ? 'is-apart' : ''), label = make('th'), mark = apart.has(index) && !all ? make('small', 'pair-mark', '不同') : undefined;
      label.scope = 'row'; fill(label, name); if (mark) label.append(mark);
      row.append(label, fill(make('td'), rows[a].cells[index]), fill(make('td'), rows[b].cells[index]));
      lines.append(row);
    });
    grid.append(lines); grid.setAttribute('aria-label', `${title}，第 ${a + 1} 行和第 ${b + 1} 行对照`);
    const only = control('只看不同的', 'viewer-button', () => { onlyDifferent = !onlyDifferent; only.setAttribute('aria-pressed', String(onlyDifferent)); box.classList.toggle('is-only', onlyDifferent); });
    only.setAttribute('aria-pressed', String(onlyDifferent)); box.classList.toggle('is-only', onlyDifferent); only.hidden = !apart.size || all;
    const acts = make('div', 'pair-acts'), again = control('换两行', 'viewer-button', () => { panel?.remove(); panel = undefined; body.hidden = false; strip.hidden = false; chosen.clear(); tell(); resize(); marks[a].focus({ preventScroll: true }); rows[a].scrollIntoView({ block: 'nearest' }); });
    const both: HTMLButtonElement = control('复制对照', 'viewer-button', () => {
      const { text, guarded } = sheetOf([['项目', called(a), called(b)], ...heads.map((name, index) => [said(name), one[index], other[index]]).filter((_, index) => index >= names && (!onlyDifferent || all || apart.has(index)))]);
      void copyExact(text, both, grid).then(() => { if (guarded) announce(`已复制。${guarded} 格开头像公式，前面加了撇号`); });
    });
    takes(both); acts.append(only, both, again);
    box.append(sum, grid, acts); box.tabIndex = -1;
    body.hidden = true; strip.hidden = true; body.after(box); box.focus({ preventScroll: true });
    announce(sum.textContent);
  }
  const start = () => {
    if (on) return;
    on = true; table.classList.add('is-choosing');
    rows.forEach((row, index) => { row.cells[0].prepend(marks[index]); row.addEventListener('click', pick); });
    tell(); resize(); marks[0]?.focus({ preventScroll: true });
  };
  /** The whole row is the target, except for links in it and words being selected. */
  function pick(this: HTMLTableRowElement, event: MouseEvent) {
    if ((event.target as Element).closest('a, input, button') || String(getSelection()).trim()) return;
    const mark = marks[rows.indexOf(this)]; mark.checked = !mark.checked; mark.dispatchEvent(new Event('change'));
  }
  let ended = () => { /* Set by whoever shows the tools. */ };
  const stop = () => {
    on = false; chosen.clear(); tell(); table.classList.remove('is-choosing');
    rows.forEach((row, index) => { marks[index].remove(); row.removeEventListener('click', pick); });
    resize(); ended();
  };
  return { strip, start, whenDone: (call: () => void) => { ended = call; } };
}
/** Whether rows can be told apart and laid side by side: plain cells, a heading, enough of both. */
export const comparable = (table: HTMLTableElement) => table.rows.length > 3 && (table.rows[0]?.cells.length || 0) > 2 && [...table.rows].every((row) => row.cells.length === table.rows[0].cells.length);
