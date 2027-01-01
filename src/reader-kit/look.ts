import { control, make } from './dom';
import { landed } from './spot';

/** Finding words in the article that is open: every place with its section and
 * the words around it, code by its line. Nothing of the text is changed; the
 * places are drawn over it, and what was asked is not kept anywhere. */
interface Unit { node: HTMLElement; section: string; kind: string; pieces: { node: Text; from: number }[]; raw: string; folded: string; map: number[]; code: boolean }
export interface Place { unit: Unit; from: number; to: number }
const MOST = 500, SHOWN = 200;

/** Case, width and runs of space make no difference; `map` leads back to the letter. */
export function foldText(raw: string): { folded: string; map: number[] } {
  let folded = '';
  const map: number[] = [];
  for (let at = 0; at < raw.length;) {
    const letter = String.fromCodePoint(raw.codePointAt(at)!);
    if (/\s/.test(letter)) { if (folded && !folded.endsWith(' ')) { folded += ' '; map.push(at); } }
    else for (const one of letter.normalize('NFKC').toLowerCase()) for (let part = 0; part < one.length; part++) { folded += one[part]; map.push(at); }
    at += letter.length;
  }
  map.push(raw.length);
  return { folded, map };
}
/** All places of the words in one text, as positions in the text as written. */
export function placesIn(raw: string, words: string): [number, number][] {
  const text = foldText(raw), asked = foldText(words).folded.trim(), out: [number, number][] = [];
  if (!asked) return out;
  for (let at = text.folded.indexOf(asked); at >= 0; at = text.folded.indexOf(asked, at + asked.length)) out.push([text.map[at], endOf(raw, text.map[at + asked.length - 1])]);
  return out;
}
const endOf = (raw: string, at: number) => at + String.fromCodePoint(raw.codePointAt(at)!).length;

const NOT = 'button, script, style, template, [data-reader-tools], [aria-hidden="true"], .image-row, .code-bar, .table-bar, .diagram-row, .diagram-note, .formula-row, .gate, .passage-anchor';
const BLOCK = 'h1, h2, h3, h4, h5, h6, p, li, pre, tr, figcaption, dt, dd, summary, blockquote';
function unitsOf(body: HTMLElement): Unit[] {
  const units: Unit[] = [], pres = [...body.querySelectorAll('.code-container > pre')];
  let section = '', last: Unit | undefined;
  const add = (node: HTMLElement, kind: string): Unit => { const unit: Unit = { node, section, kind, pieces: [], raw: '', folded: '', map: [], code: node.matches('pre') }; units.push(unit); return unit; };
  const alone = (node: HTMLElement, kind: string, words: string) => { if (words.trim()) add(node, kind).raw = words.trim(); last = undefined; };
  const walk = document.createTreeWalker(body, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, (node) => {
    if (node instanceof Text) return NodeFilter.FILTER_ACCEPT;
    const one = node as HTMLElement;
    if (one.matches(NOT)) return NodeFilter.FILTER_REJECT;
    if (one.matches('.math')) { alone(one, '公式', one.dataset.tex || one.querySelector('annotation')?.textContent || one.textContent || ''); return NodeFilter.FILTER_REJECT; }
    if (one.matches('.diagram-figure')) { alone(one, '图', one.querySelector('pre')?.textContent || ''); return NodeFilter.FILTER_REJECT; }
    if (one instanceof HTMLImageElement) { alone(one, '图', one.title || one.alt); return NodeFilter.FILTER_REJECT; }
    return one instanceof SVGElement ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_SKIP;
  });
  for (let node = walk.nextNode() as Text | null; node; node = walk.nextNode() as Text | null) {
    const block = node.parentElement!.closest<HTMLElement>(BLOCK) || body;
    if (last?.node !== block) {
      if (block.matches('h2, h3')) section = block.textContent!.trim();
      if (!node.data.trim()) continue;
      const at = pres.indexOf(block);
      last = add(block, block.matches('pre') ? `代码 ${at + 1}` : block.matches('tr') ? '表格' : /^H\d$/.test(block.tagName) ? '标题' : '');
    }
    // The cells of a row are words of their own.
    if (last.raw && last.kind === '表格' && last.pieces.at(-1)?.node.parentElement?.closest('td, th') !== node.parentElement!.closest('td, th')) last.raw += '\u0000';
    last.pieces.push({ node, from: last.raw.length }); last.raw += node.data;
  }
  for (const unit of units) Object.assign(unit, foldText(unit.raw));
  return units;
}

const rangeOf = ({ unit, from, to }: Place): Range | undefined => {
  const first = unit.pieces.findLast((piece) => piece.from <= from), end = unit.pieces.findLast((piece) => piece.from < to);
  if (!first || !end || !first.node.isConnected) return undefined;
  const range = document.createRange();
  range.setStart(first.node, Math.min(from - first.from, first.node.length)); range.setEnd(end.node, Math.min(to - end.from, end.node.length));
  return range;
};
/** Moves what scrolls inside the text, then the text itself, until the place is seen. */
export function bring(target: Range | HTMLElement, room = { top: 100, bottom: 0 }) {
  const box = () => (target instanceof Range ? target.getClientRects()[0] : undefined) || target.getBoundingClientRect();
  const start = target instanceof Range ? target.startContainer.parentElement! : target.parentElement!;
  start.closest('.is-long:not(.is-whole)')?.querySelector<HTMLButtonElement>(':scope > .code-more')?.click();
  for (let one: HTMLElement | null = start; one && !one.matches('.prose'); one = one.parentElement) {
    if (one instanceof HTMLDetailsElement) one.open = true;
    if (one.scrollWidth <= one.clientWidth + 1 || !/auto|scroll/.test(getComputedStyle(one).overflowX)) continue;
    const at = box(), area = one.getBoundingClientRect(), pinned = one.querySelector('tr')?.firstElementChild, left = area.left + (pinned && getComputedStyle(pinned).position === 'sticky' ? pinned.getBoundingClientRect().width : 0) + 16;
    if (at.left < left) one.scrollLeft -= left - at.left; else if (at.right > area.right - 28) one.scrollLeft += Math.min(at.right - area.right + 60, at.left - left);
  }
  const at = box(), low = innerHeight - room.bottom;
  if (at.top > room.top && at.bottom < low - 24) return;
  landed();
  scrollBy({ top: at.top - room.top - (low - room.top) * 0.28, behavior: 'instant' });
}

const paints = typeof CSS !== 'undefined' && 'highlights' in CSS && typeof Highlight === 'function';
const wipe = () => { if (paints) { CSS.highlights.delete('found'); CSS.highlights.delete('found-now'); } };

export function initLook(body: HTMLElement, openers: HTMLElement[]) {
  // A visitor looks through what is shown, which may be the beginning only.
  const part = Boolean(body.querySelector(':scope > .gate')), none = part ? '试读部分没有' : '没有', hint = part ? '在试读部分里查找' : '在本文里查找';
  let box: HTMLElement | undefined, back: { top: number; from?: HTMLElement } | undefined, asked = '', way: HTMLElement | undefined, wayTime = 0;
  const open = (from?: HTMLElement) => {
    way?.remove();
    if (box) { const field = box.querySelector('input')!; field.focus(); field.select(); return; }
    const start = { top: scrollY, from };
    back = start;
    let units: Unit[] | undefined, places: Place[] = [], ranges: (Range | undefined)[] = [], now = -1, moved = false;
    const field = make('input'), say = make('span', 'look-count'), list = make('div', 'look-list'), row = make('div', 'look-row');
    const one = box = make('div', 'look-box');
    one.setAttribute('role', 'search'); one.setAttribute('aria-label', '本文查找'); one.dataset.readerTools = '';
    field.type = 'search'; field.placeholder = hint; field.setAttribute('aria-label', hint); field.autocomplete = 'off'; field.spellcheck = false; field.maxLength = 100; field.enterKeyHint = 'search';
    say.setAttribute('role', 'status');
    const room = () => { const at = one.getBoundingClientRect(), low = at.top > innerHeight / 2 || at.bottom > innerHeight - 30; return { top: low ? 80 : Math.max(100, list.hidden || at.width < innerWidth * 0.6 ? 100 : at.bottom + 12), bottom: low ? innerHeight - at.top : 0 }; };
    const count = () => { say.textContent = !asked ? '' : !places.length ? none : `${now + 1} / ${places.length}${places.length === MOST ? '＋' : ''}`; previous.disabled = next.disabled = places.length < 2; which.hidden = !places.length; };
    const go = (to: number, look = true) => {
      if (!places.length) return;
      now = (to + places.length) % places.length;
      const range = ranges[now];
      if (paints) { const light = new Highlight(...(range ? [range] : [])); light.priority = 2; CSS.highlights.set('found-now', light); }
      body.querySelector('.found-now')?.classList.remove('found-now');
      if (!range) places[now].unit.node.classList.add('found-now');
      list.querySelector('[aria-current]')?.removeAttribute('aria-current');
      const line = list.querySelector<HTMLElement>(`[data-at="${now}"]`);
      line?.setAttribute('aria-current', 'true');
      if (line && !list.hidden) { const at = line.getBoundingClientRect(), area = list.getBoundingClientRect(); if (at.top < area.top + 30 || at.bottom > area.bottom) list.scrollTop += at.top - area.top - area.height / 3; }
      count();
      if (look) { const was = scrollY; bring(range || places[now].unit.node, room()); moved ||= Math.abs(scrollY - was) > 4; }
    };
    const draw = () => {
      const parts: HTMLElement[] = [];
      let head = '\n', group: HTMLElement | undefined;
      places.slice(0, SHOWN).forEach(({ unit, from, to }, index) => {
        if (unit.section !== head) { head = unit.section; if (head) parts.push(make('p', 'look-head', head)); group = make('ul'); parts.push(group); }
        const li = make('li'), line = control('', '', () => { go(index); if (innerWidth < 700) show(false); }), before = unit.raw.slice(Math.max(0, from - 22), from).replace(/\s+|\u0000/g, ' '), after = unit.raw.slice(to, to + 46).replace(/\s+|\u0000/g, ' ');
        line.dataset.at = String(index);
        const at = unit.code ? `${unit.kind} · 第 ${unit.raw.slice(0, from).split('\n').length} 行` : unit.kind;
        if (at) line.append(make('small', '', at));
        const words = make('span'); words.append(from > 22 ? '…' : '', before, make('mark', '', unit.raw.slice(from, to).replace(/\s+/g, ' ')), after);
        line.append(words); li.append(line); group!.append(li);
      });
      if (places.length > SHOWN) parts.push(make('p', 'look-more', `还有 ${places.length - SHOWN}${places.length === MOST ? ' 处以上' : ' 处'}，用上一个、下一个继续看`));
      list.replaceChildren(...parts);
    };
    const find = () => {
      asked = field.value.trim();
      const words = foldText(asked).folded.trim();
      units ||= unitsOf(body);
      places = [];
      if (words) for (const unit of units) for (let at = unit.folded.indexOf(words); at >= 0 && places.length < MOST; at = unit.folded.indexOf(words, at + words.length)) places.push({ unit, from: unit.map[at], to: endOf(unit.raw, unit.map[at + words.length - 1]) });
      ranges = places.map((place) => (place.unit.pieces.length ? rangeOf(place) : undefined));
      wipe(); body.querySelector('.found-now')?.classList.remove('found-now');
      if (paints) CSS.highlights.set('found', new Highlight(...ranges.filter((range) => range !== undefined)));
      now = -1; draw();
      // The first one from where somebody reads, not from the top of the text.
      const first = places.findIndex((place, index) => (ranges[index] || place.unit.node).getBoundingClientRect().bottom > 90);
      if (places.length) go(Math.max(0, first)); else count();
      one.classList.toggle('is-empty', !places.length);
    };
    const show = (wanted: boolean) => { list.hidden = !wanted; which.setAttribute('aria-expanded', String(wanted)); };
    const shut = () => {
      wipe(); body.querySelector('.found-now')?.classList.remove('found-now'); removeEventListener('keydown', keys, true); window.visualViewport?.removeEventListener('resize', above);
      one.remove(); box = undefined; clearTimeout(timer);
      (start.from?.offsetParent ? start.from : undefined)?.focus({ preventScroll: true });
      if (!moved || Math.abs(scrollY - start.top) < innerHeight * 0.6) return;
      const button = way = control('回到查找前的位置', 'look-back', () => { landed(); scrollTo({ top: start.top, behavior: 'instant' }); button.remove(); });
      button.dataset.readerTools = ''; document.body.append(button);
      clearTimeout(wayTime); wayTime = window.setTimeout(() => button.remove(), 12000);
    };
    const previous = control('', 'look-step', () => go(now - 1), '上一处'), next = control('', 'look-step', () => go(now + 1), '下一处'), which = control('列表', 'look-which', () => show(Boolean(list.hidden))), close = control('完成', 'look-close', shut);
    previous.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 14.5 12 8.5l6 6"/></svg>'; next.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 9.5l6 6 6-6"/></svg>';
    let timer = 0;
    field.addEventListener('input', (event) => { clearTimeout(timer); if (!(event as InputEvent).isComposing) timer = window.setTimeout(find, 140); });
    field.addEventListener('compositionend', () => { clearTimeout(timer); timer = window.setTimeout(find, 60); });
    field.addEventListener('keydown', (event) => { if (event.key !== 'Enter' || event.isComposing) return; event.preventDefault(); clearTimeout(timer); if (field.value.trim() !== asked) find(); else go(now + (event.shiftKey ? -1 : 1)); });
    const keys = (event: KeyboardEvent) => { if (event.key !== 'Escape' || event.isComposing || document.querySelector('dialog[open]')) return; event.preventDefault(); event.stopPropagation(); shut(); };
    addEventListener('keydown', keys, true);
    // On a phone it stands right above the keyboard.
    const above = () => { const view = window.visualViewport; if (view) one.style.setProperty('--keyboard', `${Math.max(0, innerHeight - view.height - view.offsetTop)}px`); };
    window.visualViewport?.addEventListener('resize', above); above();
    row.append(field, say, previous, next, which, close);
    one.append(row, list); document.body.append(one);
    show(innerWidth >= 900); count();
    field.value = asked; field.focus({ preventScroll: true }); field.select();
    if (asked) find();
  };
  for (const opener of openers) opener.addEventListener('click', () => open(opener));
  addEventListener('beforeprint', wipe);
  return open;
}
