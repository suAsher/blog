import { draftSearchHref, resultExcerpt, withoutQuotes } from '../lib/search-preview';
import { displayMatches } from './search-highlight';
import { currentUser } from '../lib/session';
import { element, examplesRequested, makeCard, queryPublished, syncBookmarkButtons, usingExamples } from './shared';
import { readPlace, restorePlace, returning, savePlace, type ListPlace } from './list-place';
import type { DocumentList } from '../lib/documents';

const query = document.querySelector<HTMLInputElement>('#article-query');
const category = document.querySelector<HTMLSelectElement>('#category-filter');
const tagsArea = document.getElementById('article-tags');
const container = document.getElementById('article-results');
const count = document.getElementById('result-count');
const seriesFilter = document.querySelector<HTMLSelectElement>('#series-filter');
const sort = document.querySelector<HTMLSelectElement>('#article-sort');
const workingLink = document.querySelector<HTMLAnchorElement>('#find-working-copies');
const empty = document.getElementById('article-empty');
let readOnly = false;
void currentUser().then(user => {
  readOnly = user?.role === 'reader';
  if (readOnly && empty && !empty.hidden) setEmpty(true, failed);
});
const reset = document.getElementById('reset-filters');
const unquote = document.getElementById('search-unquoted');
unquote?.addEventListener('click', () => {
  const bare = withoutQuotes(query?.value || '');
  if (!query || !bare) return;
  query.value = bare; void filter(); query.focus();
});
const more = document.querySelector<HTMLButtonElement>('#article-load-more');
const VISIBLE_TAGS = 6;
/** Rarer tags are found by searching or from their articles; a wall of them helps nobody. */
const LISTED_TAGS = 30;
const ORDERS = ['latest', 'chapter', 'chapter-desc'];
/** How much of this list was open, and which card was on screen, for coming back to it. */
const PLACE = 'asher-list-place-v1';
const cards = () => [...(container?.querySelectorAll<HTMLElement>('[data-article-card]') ?? [])];
const cardName = (card: HTMLElement) => card.dataset.articleCard || '';
/** The "返回文章" link returns to the list as well. */
const cameBack = () => returning() || /^\/articles\/[^/]+\/$/.test(document.referrer.startsWith(location.origin) ? new URL(document.referrer).pathname : '');
let tag = ''; let selectedCategory = ''; let series = ''; let order = ''; let tagsExpanded = false; let version = 0; let offset = 0; let total = 0; let facetsReady = false;
let failed = false;
let request: AbortController | undefined; let searchTimer: ReturnType<typeof setTimeout>;
function readURL() {
  const params = new URLSearchParams(location.search);
  if (query) query.value = params.get('q') || '';
  selectedCategory = params.get('category') || '';
  if (category) category.value = selectedCategory;
  tag = params.get('tag') || '';
  series = params.get('series') || '';
  if (seriesFilter) seriesFilter.value = series;
  order = params.get('sort') || '';
  if (!ORDERS.includes(order)) order = '';
}
/** What the list does until another order is chosen. Only a choice that differs is kept in the address. */
const defaultOrder = () => query?.value.trim() ? '' : series ? 'chapter' : 'latest';
function showOrder() {
  if (!sort) return;
  const relevance = sort.querySelector('option[value=""]');
  const searching = Boolean(query?.value.trim());
  if (searching && !relevance) sort.prepend(new Option('相关度', ''));
  if (!searching) relevance?.remove();
  sort.value = order || defaultOrder();
}
function fillSelect(select: HTMLSelectElement | null, all: string, facets: DocumentList['categories'], selected: string) {
  if (!select) return;
  const options = [new Option(all, ''), ...facets.map(item => new Option(`${item.name} (${item.count})`, item.name))];
  if (selected && !options.some(item => item.value === selected)) options.push(new Option(selected, selected));
  select.replaceChildren(...options); select.value = selected;
}
function writeURL() {
  const params = new URLSearchParams();
  if (query?.value.trim()) params.set('q', query.value.trim());
  if (tag) params.set('tag', tag);
  if (selectedCategory) params.set('category', selectedCategory);
  if (series) params.set('series', series);
  if (order) params.set('sort', order);
  if (examplesRequested()) params.set('examples', '1');
  history.replaceState(null, '', `${location.pathname}${params.size ? `?${params}` : ''}`);
}
function updateActiveTags() {
  tagsArea?.querySelectorAll<HTMLButtonElement>('[data-tag]').forEach(button => {
    const active = button.dataset.tag === tag;
    // A large space has far more tags than fit above the first article.
    button.hidden = !active && !tagsExpanded && Number(button.dataset.rank) > VISIBLE_TAGS;
    button.classList.toggle('active', active); button.setAttribute('aria-pressed', String(active));
  });
  const toggle = document.querySelector<HTMLButtonElement>('#tag-toggle');
  if (toggle) {
    const tags = (tagsArea?.querySelectorAll('[data-tag]').length || 1) - 1;
    toggle.hidden = tags <= VISIBLE_TAGS;
    toggle.setAttribute('aria-expanded', String(tagsExpanded));
    toggle.textContent = tagsExpanded ? '收起标签' : '更多标签';
  }
}
function renderFacets(data: DocumentList) {
  const all = data.tags || [];
  const listed = all.slice(0, LISTED_TAGS);
  if (tag && !listed.some(item => item.name === tag)) listed.push(all.find(item => item.name === tag) || { name: tag, count: 0 });
  const facets = [{ name: '', count: data.stats.published }, ...listed];
  tagsArea?.replaceChildren(...facets.map((facet, rank) => {
    const button = element('button', 'tag-filter', `${facet.name || '全部'} `); button.type = 'button'; button.dataset.tag = facet.name; button.dataset.rank = String(rank);
    if (facet.count) button.append(element('span', '', String(facet.count))); return button;
  }));
  const toggle = element('button', 'tag-filter tag-toggle'); toggle.type = 'button'; toggle.id = 'tag-toggle';
  toggle.setAttribute('aria-controls', 'article-tags');
  tagsArea?.append(toggle);
  fillSelect(category, '全部分类', data.categories || [], selectedCategory);
  fillSelect(seriesFilter, '全部系列', data.series || [], series);
  facetsReady = true; updateActiveTags();
}
function setEmpty(visible: boolean, error = false) {
  failed = error;
  if (!empty) return;
  empty.hidden = !visible;
  const filtered = Boolean(query?.value.trim() || tag || selectedCategory || series);
  const title = empty.querySelector('h2'); const hint = empty.querySelector('p');
  if (title) title.textContent = error ? '暂时无法读取文章' : filtered ? '已发布文章中没有匹配项' : readOnly ? '还没有已发布文章' : '第一篇文档，等你写下';
  if (hint) hint.textContent = error ? '请检查连接后再试。已保存的文档不会因此丢失。' : filtered ? '换一个关键词，或放下筛选条件，再探索一次。' : readOnly ? '空间发布新文章后会在这里显示。' : '在写作空间发布文章，或导入已有的 Markdown 文档。';
  if (reset) { reset.hidden = !filtered && !error; reset.textContent = error ? '重新读取文章' : '清除搜索与筛选'; }
  const bare = error || !visible ? undefined : withoutQuotes(query?.value || '');
  if (unquote) { unquote.hidden = !bare; unquote.textContent = bare ? `去掉引号，搜 ${bare}` : ''; }
  const actions = empty.querySelector<HTMLElement>('.empty-writing-actions'); if (actions) actions.hidden = error || filtered;
}
async function filter(write = true, append = false, place?: ListPlace) {
  if (write) writeURL();
  updateActiveTags();
  const term = query?.value.trim() || '';
  showOrder();
  const passages = document.querySelector<HTMLAnchorElement>('#find-passages');
  if (passages) {
    const params = new URLSearchParams({ ...(term ? { q: term } : {}), ...(tag ? { tag } : {}), ...(selectedCategory ? { category: selectedCategory } : {}) });
    passages.href = `/search/${params.size ? `?${params}` : ''}`;
  }
  if (workingLink) {
    workingLink.href = term ? draftSearchHref(term) : '/manage/';
    workingLink.firstChild!.textContent = term ? '在草稿与随手记中查找 ' : '写作空间 ';
  }
  const current = ++version;
  request?.abort(); request = new AbortController();
  if (!append) offset = 0;
  if (more) more.disabled = true;
  container?.setAttribute('aria-busy', 'true');
  try {
    const data = await queryPublished(term, tag, selectedCategory, offset, Math.max(24, place?.count ?? 0), request.signal, series, order || defaultOrder());
    if (current !== version) return;
    // Going back may bring a tag that the short list left out.
    const missing = Boolean(tag) && ![...(tagsArea?.querySelectorAll<HTMLElement>('[data-tag]') ?? [])].some(button => button.dataset.tag === tag);
    if (!facetsReady || missing) renderFacets(data);
    if (!append) container?.replaceChildren();
    container?.append(...data.documents.map(article => {
      const card = makeCard(article, false, false);
      if (term) {
        const title = card.querySelector<HTMLElement>('h3 a');
        const preview = card.querySelector<HTMLElement>('.card-content > p');
        if (title) displayMatches(title, article.title, term);
        if (preview) displayMatches(preview, resultExcerpt(article, term), term);
      }
      return card;
    }));
    offset += data.documents.length; total = data.total;
    if (count) count.textContent = `共 ${total} 篇文章${query?.value.trim() ? ` · “${query.value.trim()}”` : ''}${tag ? ` · #${tag}` : ''}${series ? ` · 系列「${series}」` : ''}`;
    setEmpty(total === 0);
    if (more) { more.hidden = offset >= total; more.disabled = false; }
    const example = usingExamples();
    const disclaimer = document.getElementById('collection-disclaimer'); if (disclaimer) disclaimer.hidden = !example;
    const source = document.querySelector<HTMLAnchorElement>('#collection-source-link'); if (source && example) { source.textContent = '返回正式内容'; source.href = '/articles/'; }
    syncBookmarkButtons();
    container?.removeAttribute('aria-busy');
    if (place) {
      if (!restorePlace(place, cards(), cardName) && count) count.textContent += ' · 列表有更新，原来那篇已不在结果里';
    }
  } catch (error) {
    if (current !== version || error instanceof DOMException && error.name === 'AbortError') return;
    if (!append) container?.replaceChildren();
    if (count) count.textContent = '读取失败，请重试。';
    if (more) { more.disabled = false; more.hidden = true; }
    setEmpty(true, true);
    container?.removeAttribute('aria-busy');
  }
}
document.getElementById('article-search-form')?.addEventListener('submit', event => { event.preventDefault(); clearTimeout(searchTimer); void filter(); });
query?.addEventListener('input', () => { version++; request?.abort(); writeURL(); clearTimeout(searchTimer); searchTimer = setTimeout(() => void filter(false), 220); });
category?.addEventListener('change', () => { selectedCategory = category.value; void filter(); });
// A series starts at its first chapter, whatever was filtered or sorted before.
seriesFilter?.addEventListener('change', () => { series = seriesFilter.value; order = ''; if (series) { tag = ''; selectedCategory = ''; if (category) category.value = ''; } void filter(); });
sort?.addEventListener('change', () => { order = sort.value === defaultOrder() ? '' : sort.value; void filter(); });
tagsArea?.addEventListener('click', event => { if ((event.target as Element).closest('#tag-toggle')) { tagsExpanded = !tagsExpanded; updateActiveTags(); return; } const button = (event.target as Element).closest<HTMLButtonElement>('[data-tag]'); if (button) { tag = button.dataset.tag || ''; void filter(); } });
reset?.addEventListener('click', () => { if (failed) { void filter(false); return; } if (query) query.value = ''; if (category) category.value = ''; selectedCategory = ''; tag = ''; series = ''; order = ''; if (seriesFilter) seriesFilter.value = ''; void filter(); query?.focus(); });
more?.addEventListener('click', () => void filter(false, true));
window.addEventListener('popstate', () => { readURL(); void filter(false); });
window.addEventListener('pageshow', event => { if (event.persisted) { readURL(); void filter(false, false, readPlace(PLACE)); } });
window.addEventListener('pagehide', () => savePlace(PLACE, cards(), cardName, offset > 24));
if (cameBack()) history.scrollRestoration = 'manual';
readURL(); void filter(false, false, cameBack() ? readPlace(PLACE) : undefined);
