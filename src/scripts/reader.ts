import { getState, patchEntry, toast } from './shared';
import { change, flush, here, isMember, item, join } from '../public-reader/own/shelf';
import { isSpot, spotOf, topOf } from '../reader-kit/spot';
import { performReadingReview } from './reading-sync';
import { reviewedToday, reviewUndoAction, type ReadingReviewAction } from '../lib/reading-sync';
import { initReadingTools } from './reading-tools';
import { enhanceContent } from './content-blocks';
import { enhanceCode } from '../reader-kit/code';
import { initLook } from '../reader-kit/look';
import { enhanceTables } from '../reader-kit/table';

export function initReader() {

const root = document.querySelector<HTMLElement>('[data-reading-article]');
const id = root?.dataset.readingArticle || '';
if (!root || !id || root.dataset.readerReady === 'true') return;
root.dataset.readerReady = 'true';
const body = document.getElementById('article-body');
if (body) { initReadingTools(body); enhanceContent(body); }
const bar = document.getElementById('reading-progress-bar');
const percent = document.getElementById('reading-percent');
const mark = document.getElementById('mark-read');
const endRead = document.getElementById('end-read');
const focus = document.getElementById('focus-toggle');
const exit = document.getElementById('exit-focus');
let toldAt = 0, jumped = false, readOn = 0, lastTop = window.scrollY;
let lastSaved = getState()[id]?.progress || 0;
let progress = 0;
let pendingScroll = false;
let scheduled = false;
let saveTimer: ReturnType<typeof setTimeout>;
const panel = document.querySelector<HTMLDialogElement>('#annotation-panel');
const resume = document.createElement('button');
resume.type = 'button';
resume.className = 'reader-resume';
resume.hidden = true;
root.querySelector('.article-breadcrumb')?.append(resume);
let resumeRequested = new URLSearchParams(location.search).get('resume') === '1' && !location.hash;
let resumeY: number | undefined;
// Opened from a search hit, an annotation or a section link: a quick look must
// not replace the place the reader stopped at, until they choose to read on.
let lookup = /^#(?:passage|annotation)-/.test(location.hash) || Boolean(location.hash) &&
  (performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming | undefined)?.type === 'navigate';
const lookingUp = () => lookup;
const lookupBar = document.createElement('aside');
lookupBar.className = 'reader-lookup';
lookupBar.setAttribute('aria-label', '临时查阅');
lookupBar.hidden = true;
const lookupText = document.createElement('p');
const lookupKeep = document.createElement('button');
lookupKeep.type = 'button';
lookupKeep.textContent = '从这里继续读';
const lookupBack = document.createElement('button');
lookupBack.type = 'button';
lookupBack.textContent = '回到原进度';
const lookupClose = document.createElement('button');
lookupClose.type = 'button';
lookupClose.className = 'reader-lookup-close';
lookupClose.setAttribute('aria-label', '收起提示，保留原进度');
lookupClose.textContent = '×';
lookupBar.append(lookupText, lookupKeep, lookupBack, lookupClose);
root.append(lookupBar);
let lookupDismissed = false;
function syncLookup() {
  // A finished article keeps its mark either way, so it needs no prompt.
  lookupBar.hidden = !lookingUp() || lookupDismissed || Boolean(getState()[id]?.read);
  lookupText.textContent = lastSaved ? `临时查阅，原进度 ${Math.round(lastSaved)}% 已保留` : '临时查阅，这次不记进度';
  lookupBack.hidden = !lastSaved;
}

function syncRead() {
  const read = Boolean(getState()[id]?.read);
  mark?.setAttribute('aria-pressed', String(read));
  const label = mark?.querySelector('span'); if (label) label.textContent = read ? '已读 · 撤销' : '标为已读';
  if (endRead) endRead.textContent = read ? '✓ 已读完 · 撤销' : '确认读完';
}
endRead?.addEventListener('click', () => mark?.click());
mark?.addEventListener('click', () => {
  const read = !getState()[id]?.read;
  const saved = patchEntry(id, { read });
  if (saved) toast(read ? '已标记为读过，书架里可以回顾。' : '已撤销已读标记');
});
document.addEventListener('reading:change', syncRead); syncRead();

const toolbar = document.querySelector<HTMLElement>('.reader-toolbar > div');
const reviewToggle = document.createElement('button');
reviewToggle.type = 'button';
reviewToggle.id = 'review-toggle';
reviewToggle.setAttribute('aria-pressed', 'false');
const reviewToggleLabel = document.createElement('span');
reviewToggleLabel.textContent = '加入回顾';
reviewToggle.append(reviewToggleLabel);
const reviewComplete = document.createElement('button');
reviewComplete.type = 'button';
reviewComplete.id = 'review-complete';
reviewComplete.className = 'reader-tool';
reviewComplete.textContent = '完成本次回顾';
reviewComplete.hidden = true;
const reviewPlan = document.createElement('span');
reviewPlan.className = 'reader-review-plan';
reviewPlan.hidden = true;
const reviewNote = document.createElement('span');
reviewNote.id = 'review-note';
const reviewUndo = document.createElement('button');
reviewUndo.type = 'button';
reviewUndo.id = 'review-undo';
reviewUndo.className = 'reader-tool';
reviewUndo.textContent = '撤销';
reviewUndo.setAttribute('aria-label', '撤销今天的回顾');
reviewUndo.hidden = true;
reviewPlan.append(reviewNote, reviewUndo);
const more = document.getElementById('reader-more');
if (more) more.prepend(reviewToggle);
else { reviewToggle.className = 'reader-tool'; toolbar?.append(reviewToggle); }
toolbar?.append(reviewComplete, reviewPlan);
// Kept for this page only: the stored plan has no room for the one before it.
let undoReview: ReadingReviewAction | undefined;
const reviewDate = (value: string) =>
  new Intl.DateTimeFormat('zh-CN', { timeZone: 'Asia/Shanghai', month: 'long', day: 'numeric' }).format(new Date(value));

function syncReview() {
  const review = getState()[id]?.review;
  const enabled = Boolean(review?.enabled);
  reviewToggle.setAttribute('aria-pressed', String(enabled));
  reviewToggleLabel.textContent = enabled ? '停止回顾' : '加入回顾';
  const done = enabled && reviewedToday(review, Date.now());
  reviewComplete.hidden = !enabled || done;
  reviewPlan.hidden = !enabled || !review?.dueAt;
  if (review?.dueAt) reviewNote.textContent = `${done ? '今天已回顾 · ' : ''}下次 ${reviewDate(review.dueAt)}`;
  if (!done) undoReview = undefined;
  reviewUndo.hidden = !undoReview;
}

reviewToggle.addEventListener('click', () => {
  const enabled = Boolean(getState()[id]?.review?.enabled);
  if (performReadingReview(id, enabled ? 'disable' : 'enable')) {
    toast(enabled ? '已停止这篇文章的定期回顾。' : '已加入回顾，第一次将在一天后到期。');
  }
});
reviewComplete.addEventListener('click', () => {
  const previous = getState()[id]?.review;
  if (!previous?.enabled || reviewedToday(previous, Date.now()) || !performReadingReview(id, 'complete')) return;
  undoReview = reviewUndoAction(previous);
  syncReview();
  reviewUndo.focus({ preventScroll: true });
  const next = getState()[id]?.review?.dueAt;
  toast(`已完成本次回顾${next ? `，下次 ${reviewDate(next)}` : ''}。今天再读不会改变日期。`);
});
reviewUndo.addEventListener('click', () => {
  if (!undoReview || !performReadingReview(id, undoReview)) return;
  undoReview = undefined;
  syncReview();
  reviewComplete.focus({ preventScroll: true });
  const due = getState()[id]?.review?.dueAt;
  toast(`已撤销，回顾日期恢复为 ${due ? reviewDate(due) : '原定日期'}。`);
});
document.addEventListener('reading:change', syncReview);
syncReview();

function toggleFocus(enabled: boolean) {
  const top = body?.getBoundingClientRect().top || 0;
  document.body.classList.toggle('focus-mode', enabled);
  focus?.setAttribute('aria-pressed', String(enabled));
  if (exit) exit.hidden = !enabled;
  if (body && top < 0) window.scrollBy({ top: body.getBoundingClientRect().top - top, behavior: 'instant' });
  if (enabled) exit?.focus({ preventScroll: true }); else focus?.focus({ preventScroll: true });
  updateProgress();
}
focus?.addEventListener('click', () => toggleFocus(!document.body.classList.contains('focus-mode')));
exit?.addEventListener('click', () => toggleFocus(false));
document.addEventListener('keydown', event => {
  const target = event.target as HTMLElement;
  if (target.closest('input,textarea,select,[contenteditable="true"],dialog[open]') || document.querySelector('dialog[open]')) return;
  if (event.key.toLowerCase() === 'f' && !event.metaKey && !event.ctrlKey && !event.altKey) { event.preventDefault(); toggleFocus(!document.body.classList.contains('focus-mode')); }
  if (event.key === 'Escape' && document.body.classList.contains('focus-mode')) toggleFocus(false);
});

if (body) { enhanceCode(body); enhanceTables(body); }
const lookInside = document.getElementById('look-inside');
if (body && lookInside) {
  const look = initLook(body, [lookInside]);
  document.addEventListener('keydown', event => {
    if (event.key !== 's' || event.metaKey || event.ctrlKey || event.altKey || event.isComposing || (event.target as HTMLElement).closest('input,textarea,select,[contenteditable="true"]') || document.querySelector('dialog[open]')) return;
    event.preventDefault(); look();
  });
}

function saveProgress() {
  if (!pendingScroll || !id) return;
  pendingScroll = false;
  // Looking at the cover or controls should not erase an existing checkpoint.
  if (progress === 0 || Math.abs(lastSaved - progress) < .4) return;
  lookup = false;
  lastSaved = progress; patchEntry(id, { progress });
  // Where, and by which route: the public pages and other devices go on from it.
  if (!isMember() || !/^[0-9a-f]{32}$/.test(id)) return;
  const asked = new URLSearchParams(location.search);
  // Without a name: whether the article is public, and called what, the public pages find out.
  if (body) change(id, item(id)?.title || '', { at: Date.now(), pt: Date.now(), progress: Math.round(progress), ...spotOf(body), trail: asked.get('trail') || undefined, by: asked.get('step') || undefined });
  if (Date.now() - toldAt > 10000) { toldAt = Date.now(); void here(); }
}
function updateProgress() {
  scheduled = false;
  if (!body || panel?.open) return;
  const top = body.getBoundingClientRect().top + window.scrollY;
  const distance = Math.max(1, body.offsetHeight - window.innerHeight + 100);
  progress = Math.min(100, Math.max(0, (window.scrollY - top + 100) / distance * 100));
  if (bar) bar.style.width = `${progress}%`;
  if (percent) percent.textContent = `${Math.round(progress)}%`;
  root?.style.setProperty('--read', String(progress / 100));
  document.querySelector('[role="progressbar"]')?.setAttribute('aria-valuenow', String(Math.round(progress)));
  const headings = [...body.querySelectorAll<HTMLElement>('h2,h3')];
  const active = [...headings].reverse().find(h => h.getBoundingClientRect().top <= 150) || headings[0];
  document.querySelectorAll<HTMLAnchorElement>('.toc-sidebar nav a').forEach(a => a.classList.toggle('active', a.getAttribute('href') === `#${active?.id}`));
  if (pendingScroll) {
    clearTimeout(saveTimer); saveTimer = setTimeout(saveProgress, 350);
  }
}
window.addEventListener('scroll', () => {
  if (panel?.open) return;
  if (resumeY === undefined || Math.abs(window.scrollY - resumeY) > 1) {
    resumeRequested = false;
    resumeY = undefined;
    // A link into the text moves the page, not the reader's place.
    pendingScroll = !lookingUp() && !jumped;
  }
  // After a jump one has a look first; reading on from there for about a window counts again.
  // With no earlier place to keep, a look that turns into reading needs no button.
  if ((jumped || lookup && !lastSaved) && performance.now() - leapt > 1000 && handled > performance.now() - 400) { readOn += Math.max(0, window.scrollY - lastTop); if (readOn > window.innerHeight * .9) { jumped = false; if (!lastSaved) { lookup = false; syncLookup(); } pendingScroll = !lookingUp(); } }
  lastTop = window.scrollY;
  if (!scheduled) { scheduled = true; requestAnimationFrame(updateProgress); }
}, { passive: true });
document.addEventListener('click', event => { if ((event.target as Element).closest?.('a[href^="#"]')) { jumped = true; readOn = 0; } }, { capture: true });
// To the end or the beginning in one leap: what lies between was not read.
document.addEventListener('keydown', event => { if ((/^(?:End|Home)$/.test(event.key) || (event.metaKey || event.ctrlKey) && /^Arrow(?:Down|Up)$/.test(event.key)) && !(event.target as Element).closest?.('input,textarea,select,[contenteditable]')) { jumped = true; readOn = 0; leapt = performance.now(); } }, { capture: true });
let handled = -1000, leapt = -1000;
for (const kind of ['wheel', 'touchmove', 'keydown'] as const) window.addEventListener(kind, event => { if (!(event instanceof KeyboardEvent) || event.key !== 'Enter' && event.key !== 'Tab') handled = performance.now(); }, { passive: true });
// Taken somewhere by a found word or a link to lines: that is a look, not reading.
window.addEventListener('asher:landed', () => { jumped = true; readOn = 0; leapt = performance.now(); });
/** Opening an article is remembered as well, even when nothing is read on. */
function visited() {
  if (!isMember() || !id || !/^[0-9a-f]{32}$/.test(id)) return;
  if (document.hidden) { document.addEventListener('visibilitychange', visited, { once: true }); return; }
  const at = Date.now();
  change(id, item(id)?.title || '', { at, seen: at });
  void flush();
}
if (isMember()) void join().then(inside => { if (inside) visited(); });
window.addEventListener('resize', updateProgress);
function flushProgress() {
  if (scheduled) updateProgress();
  clearTimeout(saveTimer);
  const waiting = pendingScroll;
  saveProgress();
  if (waiting && isMember()) void here();
}
window.addEventListener('pagehide', flushProgress);
document.addEventListener('visibilitychange', () => { if (document.hidden) flushProgress(); });
panel?.addEventListener('close', updateProgress);

function resumeReading() {
  if (!body || panel?.open || !lastSaved) return;
  resumeRequested = false;
  pendingScroll = false;
  lookup = false;
  syncLookup();
  resume.hidden = true;
  const top = body.getBoundingClientRect().top + window.scrollY;
  const distance = Math.max(1, body.offsetHeight - window.innerHeight + 100), spot = isMember() ? item(id) : undefined;
  // The very paragraph, when this place belongs to that progress; else the same share of the text.
  const exact = isSpot(spot) && Math.abs((spot.share || 0) * 100 - lastSaved) < 3;
  window.scrollTo({ top: exact ? topOf(body, spot) : top - 100 + distance * lastSaved / 100, behavior: 'instant' });
  resumeY = window.scrollY;
  toast(`已回到上次读到的 ${Math.round(lastSaved)}%`);
  updateProgress();
}
function syncCheckpoint() {
  if (pendingScroll) return;
  const entry = getState()[id];
  lastSaved = entry?.progress || 0;
  resume.hidden = !lastSaved || Boolean(entry?.read) || resumeY !== undefined;
  resume.textContent = `继续上次 ${Math.round(lastSaved)}% ↗`;
  syncLookup();
  if (resumeRequested && lastSaved && !location.hash && document.readyState === 'complete') {
    resumeReading();
  }
}
resume.addEventListener('click', resumeReading);
lookupBack.addEventListener('click', resumeReading);
lookupClose.addEventListener('click', () => { lookupDismissed = true; syncLookup(); });
lookupKeep.addEventListener('click', () => {
  lookup = false;
  updateProgress();
  // Chosen on purpose, so even the very top replaces the old place.
  lastSaved = progress;
  patchEntry(id, { progress });
  syncLookup();
  syncCheckpoint();
  toast(`已改为从 ${Math.round(lastSaved)}% 继续读。`);
});
// "定位原文" in the notes list moves the page for the same reason.
document.addEventListener('reading:lookup', () => {
  flushProgress();
  lookup = true;
  lookupDismissed = false;
  syncLookup();
});
// A new device may receive its first server checkpoint after the article loads.
document.addEventListener('reading:change', syncCheckpoint);
if (document.readyState !== 'complete') window.addEventListener('load', syncCheckpoint, { once: true });
// Defer one frame so the live reader has finished creating its overview and code layout.
requestAnimationFrame(() => { syncCheckpoint(); updateProgress(); });

}
initReader();
