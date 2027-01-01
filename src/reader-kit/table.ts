import { announce, control, edges, hide, make, stickyTop, watchEdges } from './dom';
import { chooseRows, comparable } from './rows';
import { openViewer } from './viewer';

/** Rough width of a text in Chinese characters. */
export const measure = (text: string) =>
  [...text.trim()].reduce((sum, letter) => sum + (letter.charCodeAt(0) > 0x2e7f ? 1 : 0.55), 0);

/** Columns of figures, units and short words stay whole; explanations get room to wrap. */
export function columnKinds(rows: string[][]): ('tight' | 'text' | 'head')[] {
  const count = Math.max(0, ...rows.map((row) => row.length));
  return Array.from({ length: count }, (_, column) => {
    const values = rows.slice(1).map((row) => (row[column] || '').trim());
    const cells = values.map(measure);
    const head = measure(rows[0]?.[column] || '');
    const longest = Math.max(0, ...cells);
    // "474.30 / 477.89" is one reading; broken in two it is easily misread.
    const figures = values.every((value) => value.length <= 24 && !/[\u2e80-\uffff]/.test(value));
    if (longest <= 8 || figures) return head <= 7 ? 'tight' : 'head';
    return 'text';
  });
}

/** The first column names its rows when every cell is filled, short and different. */
export function namesRows(cells: string[]): boolean {
  const values = cells.map((cell) => cell.trim());
  return values.length > 1 && values.every((value) => value && measure(value) <= 14) && new Set(values).size === values.length;
}

/** How many of the first columns it takes to tell one row from another: one, or
 * two together ("上限 1" and "占用中"); 0 when even two do not. */
export function rowNames(rows: string[][]): 0 | 1 | 2 {
  if (namesRows(rows.map((row) => row[0] || ''))) return 1;
  const both = rows.map((row) => [row[0] || '', row[1] || ''].map((cell) => cell.trim()));
  return both.length > 1 && both.every((pair) => pair.every((cell) => cell && measure(cell) <= 10)) && new Set(both.map((pair) => pair.join('\n'))).size === both.length ? 2 : 0;
}

const plain = (table: HTMLTableElement) => ![...table.querySelectorAll('th, td')].some((cell) => {
  const { colSpan, rowSpan } = cell as HTMLTableCellElement;
  return colSpan > 1 || rowSpan > 1;
});

function pin(scroller: HTMLElement, table: HTMLTableElement, named: boolean, overflows: boolean) {
  table.classList.remove('is-pinned');
  if (!named || !overflows) return;
  const first = table.rows[0]?.cells[0]?.getBoundingClientRect().width || 0;
  const second = table.rows[0]?.cells[1]?.getBoundingClientRect().width || 0;
  // Pinning helps only while a whole column of figures still fits beside it.
  if (first <= scroller.clientWidth * 0.36 && first + second <= scroller.clientWidth) table.classList.add('is-pinned');
}

/** Which column stands first beside the pinned one, or that the last one was reached. */
interface Column { index: number; end: boolean }
const pinnedWidth = (table: HTMLTableElement) => { const first = table.rows[0]?.cells[0]; return first && getComputedStyle(first).position === 'sticky' ? first.getBoundingClientRect().width : 0; };
function columnOf(scroller: HTMLElement, table: HTMLTableElement): Column | undefined {
  if (scroller.scrollLeft <= 4) return undefined;
  const from = scroller.getBoundingClientRect().left + scroller.clientLeft + pinnedWidth(table);
  return { index: Math.max(1, [...table.rows[0].cells].findIndex((cell) => cell.getBoundingClientRect().left >= from - 4)), end: !edges(scroller).after };
}
function showColumn(scroller: HTMLElement, table: HTMLTableElement, column?: Column) {
  const cell = column && table.rows[0]?.cells[column.index];
  if (!cell || !edges(scroller).overflows) return;
  scroller.scrollLeft = column.end ? scroller.scrollWidth : scroller.scrollLeft + cell.getBoundingClientRect().left - scroller.getBoundingClientRect().left - scroller.clientLeft - pinnedWidth(table);
}
/** Keeps the column in sight when the window is turned or its size changes. */
function keepColumn(scroller: HTMLElement, table: HTMLTableElement, column = columnOf(scroller, table)) {
  let width = scroller.clientWidth;
  scroller.addEventListener('scroll', () => { if (scroller.clientWidth === width) column = columnOf(scroller, table); }, { passive: true });
  new ResizeObserver(() => { if (scroller.clientWidth === width) return; width = scroller.clientWidth; const want = column; requestAnimationFrame(() => { showColumn(scroller, table, want); column = want; }); }).observe(scroller);
}

export function enhanceTables(root: ParentNode): void {
  root.querySelectorAll<HTMLTableElement>('table').forEach((table) => {
    if (table.closest('.chart-data, .viewer, .content-widget, .explore-widget') || table.dataset.ready) return;
    table.dataset.ready = 'true';
    let scroller = table.closest<HTMLElement>('.table-wrap');
    if (!scroller) { scroller = make('div', 'table-wrap'); table.before(scroller); scroller.append(table); }
    const area = scroller;
    const box = make('div', 'table-box');
    area.before(box);
    box.append(area);
    const rows = [...table.rows].map((row) => [...row.cells].map((cell) => cell.textContent || ''));
    const regular = plain(table);
    if (regular) {
      const kinds = columnKinds(rows);
      for (const row of table.rows) [...row.cells].forEach((cell, column) => cell.classList.add(`cell-${kinds[column]}`));
      table.querySelectorAll('thead th:not([scope])').forEach((cell) => cell.setAttribute('scope', 'col'));
    }
    const names = regular && (rows[0]?.length || 0) > 2 ? rowNames(rows.slice(1)) : 0, named = names > 0;
    if (names === 2) for (const row of table.rows) if (row.cells[1]) row.cells[0].dataset.also = row.cells[1].textContent!.trim();
    const heads = (rows[0] || []).map((head) => head.trim()).filter(Boolean);
    const title = `表格：${heads.slice(0, 4).join('、')}${heads.length > 4 ? '等' : ''}`;
    area.setAttribute('role', 'region');
    area.setAttribute('aria-label', title);
    const bar = make('div', 'table-bar');
    const hint = make('span', 'table-hint');
    hint.setAttribute('aria-hidden', 'true');
    const start = control('返回首列', 'code-tool', () => { area.scrollLeft = 0; announce('已回到首列'); });
    const side = regular && comparable(table);
    const enlarge = (choosing: boolean, from: HTMLElement) => {
      const copy = table.cloneNode(true) as HTMLTableElement;
      copy.querySelectorAll('[id]').forEach((node) => node.removeAttribute('id'));
      const frame = make('div', 'prose');
      const body = make('div', 'viewer-table');
      frame.append(body);
      body.tabIndex = 0;
      body.setAttribute('aria-label', title);
      body.append(copy);
      // The same column and the same row as on the page.
      const column = columnOf(area, table), edge = Math.max(0, stickyTop()) + 8, row = [...table.rows].findIndex((one) => one.getBoundingClientRect().bottom > edge);
      const back = control('返回首列', 'viewer-button', () => { body.scrollLeft = 0; });
      const more = make('span', 'table-hint', '右侧还有内容 →');
      more.setAttribute('aria-hidden', 'true');
      const tools: HTMLElement[] = [more, back];
      let begin = () => { /* Only where rows can be chosen. */ };
      if (side) {
        const rows = chooseRows(body, copy, title, () => pin(body, copy, named, edges(body).overflows)), open = control('选行对照', 'viewer-button', () => begin());
        begin = () => { open.classList.add('is-aside'); back.classList.add('is-aside'); rows.strip.hidden = false; rows.start(); };
        rows.strip.hidden = true;
        rows.whenDone(() => { open.classList.remove('is-aside'); back.classList.remove('is-aside'); rows.strip.hidden = true; open.focus({ preventScroll: true }); });
        tools.push(open, rows.strip);
      }
      openViewer({ kind: 'sheet', title, content: frame, tools }, from);
      // A public page narrows the column of names where the table does not fit; so does the window.
      let width = 0;
      const narrow = () => { if (body.clientWidth === width) return; width = body.clientWidth; body.classList.remove('pinned'); body.classList.toggle('pinned', body.scrollWidth > body.clientWidth + 1); };
      if (from.closest('.is-article') && (table.rows[0]?.cells.length || 0) > 2) { narrow(); new ResizeObserver(narrow).observe(body); }
      watchEdges(body, copy, (now) => { pin(body, copy, named, now.overflows); back.hidden = !now.before; more.hidden = !now.after || now.before; body.classList.toggle('more-left', now.before); body.classList.toggle('is-wide', now.overflows); });
      showColumn(body, copy, column);
      if (row > 1) body.scrollTop += copy.rows[row].getBoundingClientRect().top - body.getBoundingClientRect().top - copy.rows[0].getBoundingClientRect().height;
      keepColumn(body, copy, column);
      if (choosing) begin();
    };
    const view = control('查看全表', 'code-tool', () => enlarge(false, view)), pair = control('选行对照', 'code-tool', () => enlarge(true, pair));
    pair.hidden = !side;
    bar.append(hint, start, pair, view);
    bar.hidden = true;
    box.append(bar);
    watchEdges(area, table, (now) => {
      const long = table.offsetHeight > innerHeight * 0.9;
      const was = area.scrollLeft;
      pin(area, table, named, now.overflows);
      area.scrollLeft = was;
      area.classList.toggle('more-left', now.before); area.classList.toggle('is-wide', now.overflows);
      hint.textContent = now.after ? '右侧还有内容 →' : '';
      hide(start, !now.before, view);
      bar.hidden = !(now.overflows || long || side);
      hide(view, !(now.overflows || long), pair);
      if (now.overflows) area.tabIndex = 0; else area.removeAttribute('tabindex');
    });
    keepColumn(area, table);
  });
}
