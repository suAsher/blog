import { isEditionNote, isNavigation, isRunLine, isWayBack } from '../lib/article-nav';
import { requestJSON } from '../lib/documents';
import { rememberArticle } from '../reader-kit/recent';
import { initLeaving, initPanel, initSharing, initTree } from '../reader-kit/nav';

interface Around { known: boolean; crumbs: string; pager: string; side: string; defaults: string[]; following: boolean; unit: boolean }

const address = (id: string, trail = '', step = '') => {
  const params = new URLSearchParams({ id });
  if (trail && step) { params.set('trail', trail); params.set('step', step); }
  return `/api/catalog/around?${params}`;
};

const linksOf = (block: Element) => [...block.querySelectorAll('a')].map((link) => ({
  text: link.textContent || '',
  id: link.pathname === location.pathname ? '' : /\/([a-f0-9]{32})\//.exec(link.pathname)?.[1] || '',
}));

/** Lines of the text that only repeat what stands around it are put out of
 * sight. They stay in the text: annotations are found by it. */
function quietNav(body: HTMLElement, neighbours: string[], unit: boolean) {
  const blocks = [...body.children].filter((block) => !block.matches('.passage-anchor'));
  const [first] = blocks;
  if (first instanceof HTMLParagraphElement) {
    if (isWayBack(first.textContent || '', linksOf(first))) first.classList.add('is-told-below');
    else if (isNavigation(first.textContent || '', linksOf(first), neighbours)) first.classList.add(unit ? 'is-told-below' : 'nav-line');
  }
  for (const quote of blocks.slice(0, 8)) {
    if (!quote.matches('blockquote')) continue;
    if (isEditionNote(quote.textContent || '')) quote.classList.add('is-told-below');
    else if (isRunLine(quote.textContent || '')) quote.classList.add('run-line');
  }
  // A course arranged anew has whole rows of steps through the old book, some of
  // them before an appendix rather than at the end.
  if (unit) for (const block of blocks.slice(1)) {
    if (block instanceof HTMLParagraphElement && linksOf(block).length > 2 && isNavigation(block.textContent || '', linksOf(block), neighbours, true)) block.classList.add('is-told-below');
  }
  let rules: Element[] = [];
  for (const block of blocks.slice(1).reverse()) {
    if (block.tagName === 'HR') { rules.push(block); continue; }
    const links = linksOf(block);
    if (!(block instanceof HTMLParagraphElement) || !isNavigation(block.textContent || '', links, neighbours, unit) && !isWayBack(block.textContent || '', links)) break;
    [block, ...rules].forEach((node) => node.classList.add('is-told-below'));
    rules = [];
  }
  // A rule that divided the text from those lines divides nothing now.
  if (body.querySelector(':scope > p.is-told-below:not(:first-child)')) rules.forEach((rule) => rule.classList.add('is-told-below'));
}

/** Where the article belongs, and the one pair of links that leads on. A
 * learning path from /learn/ keeps its own order and its own links.
 * Resolves to true when those links are shown here. */
export async function initPlace(id: string, body: HTMLElement): Promise<boolean> {
  const params = new URLSearchParams(location.search);
  const place = document.getElementById('live-place'), pager = document.getElementById('live-pager'), side = document.getElementById('live-tree');
  if (!place || !pager || !side) return false;
  rememberArticle(id);
  let around: Around;
  try { around = await requestJSON<Around>(address(id, params.get('trail') || '', params.get('step') || '')); }
  catch { return false; }
  if (!around.known) return false;
  const learning = params.has('path');
  // Rendered by our own service from published titles, escaped by its templates.
  place.innerHTML = around.crumbs;
  side.innerHTML = around.side;
  const tree = side.querySelector<HTMLElement>('.cat-tree');
  const dress = () => {
    const opener = place.querySelector<HTMLAnchorElement>('[data-catalog-panel]');
    if (tree && opener) initPanel(tree, opener);
    const links = pager.querySelector<HTMLElement>('.pager');
    if (links) initSharing(links);
  };
  if (!learning) {
    pager.innerHTML = around.pager;
    side.hidden = false;
    quietNav(body, around.defaults, around.unit);
    // A step of the route that the text itself leads to is opened as that step.
    if (around.following) {
      const steps = new Map([...pager.querySelectorAll<HTMLAnchorElement>('a[href*="trail="]')].map((link) => [/\/([a-f0-9]{32})\//.exec(link.pathname)?.[1], link.search]));
      body.querySelectorAll<HTMLAnchorElement>('a[href]').forEach((link) => { const step = steps.get(/^\/articles\/([a-f0-9]{32})\/$/.exec(link.pathname)?.[1]); if (step && !link.search) link.search = step; });
    }
    if (tree) initTree(tree);
  }
  dress();
  initLeaving(async (href) => {
    const next = await requestJSON<Around>(address(/\/articles\/([a-f0-9]{32})/.exec(href)![1]));
    const page = document.createElement('div');
    page.innerHTML = next.crumbs + next.pager;
    return page;
  }, dress);
  return !learning;
}
