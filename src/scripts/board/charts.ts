/** Small drawings for the board. Each mark can be pointed at or reached with the
 * keyboard, and says its own value; the numbers also stand in a table. */
type Attributes = Record<string, string | number>;
export function svg<K extends keyof SVGElementTagNameMap>(tag: K, attributes: Attributes = {}, ...children: (SVGElement | string)[]) {
  const node = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [name, value] of Object.entries(attributes)) node.setAttribute(name, String(value));
  node.append(...children);
  return node;
}

let tip: HTMLElement | undefined;
export function describe(mark: Element, text: string) {
  const show = (x: number, y: number) => {
    tip ||= document.getElementById('board-tip')!;
    // The full screen shows only the board, which holds the tip as well.
    tip.textContent = text; tip.hidden = false;
    tip.style.left = `${Math.max(8, Math.min(x + 14, innerWidth - tip.offsetWidth - 8))}px`;
    tip.style.top = `${Math.max(8, y - tip.offsetHeight - 12)}px`;
  };
  mark.addEventListener('pointermove', (event) => show((event as PointerEvent).clientX, (event as PointerEvent).clientY));
  mark.addEventListener('pointerleave', () => { if (tip) tip.hidden = true; });
}

/** Clean steps for an axis that starts at zero and counts whole things. */
export function ticks(most: number): number[] {
  if (most <= 1) return [0, 1];
  const rough = most / 3, power = 10 ** Math.floor(Math.log10(rough));
  const step = Math.max(1, [1, 2, 5, 10].map((part) => part * power).find((part) => part >= rough)!);
  return Array.from({ length: Math.ceil(most / step) + 1 }, (_, index) => index * step);
}
export const count = (value: number) => value.toLocaleString('zh-CN');

interface Columns {
  values: number[]; label: (index: number) => string; name: string; unit: string;
  /** Marks under the axis: position and word. */
  marks: [number, string][]; height: number; bad?: number[]; from?: number;
}
export function columns(host: HTMLElement, { values, label, name, unit, marks, height, bad, from = 0 }: Columns) {
  const wide = Math.max(240, host.clientWidth), left = 34, foot = 20, head = 8, room = height - foot - head;
  const axis = ticks(Math.max(0, ...values)), most = axis.at(-1)!, slot = (wide - left) / values.length, bar = Math.min(24, Math.max(2, slot - 2));
  const y = (value: number) => head + room - value / most * room;
  const total = values.reduce((sum, value) => sum + value, 0), peak = Math.max(...values);
  const picture = svg('svg', { viewBox: `0 0 ${wide} ${height}`, width: wide, height, role: 'img', 'aria-label': `${name}，合计 ${count(total)} ${unit}，最多 ${count(peak)} ${unit}` });
  for (const at of axis) picture.append(svg('line', { x1: left, x2: wide, y1: y(at), y2: y(at), class: at ? 'grid' : 'base' }), svg('text', { x: left - 8, y: y(at) + 4, 'text-anchor': 'end', class: 'axis' }, count(at)));
  values.forEach((value, index) => {
    const x = left + index * slot + (slot - bar) / 2, high = value / most * room, round = Math.min(4, bar / 2, high);
    const hit = svg('g', { class: index < from ? 'mark is-before' : 'mark' }, svg('rect', { x: left + index * slot, y: head, width: slot, height: room, class: 'hit' }));
    if (value) hit.append(svg('path', { d: `M${x} ${y(0)}V${y(value) + round}q0 ${-round} ${round} ${-round}h${bar - 2 * round}q${round} 0 ${round} ${round}V${y(0)}z`, class: bad?.[index] ? 'fill is-bad' : 'fill' }));
    describe(hit, index < from ? `${label(index)}　还没有开始记录` : `${label(index)}　${count(value)} ${unit}${bad?.[index] ? `，其中 ${bad[index]} 个出错` : ''}`);
    picture.append(hit);
  });
  if (from > 0) picture.append(svg('rect', { x: left, y: head, width: from * slot, height: room, class: 'before' }), ...(from * slot > 150 ? [svg('text', { x: left + from * slot / 2, y: head + room / 2 + 4, 'text-anchor': 'middle', class: 'axis' }, '这之前没有记录')] : []));
  for (const [at, word] of marks) picture.append(svg('text', { x: left + (at + 0.5) * slot, y: height - 4, 'text-anchor': at < 2 ? 'start' : at > values.length - 3 ? 'end' : 'middle', class: 'axis' }, word));
  host.replaceChildren(picture);
}

interface Line { points: { label: string; value: number }[]; name: string; unit: string; height: number; marks: [number, string][] }
/** A growing total: a line over a light wash, with its last value written out. */
export function line(host: HTMLElement, { points, name, unit, height, marks }: Line) {
  const wide = Math.max(240, host.clientWidth), left = 42, right = 12, foot = 20, head = 22, room = height - foot - head;
  const axis = ticks(Math.max(...points.map((point) => point.value))), most = axis.at(-1)!;
  const x = (index: number) => left + index / Math.max(1, points.length - 1) * (wide - left - right), y = (value: number) => head + room - value / most * room;
  const last = points.at(-1)!, path = points.map((point, index) => `${index ? 'L' : 'M'}${x(index).toFixed(1)} ${y(point.value).toFixed(1)}`).join('');
  const picture = svg('svg', { viewBox: `0 0 ${wide} ${height}`, width: wide, height, role: 'img', 'aria-label': `${name}，从 ${points[0].label} 的 ${count(points[0].value)} ${unit}到 ${last.label} 的 ${count(last.value)} ${unit}` });
  for (const at of axis) picture.append(svg('line', { x1: left, x2: wide - right, y1: y(at), y2: y(at), class: at ? 'grid' : 'base' }), svg('text', { x: left - 8, y: y(at) + 4, 'text-anchor': 'end', class: 'axis' }, count(at)));
  const cross = svg('line', { y1: head, y2: head + room, class: 'cross', visibility: 'hidden' }), dot = svg('circle', { r: 4.5, class: 'dot', cx: x(points.length - 1), cy: y(last.value) });
  picture.append(svg('path', { d: `${path}V${y(0)}H${left}z`, class: 'wash' }), svg('path', { d: path, class: 'stroke' }), cross, dot,
    svg('text', { x: wide - right, y: Math.max(14, y(last.value) - 11), 'text-anchor': 'end', class: 'value' }, `${count(last.value)} ${unit}`));
  for (const [at, word] of marks) picture.append(svg('text', { x: x(at), y: height - 4, 'text-anchor': at === 0 ? 'start' : at >= points.length - 1 ? 'end' : 'middle', class: 'axis' }, word));
  const hit = svg('rect', { x: left, y: 0, width: wide - left - right, height: height - foot, class: 'hit' });
  picture.append(hit);
  tip ||= document.getElementById('board-tip')!;
  hit.addEventListener('pointermove', (event) => {
    const box = picture.getBoundingClientRect(), at = Math.max(0, Math.min(points.length - 1, Math.round((event.clientX - box.left - left) / (wide - left - right) * (points.length - 1)))), point = points[at];
    cross.setAttribute('x1', String(x(at))); cross.setAttribute('x2', String(x(at))); cross.setAttribute('visibility', 'visible');
    dot.setAttribute('cx', String(x(at))); dot.setAttribute('cy', String(y(point.value)));
    tip!.textContent = `${point.label}　${count(point.value)} ${unit}`; tip!.hidden = false;
    tip!.style.left = `${Math.max(8, Math.min(event.clientX + 14, innerWidth - tip!.offsetWidth - 8))}px`; tip!.style.top = `${Math.max(8, event.clientY - tip!.offsetHeight - 12)}px`;
  });
  hit.addEventListener('pointerleave', () => { cross.setAttribute('visibility', 'hidden'); dot.setAttribute('cx', String(x(points.length - 1))); dot.setAttribute('cy', String(y(last.value))); tip!.hidden = true; });
  host.replaceChildren(picture);
}

interface Cells { rows: (number | undefined)[][]; name: string; label: (row: number, column: number, value: number) => string; side: string[]; top: [number, string][]; side_width: number; tall?: number }
/** Five steps of one colour; a cell without a day in it is left out. */
export function cells(host: HTMLElement, { rows, name, label, side, top, side_width: left, tall }: Cells) {
  const wide = Math.max(240, host.clientWidth), across = rows[0].length, step = (wide - left) / across, high = tall ?? step, head = 18, most = Math.max(1, ...rows.flat().map((value) => value || 0));
  const height = head + rows.length * high;
  const picture = svg('svg', { viewBox: `0 0 ${wide} ${height}`, width: wide, height, role: 'img', 'aria-label': name });
  for (const [at, word] of top) picture.append(svg('text', { x: left + at * step, y: 11, class: 'axis' }, word));
  rows.forEach((row, index) => {
    if (side[index]) picture.append(svg('text', { x: 0, y: head + (index + 0.5) * high + 4, class: 'axis' }, side[index]));
    row.forEach((value, column) => {
      if (value === undefined) return;
      const mark = svg('rect', { x: left + column * step + 1, y: head + index * high + 1, width: Math.max(1, step - 2), height: Math.max(1, high - 2), rx: 2.5, class: `cell is-${value ? Math.max(1, Math.ceil(value / most * 4)) : 0}` });
      describe(mark, label(index, column, value));
      picture.append(mark);
    });
  });
  host.replaceChildren(picture);
}
