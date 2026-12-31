/** Where somebody reads in a text, and whether it is they who move it. The same
 * rules hold on the public pages and at the desk, so a place kept on one is
 * found again on the other. */
export interface Spot { block?: number; mark?: string; into?: number; share?: number; slug?: string; part?: string }

const underBar = () => { const bar = document.querySelector('.site-header'); return bar && /sticky|fixed/.test(getComputedStyle(bar).position) ? Math.max(0, bar.getBoundingClientRect().bottom) : 0; };
/** The line where the eyes are: a little under the bar. */
const line = () => { const top = underBar(); return top + (innerHeight - top) * 0.25; };
const blocks = (body: HTMLElement) => ([...body.children] as HTMLElement[]).filter((one) => one.offsetHeight > 0 && !one.matches('button, .passage-anchor, [data-reader-tools]'));
/** How a paragraph begins. The tools beside code and tables are not its words. */
const words = (block: HTMLElement) => ((block.matches('pre, table') ? block : block.querySelector<HTMLElement>('pre, table')) || block).textContent!.replace(/\s+/g, '').slice(0, 40);
const headOf = (body: HTMLElement, at: number) => [...body.querySelectorAll<HTMLElement>('h2[id], h3[id]')].findLast((head) => head.getBoundingClientRect().top < at);

/** How far the text has passed, from 0 to 100. Taking up the same place again
 * gives the same number. */
export function progressOf(body: HTMLElement): number {
  const box = body.getBoundingClientRect(), way = Math.max(1, box.height - innerHeight + 100);
  return Math.min(100, Math.max(0, ((100 - box.top) / way) * 100));
}
export function spotOf(body: HTMLElement): Spot {
  const at = line(), all = blocks(body), index = Math.max(0, all.findIndex((one) => one.getBoundingClientRect().bottom > at)), block = all[index], head = headOf(body, innerHeight * 0.45);
  if (!block) return { share: progressOf(body) / 100 };
  const box = block.getBoundingClientRect();
  return { block: index, mark: words(block), into: Math.round(Math.min(1, Math.max(-1, (at - box.top) / box.height)) * 1000) / 1000, // below nought between two paragraphs
    share: Math.round(progressOf(body) * 10) / 1000, slug: head?.id, part: head?.textContent?.trim().slice(0, 60) };
}
/** Whether a record says more than that the article was opened. */
export const isSpot = (spot: Spot | undefined): spot is Spot => Boolean(spot && (spot.mark || spot.slug || spot.share));

export function topOf(body: HTMLElement, spot: Spot): number {
  const all = blocks(body);
  if (spot.mark) {
    // The paragraph itself; where the same words stand twice, the nearer one.
    const same = all.map((one, index) => ({ one, index })).filter(({ one }) => words(one) === spot.mark).sort((a, b) => Math.abs(a.index - (spot.block || 0)) - Math.abs(b.index - (spot.block || 0)))[0];
    if (same) { const box = same.one.getBoundingClientRect(); return scrollY + box.top + box.height * (spot.into || 0) - line(); }
  }
  // The text was changed there: its heading, or else the same share of the whole.
  const head = spot.slug ? document.getElementById(spot.slug) : null;
  if (head && body.contains(head)) return scrollY + head.getBoundingClientRect().top - underBar() - 24;
  const box = body.getBoundingClientRect();
  return scrollY + box.top - 100 + Math.max(1, box.height - innerHeight + 100) * (spot.share || 0);
}
/** Goes to a place and stays with it while pictures and formulas above it still
 * find their height, unless the reader takes over. */
export function goTo(find: () => number | undefined) {
  let over = false;
  const stop = () => { over = true; };
  for (const kind of ['wheel', 'touchstart', 'keydown', 'pointerdown']) addEventListener(kind, stop, { once: true, passive: true });
  const go = () => { const top = find(); if (!over && top !== undefined && Math.abs(top - scrollY) > 1) scrollTo({ top, behavior: 'instant' }); };
  go();
  if (document.readyState !== 'complete') addEventListener('load', () => requestAnimationFrame(go), { once: true });
  for (const wait of [250, 700, 1400]) setTimeout(go, wait);
}
export const goToSpot = (body: HTMLElement, spot: Spot) => goTo(() => topOf(body, spot));

const KEYS = /^(?: |PageDown|PageUp|ArrowDown|ArrowUp|Home|End)$/;
/** Somebody was taken to a place in the text: by a note, a heading, a search hit. */
export const landed = () => dispatchEvent(new CustomEvent('asher:landed'));
/** Tells how far the reader has moved the page since it was last moved for them.
 * Opening a place, a link into the text and a change of the window are not
 * reading. Whoever was taken somewhere has a look first: only when they have read
 * on from there for about a window is it reading again. */
export function watchReading(moved: (travelled: number) => void, there = false) {
  let looking = there, on = 0;
  const land = () => { looking = true; on = 0; };
  addEventListener('asher:landed', land); addEventListener('hashchange', land);
  let hand = 0, chain = 0, held = false, heldAt = 0, leap = -1000, last = scrollY, travelled = 0, ours = performance.now(), run = 0, runFrom = 0;
  const now = () => performance.now(), touch = () => { hand = now(); leap = -1000; };
  addEventListener('wheel', touch, { passive: true });
  addEventListener('touchmove', touch, { passive: true });
  addEventListener('keydown', (event) => {
    // To the very end or the beginning in one leap: what lies between was not read.
    if (/^(?:End|Home)$/.test(event.key) || (event.metaKey || event.ctrlKey) && /^Arrow(?:Down|Up)$/.test(event.key)) { if (!(event.target as Element).closest?.('input, textarea, select, [contenteditable]')) { land(); leap = now(); } }
    else if (KEYS.test(event.key) && !(event.target as Element).closest?.('input, textarea, select, [contenteditable]')) touch(); else if (event.key === 'Enter') ours = now();
  });
  addEventListener('pointerdown', (event) => { held = event.clientX >= document.documentElement.clientWidth; heldAt = scrollY; }, { passive: true });
  addEventListener('pointerup', () => { held = false; }, { passive: true });
  addEventListener('click', (event) => { if ((event.target as Element).closest?.('a[href^="#"]')) land(); if ((event.target as Element).closest?.('a, button')) { ours = now(); hand = chain = 0; } }, { capture: true });
  addEventListener('resize', () => { ours = now(); });
  addEventListener('scroll', () => {
    const at = now(), down = scrollY - last, by = Math.abs(down);
    last = scrollY;
    if (!by) return;
    if (at - leap < 1000) { travelled = on = 0; return; } // still on the way of the leap
    if (at - runFrom - run > 250) { runFrom = at; run = 0; } else run = at - runFrom;
    // A bar drawn over the page sends no pointer: a steady movement nobody else began is the reader's.
    const mine = held || at - hand < 400 || at - chain < 150 || run > 350 && at - ours > 1500 && runFrom - ours > 1500;
    if (!mine) { travelled = 0; return; }
    chain = at;
    if (held && Math.abs(scrollY - heldAt) > innerHeight * 2) { land(); travelled = 0; return; } // the bar was pulled far away
    if (looking) { on += Math.max(0, down); if (on < innerHeight * 0.9) return; looking = false; travelled = 0; }
    travelled += by;
    moved(travelled);
  }, { passive: true });
}
/** Less than this is settling, not reading. */
export const enough = () => Math.min(160, innerHeight * 0.2);
