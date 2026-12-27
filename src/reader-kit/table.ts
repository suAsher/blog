import { announce, control, hide, make, watchEdges } from './dom';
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
    const named = regular && (rows[0]?.length || 0) > 2 && namesRows(rows.slice(1).map((row) => row[0] || ''));
    const heads = (rows[0] || []).map((head) => head.trim()).filter(Boolean);
    const title = `表格：${heads.slice(0, 4).join('、')}${heads.length > 4 ? '等' : ''}`;
    area.setAttribute('role', 'region');
    area.setAttribute('aria-label', title);
    const bar = make('div', 'table-bar');
    const hint = make('span', 'table-hint');
    hint.setAttribute('aria-hidden', 'true');
    const start = control('返回首列', 'code-tool', () => { area.scrollLeft = 0; announce('已回到首列'); });
    const view = control('查看全表', 'code-tool', () => {
      const copy = table.cloneNode(true) as HTMLTableElement;
      copy.querySelectorAll('[id]').forEach((node) => node.removeAttribute('id'));
      const frame = make('div', 'prose');
      const body = make('div', 'viewer-table');
      frame.append(body);
      body.tabIndex = 0;
      body.setAttribute('aria-label', title);
      body.append(copy);
      const back = control('返回首列', 'viewer-button', () => { body.scrollLeft = 0; });
      openViewer({ kind: 'sheet', title, content: frame, tools: [back] }, view);
      watchEdges(body, copy, (now) => { pin(body, copy, named, now.overflows); back.hidden = !now.before; });
    });
    bar.append(hint, start, view);
    bar.hidden = true;
    box.append(bar);
    watchEdges(area, table, (now) => {
      const long = table.offsetHeight > innerHeight * 0.9;
      const was = area.scrollLeft;
      pin(area, table, named, now.overflows);
      area.scrollLeft = was;
      hint.textContent = now.after ? '右侧还有内容 →' : '';
      hide(start, !now.before, view);
      bar.hidden = !(now.overflows || long);
      if (now.overflows) area.tabIndex = 0; else area.removeAttribute('tabindex');
    });
  });
}
