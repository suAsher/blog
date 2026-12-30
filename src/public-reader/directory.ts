import { initSearch } from '../reader-kit/nav';
import { markRecent, rememberChoice } from '../reader-kit/recent';
import { initChapter } from '../reader-kit/chapter';
import { item } from './own/shelf';

/** The directory: results while typing, one chapter narrowed in place, and the
 * row a reader comes back from. */
export function initDirectory() {
  const main = document.querySelector<HTMLElement>('main')!;
  const mark = initChapter(main, item);
  if (mark) addEventListener('asher:shelf', mark);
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
