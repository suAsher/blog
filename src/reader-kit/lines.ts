import { announce, control, copyExact, make, takes } from './dom';

/** Written lines of a block, by number: chosen, copied, and named in a link.
 * A line keeps its number however it is folded on screen. */
export interface Lines { from: number; to: number }
export interface CodeLink extends Lines { block: number; mark: string }

/** Tells one block from another, and whether it was changed since a link was made. */
export function markOf(source: string): string {
  let hash = 0x811c9dc5;
  for (const letter of new TextEncoder().encode(source.replace(/\r\n/g, '\n').replace(/\n$/, ''))) hash = Math.imul(hash ^ letter, 0x01000193) >>> 0;
  return hash.toString(36).padStart(7, '0');
}
export const linkOf = ({ block, from, to, mark }: CodeLink) => `#code-${block}.L${from}${to > from ? `-${to}` : ''}.${mark}`;
export function readLink(hash: string): CodeLink | undefined {
  const found = /^#code-(\d{1,4})\.L(\d{1,6})(?:-(\d{1,6}))?\.([0-9a-z]{7})$/.exec(hash);
  if (!found) return undefined;
  const from = Number(found[2]), to = Number(found[3] || from);
  return Number(found[1]) > 0 && from > 0 && to >= from ? { block: Number(found[1]), from, to, mark: found[4] } : undefined;
}
/** Exactly these lines, without the last line's own end. */
export const textOf = (source: string, { from, to }: Lines) => source.split('\n').slice(from - 1, to).join('\n');
export const nameOf = ({ from, to }: Lines) => (to > from ? `第 ${from}–${to} 行` : `第 ${from} 行`);
const total = (source: string) => source.replace(/\n$/, '').split('\n').length;

/** What a block, on the page or enlarged, lends to the choosing. */
interface Block {
  pre: HTMLElement; code: Element; source: string; number: number;
  /** Its tools; they make room for those of the chosen lines. */
  bar: HTMLElement; tools: () => HTMLElement[]; tool: string;
  larger?: () => void;
  tops: () => DOMRect[]; numbers: (on: boolean) => void; address: () => string;
}
export interface Picker { on: () => boolean; start: (lines?: Lines) => void; stop: () => void; redraw: () => void; lines: () => Lines | undefined }

export function pickLines(block: Block): Picker {
  const { pre, code, source } = block, count = total(source);
  let on = false, now: Lines | undefined, anchor = 1, holding = false, layer: HTMLElement | undefined;
  const strip = make('div', 'line-strip'), say = make('b'), rail = make('span', 'line-rail');
  strip.setAttribute('role', 'group'); strip.setAttribute('aria-label', '选中的行'); strip.dataset.readerTools = ''; strip.hidden = true;
  say.setAttribute('role', 'status');
  const range = () => { const out = document.createRange(), text = [...nodes()]; let left = now ? offsets(now) : [0, 0]; for (const [at, end] of [[left[0], false], [left[1], true]] as const) { let sum = 0; for (const node of text) { if (at <= sum + node.length) { if (end) out.setEnd(node, at - sum); else out.setStart(node, at - sum); break; } sum += node.length; } } return out; };
  const nodes = () => { const walk = document.createTreeWalker(code, NodeFilter.SHOW_TEXT), all: Text[] = []; while (walk.nextNode()) all.push(walk.currentNode as Text); return all; };
  const offsets = ({ from, to }: Lines): [number, number] => { const lines = source.split('\n'), start = lines.slice(0, from - 1).reduce((sum, line) => sum + line.length + 1, 0); return [start, start + textOf(source, { from, to }).length]; };
  const link = () => block.address() + linkOf({ block: block.number, mark: markOf(source), ...now! });
  const copy: HTMLButtonElement = takes(control('复制这几行', block.tool, () => { if (now) void copyExact(textOf(source, now), copy, range()); })), share: HTMLButtonElement = control('复制链接', block.tool, () => {
    if (!now) return;
    address.textContent = link(); address.hidden = false;
    void copyExact(link(), share, address).then(() => { if (share.textContent !== '请手动复制') address.hidden = true; });
  }), done = control('完成', block.tool, () => stop()), address = make('code', 'line-address');
  address.hidden = true;
  rail.tabIndex = 0; rail.setAttribute('role', 'slider'); rail.setAttribute('aria-label', '选行：上下键移动，按住 Shift 选多行'); rail.setAttribute('aria-valuemin', '1'); rail.setAttribute('aria-valuemax', String(count));
  strip.append(say, copy, share, ...(block.larger ? [control('放大', `${block.tool} line-larger`, block.larger, '放大查看选中的行')] : []), done, address);

  const draw = () => {
    layer?.remove(); layer = undefined;
    say.replaceChildren(now ? nameOf(now) : '点行号选一行', make('span', '', now ? (now.to > now.from ? `，共 ${now.to - now.from + 1} 行` : '') : '，按住拖动选多行'));
    copy.hidden = share.hidden = !now; address.hidden = true;
    rail.setAttribute('aria-valuenow', String(now?.to || anchor)); rail.setAttribute('aria-valuetext', now ? nameOf(now) : '还没选');
    if (!on) return;
    const tops = block.tops(), origin = pre.getBoundingClientRect().top - pre.scrollTop + pre.clientTop, end = code.getBoundingClientRect().bottom;
    if (now) {
      layer = make('span', 'code-picked'); layer.setAttribute('aria-hidden', 'true');
      const half = tops.length > 1 ? Math.max(0, ((parseFloat(getComputedStyle(code).lineHeight) || 24) - tops[0].height) / 2) : 0, first = tops[now.from - 1]?.top ?? 0, last = tops[now.to]?.top ?? end;
      layer.style.top = `${first - half - origin}px`; layer.style.height = `${last - first}px`; layer.style.width = `${pre.scrollWidth}px`;
      pre.append(layer);
    }
    if (rail.parentElement !== pre) pre.append(rail); // moved while it is held, it would lose the pointer
    rail.style.height = `${code.getBoundingClientRect().height}px`; rail.style.top = `${code.getBoundingClientRect().top - origin}px`;
    pre.querySelectorAll('.code-numbers > i').forEach((mark, index) => mark.classList.toggle('is-on', Boolean(now && index >= now.from - 1 && index < now.to)));
    aside();
  };
  // The numbers stay at the edge while the code moves sideways under them.
  const aside = () => { const by = `translateX(${pre.scrollLeft}px)`; rail.style.transform = by; const numbers = pre.querySelector<HTMLElement>('.code-numbers'); if (numbers) numbers.style.transform = by; };
  const choose = (from: number, to: number) => { const next = { from: Math.max(1, Math.min(from, to)), to: Math.min(count, Math.max(from, to)) }; if (now?.from === next.from && now.to === next.to) return; now = next; draw(); };
  const lineAt = (y: number) => { const tops = block.tops(), index = tops.findLastIndex((box) => box.top - 4 <= y); return Math.max(1, index + 1); };
  rail.addEventListener('pointerdown', (event) => {
    if (event.pointerType === 'mouse' && event.button) return;
    event.preventDefault(); rail.focus({ preventScroll: true });
    const line = lineAt(event.clientY);
    // A second touch ends the range that the first began; with a mouse Shift does.
    if (event.shiftKey || event.pointerType !== 'mouse' && now && now.from === now.to && line !== now.from) { choose(anchor, line); } else { anchor = line; now = undefined; choose(line, line); }
    holding = true; rail.setPointerCapture(event.pointerId);
  });
  rail.addEventListener('mousedown', (event) => event.preventDefault()); // no words are selected on the way
  rail.addEventListener('pointermove', (event) => { if (!holding) return; choose(anchor, lineAt(event.clientY)); });
  for (const kind of ['pointerup', 'pointercancel'] as const) rail.addEventListener(kind, () => { holding = false; });
  rail.addEventListener('keydown', (event) => {
    const step = { ArrowDown: 1, ArrowUp: -1, PageDown: 10, PageUp: -10 }[event.key];
    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); stop(); return; }
    if (!step) return;
    event.preventDefault(); event.stopPropagation();
    const moving = !now ? 1 : now.from === anchor ? now.to : now.from, next = !now ? 1 : Math.max(1, Math.min(count, moving + step));
    if (!event.shiftKey || !now) anchor = next;
    choose(anchor, next); const top = block.tops()[next - 1]; if (top && (top.top < 110 || top.bottom > innerHeight - 60)) scrollBy({ top: top.top - innerHeight / 2, behavior: 'instant' });
  });
  pre.addEventListener('scroll', () => { if (on) aside(); }, { passive: true });
  let hidden: HTMLElement[] = [];
  const start = (lines?: Lines) => {
    if (!on) { on = true; hidden = block.tools().filter((one) => !one.hidden); hidden.forEach((one) => one.classList.add('is-aside')); strip.hidden = false; if (!strip.isConnected) block.bar.append(strip); pre.classList.add('is-picking'); block.numbers(true); }
    now = lines && { from: Math.min(lines.from, count), to: Math.min(lines.to, count) }; anchor = now?.from || 1; draw();
    if (!lines) { rail.focus({ preventScroll: true }); announce('点行号选一行，按住拖动选多行'); }
  };
  const stop = () => {
    if (!on) return;
    on = false; now = undefined; strip.hidden = true; pre.classList.remove('is-picking'); rail.remove(); draw(); hidden.forEach((one) => one.classList.remove('is-aside'));
    block.numbers(false); block.tools().find((one) => one.matches('[data-lines]'))?.focus({ preventScroll: true });
  };
  return { on: () => on, start, stop, redraw: () => { if (on) { block.numbers(true); draw(); } }, lines: () => now };
}

/** The blocks of the page, for a link that names lines in one of them. */
const known: { block: number; mark: string; count: number; pre: HTMLElement; picker: Picker; tops: () => DOMRect[] }[] = [];
export const remember = (block: number, source: string, pre: HTMLElement, picker: Picker, tops: () => DOMRect[]) => { known.push({ block, mark: markOf(source), count: total(source), pre, picker, tops }); };
/** Goes to the lines a link names. Text that was changed since is said to be. */
export function openLines(): boolean {
  const link = readLink(location.hash);
  if (!link) return false;
  const same = known.filter((one) => one.mark === link.mark).sort((a, b) => Math.abs(a.block - link.block) - Math.abs(b.block - link.block))[0], one = same || known.find((other) => other.block === link.block);
  const tell = (text: string) => { document.querySelector('.line-say')?.remove(); const say = make('div', 'line-say'); say.setAttribute('role', 'status'); say.dataset.readerTools = ''; say.append(make('p', '', text), control('知道了', '', () => say.remove())); document.body.append(say); };
  const gate = document.getElementById('more');
  if (!one || !same && link.from > one.count) {
    if (!one && gate) { gate.scrollIntoView({ behavior: 'instant' }); tell('链接指向的代码在后面的部分，登录后能看到。'); } else { one?.pre.scrollIntoView({ block: 'center', behavior: 'instant' }); tell(one ? `这段代码分享之后改过，现在只有 ${one.count} 行，没有${nameOf(link)}了。` : '链接指向的代码已经不在这篇文章里了。'); }
    return true;
  }
  for (const other of known) if (other !== one) other.picker.stop();
  one.pre.closest('.is-long:not(.is-whole)')?.querySelector<HTMLButtonElement>(':scope > .code-more')?.click();
  one.picker.start(link);
  const go = () => { const top = one.tops()[link.from - 1]?.top; if (top === undefined) return; if (top < 110 || top > innerHeight * 0.7) scrollBy({ top: top - innerHeight * 0.3, behavior: 'instant' }); };
  dispatchEvent(new CustomEvent('asher:landed')); go();
  let over = false;
  for (const kind of ['wheel', 'touchstart', 'keydown', 'pointerdown']) addEventListener(kind, () => { over = true; }, { once: true, passive: true });
  for (const wait of [250, 800, 1500]) setTimeout(() => { if (!over) { one.picker.redraw(); go(); } }, wait);
  if (!same) tell(`这段代码分享之后改过。先停在第 ${link.block} 段的${nameOf(link)}，请核对内容。`);
  return true;
}
