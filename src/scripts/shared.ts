import { readState, saveState, updateEntry, type ReadingState, type ReadingEntry } from '../lib/storage';
import type { ReadingReviewAction } from '../lib/reading-sync';
import type { SearchArticle } from '../lib/search';
import { searchArticles, getTags, getCategories } from '../lib/search';
import { growthRings, ringsForMinutes, toneOf } from '../lib/rings';
import { ApiError, requestJSON, type DocumentList } from '../lib/documents';
import { progressLabel } from '../lib/daily';
import { shouldUseExamples } from '../lib/examples';
import { isMember, item } from '../public-reader/own/shelf';

let current = readState();
let indexPromise: Promise<SearchArticle[]> | undefined;
let demoPromise: Promise<SearchArticle[]> | undefined;
let localExamples = false;
export interface ReadingStateMutation {
  previous: ReadingState;
  next: ReadingState;
  key?: string;
  patch?: Partial<ReadingEntry>;
  reviewAction?: ReadingReviewAction;
}
type ReadingStateMutationHandler = (mutation: ReadingStateMutation) => void;
let readingMutationHandler: ReadingStateMutationHandler | undefined;
let pendingReadingMutations: ReadingStateMutation[] = [];

/** The sync runtime injects this observer; local storage never imports network code. */
export function setReadingStateMutationHandler(handler?: ReadingStateMutationHandler) {
  readingMutationHandler = handler;
  if (!handler || !pendingReadingMutations.length) return;
  const pending = pendingReadingMutations;
  pendingReadingMutations = [];
  pending.forEach(mutation => handler(mutation));
}
const includeExamples = document.documentElement.dataset.examples !== 'off';
export const examplesRequested = () => shouldUseExamples(location.search, includeExamples);
export const usingExamples = () => examplesRequested() || localExamples;
export function loadDemoIndex(): Promise<SearchArticle[]> {
  if (!includeExamples) return Promise.resolve([]);
  if (!demoPromise) demoPromise = fetch('/search-index.json').then(async response => {
    if (!response.ok) throw new Error('Example index unavailable');
    return await response.json() as SearchArticle[];
  }).catch(error => { demoPromise = undefined; throw error; });
  return demoPromise;
}
export async function queryPublished(query = '', tag = '', category = '', offset = 0, limit = 24, signal?: AbortSignal, series = '', order = '', topic = '', reading = false): Promise<DocumentList> {
  if (!examplesRequested()) {
    const params = new URLSearchParams({ status: 'published', q: query, tag, category, offset: String(offset), limit: String(limit) });
    if (series) params.set('series', series);
    if (order) params.set('sort', order);
    if (topic) params.set('topic', topic);
    if (reading) params.set('reading', '1');
    try { return await requestJSON<DocumentList>(`/api/documents?${params}`, { signal }); }
    catch (error) {
      if (!includeExamples || !(error instanceof ApiError) || error.status !== 404 || !['127.0.0.1', 'localhost', '[::1]'].includes(location.hostname)) throw error;
      localExamples = true;
    }
  }
  const all = await loadDemoIndex();
  const matches = searchArticles(all, query, tag, category);
  return {
    documents: matches.slice(offset, offset + limit) as DocumentList['documents'], total: matches.length,
    tags: getTags(all), categories: getCategories(all), series: [], stats: { published: all.length, draft: 0, trash: 0 },
    quota: { usedBytes: 0, freeBytes: 0, reserveBytes: 0, maxUploadBytes: 0, maxImageBytes: 0, maxSourceBytes: 0 },
  };
}
let toastTimer: ReturnType<typeof setTimeout>;
export const getState = () => current;
export function toast(message: string) {
  const el = document.getElementById('toast');
  if (!el) return;
  clearTimeout(toastTimer);
  el.textContent = message;
  el.classList.add('visible');
  toastTimer = setTimeout(() => el.classList.remove('visible'), 3500);
}
let storageWarned = false, leaving = false;
document.addEventListener('auth:clear', event => { leaving = (event as CustomEvent<{ reason?: string }>).detail?.reason === 'logout'; });
document.addEventListener('auth:resume', () => { leaving = false; });
export function replaceState(
  state: ReadingState,
  options: { notifySync?: boolean; key?: string; patch?: Partial<ReadingEntry>; reviewAction?: ReadingReviewAction } = {},
) {
  // Signing out has begun: an answer still on its way is not written down again.
  if (leaving) return false;
  const previous = current;
  current = state;
  const saved = saveState(current);
  if (!saved && !storageWarned) {
    storageWarned = true;
    toast('浏览器不允许保存记录；本页可用，刷新后可能丢失。');
  }
  document.dispatchEvent(new CustomEvent('reading:change'));
  if (options.notifySync !== false) {
    const mutation = { previous, next: state, key: options.key, patch: options.patch, reviewAction: options.reviewAction };
    try {
      if (readingMutationHandler) readingMutationHandler(mutation);
      else pendingReadingMutations = [...pendingReadingMutations.slice(-255), mutation];
    } catch {
      toast('阅读记录已保存在本机，但同步队列暂时不可用。');
    }
  }
  return saved;
}
export function patchEntry(id: string, patch: Partial<ReadingEntry>, reviewAction?: ReadingReviewAction) {
  return replaceState(updateEntry(current, id, patch), { key: id, patch, reviewAction });
}
export function loadIndex() {
  if (!indexPromise) indexPromise = (async () => {
    let articles: SearchArticle[] = [];
    let offset = 0;
    while (true) {
      const page = await queryPublished('', '', '', offset, 1000);
      articles = [...articles, ...page.documents];
      offset += page.documents.length;
      if (offset >= page.total || page.documents.length === 0) return articles;
    }
  })().catch(error => { indexPromise = undefined; throw error; });
  return indexPromise;
}
export async function loadLibraryIndex() {
  const articles = await loadIndex();
  const legacyIds = Object.keys(getState()).filter(id => !/^[a-f0-9]{32}$/.test(id));
  if (!legacyIds.length || usingExamples()) return articles;
  const examples = await loadDemoIndex();
  return [...articles, ...examples.filter(article => legacyIds.includes(article.id) && !articles.some(item => item.id === article.id))];
}
export function element<K extends keyof HTMLElementTagNameMap>(tag: K, className = '', text = '') {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text) node.textContent = text;
  return node;
}
export function articleUrl(id: string, resume = false) {
  // Going on means by the same route as before.
  const known = resume && isMember() ? item(id) : undefined, way = known?.trail && known.by ? `trail=${encodeURIComponent(known.trail)}&step=${encodeURIComponent(known.by)}&` : '';
  return `/articles/${id.split('/').map(encodeURIComponent).join('/')}/${resume ? `?${way}resume=1` : ''}`;
}
export function syncBookmarkButtons() {
  document.querySelectorAll<HTMLButtonElement>('[data-bookmark]').forEach(button => {
    const saved = Boolean(current[button.dataset.bookmark || '']?.bookmarked);
    button.setAttribute('aria-pressed', String(saved));
    const label = button.getAttribute('aria-label') || '';
    button.setAttribute('aria-label', `${saved ? '取消收藏' : '收藏'}：${label.split('：').slice(1).join('：')}`);
    const text = button.querySelector('[data-bookmark-label]');
    if (text) text.textContent = saved ? '取消收藏' : '收藏';
  });
}
const SVG = 'http://www.w3.org/2000/svg';
/** An article's own rings: drawn from its id, with more rings for longer reads. */
export function articleRings(article: Pick<SearchArticle, 'id' | 'readingMinutes'>, size: number, extra = 0) {
  const svg = document.createElementNS(SVG, 'svg');
  svg.setAttribute('viewBox', `0 0 ${size} ${size}`);
  svg.setAttribute('aria-hidden', 'true');
  svg.classList.add('article-rings');
  const count = ringsForMinutes(article.readingMinutes) + extra;
  for (const path of growthRings({ seed: article.id, count, radius: size * 0.44, cx: size / 2, cy: size / 2 }).paths) {
    const ring = document.createElementNS(SVG, 'path'); ring.setAttribute('d', path); svg.append(ring);
  }
  return svg;
}
export function makeCard(article: SearchArticle, resume = false, library = true) {
  const card = element('article', library ? 'article-card library-card' : 'article-card');
  card.dataset.tone = toneOf(article.category || '');
  // Only a chosen cover takes up space; other cards carry their small ring mark.
  if (article.cover) {
    const cover = element('a', 'card-cover');
    cover.href = articleUrl(article.id, resume);
    cover.tabIndex = -1;
    cover.setAttribute('aria-hidden', 'true');
    const image = element('img');
    image.src = article.cover; image.alt = ''; image.width = 600; image.height = 340;
    image.loading = 'lazy'; cover.append(image);
    card.append(cover);
  }
  const content = element('div', 'card-content');
  card.dataset.articleCard = article.id;
  const meta = element('div', 'card-meta');
  const mark = element('span', 'card-category');
  mark.append(articleRings(article, 40), element('span', 'demo-mark', article.demo ? '示例文章' : article.place?.chapterTitle || article.category || '文章'));
  meta.append(mark);
  const heading = element('h3');
  const link = element('a', '', article.title); link.href = articleUrl(article.id, resume); heading.append(link);
  const bottom = element('div', 'card-bottom');
  const bookmark = element('button', 'icon-button bookmark-button', '◇');
  bookmark.dataset.bookmark = article.id; bookmark.setAttribute('aria-label', `收藏：${article.title}`);
  bottom.append(element('span', '', `${article.readingMinutes} 分钟阅读`), bookmark);
  content.append(meta, heading, element('p', '', article.description));
  const entry = current[article.id];
  if (entry) {
    content.append(element('div', 'library-badge', entry.read ? '✓ 已读' : progressLabel(entry.progress)));
    const meter = element('div', 'resume-meter'); const fill = element('span'); fill.style.width = `${entry.progress}%`; meter.append(fill); content.append(meter);
  }
  content.append(bottom); card.append(content); return card;
}
window.addEventListener('storage', () => { current = readState(); document.dispatchEvent(new CustomEvent('reading:change')); });
window.addEventListener('pageshow', event => {
  if (!event.persisted) return;
  indexPromise = undefined;
  current = readState();
  document.dispatchEvent(new CustomEvent('reading:change'));
});
document.addEventListener('reading:change', syncBookmarkButtons);
