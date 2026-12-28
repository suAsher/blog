/** The directory on public pages. The server has already sent every link. */
import '../reader-kit/menu.css';
import '../reader-kit/nav.css';
import '../reader-kit/browse.css';
import '../reader-kit/stage/stage.css';
import { initMenu, markHere } from '../reader-kit/menu';
import { initLeaving, initPanel, initSearch, initSharing, initTree } from '../reader-kit/nav';
import { markRecent, rememberArticle, rememberChoice } from '../reader-kit/recent';

const header = document.querySelector<HTMLElement>('.site-header');
if (header) initMenu(header);
markHere();
if (document.querySelector('main [data-stage]')) void import('../reader-kit/stage').then(({ initStages }) => initStages(document.querySelector('main')!)).catch(() => { /* The page is a list of links without it. */ })
  .then(() => { if (document.querySelector('.split-tools')) listed(); });
rememberArticle();
const lists = document.querySelector<HTMLElement>('main');
const listed = () => { if (lists) markRecent(lists); };
if (lists && !document.querySelector('.article')) {
  rememberChoice(lists);
  addEventListener('pageshow', (event) => { if (event.persisted) markRecent(lists, true); });
  // A category is narrowed again first; only then its rows stand where they were.
  if (!document.querySelector('.split-tools')) listed();
}
const tree = document.querySelector<HTMLElement>('.cat-tree');
function around() {
  const opener = document.querySelector<HTMLAnchorElement>('[data-catalog-panel]');
  if (tree && opener) initPanel(tree, opener);
  const pager = document.querySelector<HTMLElement>('.pager');
  if (pager) initSharing(pager);
}
if (tree) initTree(tree);
around();
const page = document.querySelector<HTMLElement>('.cat-page');
if (page) initSearch(page, (search) => `/blog/catalog/${search}`, async (search, signal) => {
  const response = await fetch(`/blog/catalog/?part=body${search.replace('?', '&')}`, { signal });
  if (!response.ok) throw new Error(String(response.status));
  return response.text();
});
// Filters stand open where there is room beside the list.
const filters = document.querySelector<HTMLDetailsElement>('.field-filters');
if (filters && matchMedia('(min-width: 900px)').matches) filters.open = true;
initLeaving(async (href) => {
  const response = await fetch(href);
  if (!response.ok) throw new Error(String(response.status));
  return new DOMParser().parseFromString(await response.text(), 'text/html');
}, around);
