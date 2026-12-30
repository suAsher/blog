import { initSearch } from '../reader-kit/nav';
import { markRecent, rememberChoice } from '../reader-kit/recent';
import { initTools } from '../reader-kit/stage/tools';

/** One long page narrowed in place, by words, by number or by section. */
function initParts(text: HTMLElement) {
  const bar = text.querySelector<HTMLFormElement>('.split-tools'), parts = [...text.querySelectorAll<HTMLElement>('.part')];
  if (!bar || !parts.length) return;
  const field = bar.querySelector('input')!, jump = bar.querySelector('select')!;
  // The last sections cannot reach the top. The one that was chosen stays the
  // chosen one until the reader moves the page himself.
  let held = false;
  const go = (index: number) => {
    const part = parts[index];
    held = true;
    history.replaceState(history.state, '', `#${part.id}`);
    part.scrollIntoView({ behavior: 'instant' });
    part.focus({ preventScroll: true });
    say(index);
  };
  const tell = initTools(text, parts, go);
  const found = text.querySelector('.split-found');
  if (found) field.closest('.in-page')!.append(found); // beside the field, so nothing below it moves
  const say = (index: number) => { parts.forEach((part, at) => part.classList.toggle('is-read', at === index)); tell(index); };
  let queued = 0;
  const read = () => {
    queued = 0;
    if (held) return;
    const line = bar.getBoundingClientRect().bottom + 60;
    say(Math.max(0, parts.findLastIndex((part) => !part.hidden && part.getBoundingClientRect().top < line)));
  };
  for (const kind of ['wheel', 'touchmove', 'keydown'] as const) addEventListener(kind, (event) => { if (event.target !== jump) held = false; }, { passive: true });
  field.addEventListener('input', () => { held = false; });
  addEventListener('scroll', () => { queued ||= requestAnimationFrame(read); }, { passive: true });
  read();
  // Enter opens the first row found here; the button asks the whole directory.
  bar.querySelector<HTMLButtonElement>('[data-everywhere]')?.addEventListener('click', (event) => {
    if (event.detail === 0 && document.activeElement === field) return;
    event.preventDefault();
    location.assign(`${bar.getAttribute('action')}?q=${encodeURIComponent(field.value.trim())}`);
  });
  field.addEventListener('keydown', (event) => {
    if (event.key !== 'ArrowDown') return;
    const first = text.querySelector<HTMLAnchorElement>('.part:not([hidden]) li:not([hidden]) > a');
    if (first) { event.preventDefault(); first.focus(); }
  });
}

/** The directory: results while typing, one chapter narrowed in place, and the
 * row a reader comes back from. */
export function initDirectory() {
  const main = document.querySelector<HTMLElement>('main')!;
  const text = document.querySelector<HTMLElement>('.split-text');
  if (text) initParts(text);
  let turn = 0;
  initSearch(main, (search) => `/blog/catalog/${search}`, async (search, signal) => {
    // Only the answer that is still wanted ends the waiting.
    const body = main.querySelector('#cat-body')!, mine = ++turn;
    body.setAttribute('aria-busy', 'true');
    try {
      const response = await fetch(`/blog/catalog/?part=body${search.replace('?', '&')}`, { signal });
      if (!response.ok) throw new Error(String(response.status));
      return await response.text();
    } finally { if (mine === turn) body.removeAttribute('aria-busy'); }
  });
  // The heading says which of the two the page shows now.
  const body = main.querySelector('#cat-body'), title = main.querySelector('.cat-head:has(.cat-search) h1');
  if (body && title) new MutationObserver(() => { title.textContent = body.querySelector('#cat-found') ? '搜索' : '全部主题'; }).observe(body, { childList: true });
  rememberChoice(main);
  addEventListener('pageshow', (event) => { if (event.persisted) markRecent(main, true); });
  // A long page is narrowed again first; only then its rows stand where they were.
  markRecent(main);
}
