import { getState, patchEntry, toast } from './shared';
import { performReadingReview } from './reading-sync';
import { initReadingTools } from './reading-tools';
import { enhanceContent } from './content-blocks';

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
const focus = document.getElementById('focus-toggle');
const exit = document.getElementById('exit-focus');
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

function syncRead() {
  const read = Boolean(getState()[id]?.read);
  mark?.setAttribute('aria-pressed', String(read));
  const label = mark?.querySelector('span'); if (label) label.textContent = read ? '已读 · 撤销' : '标为已读';
}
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
reviewToggle.className = 'reader-tool';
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
toolbar?.append(reviewToggle, reviewComplete);

function syncReview() {
  const review = getState()[id]?.review;
  const enabled = Boolean(review?.enabled);
  reviewToggle.setAttribute('aria-pressed', String(enabled));
  reviewToggleLabel.textContent = enabled ? '停止回顾' : '加入回顾';
  reviewComplete.hidden = !enabled;
  if (enabled && review?.dueAt) {
    reviewComplete.title = `下次回顾：${new Intl.DateTimeFormat('zh-CN', { dateStyle: 'medium' }).format(new Date(review.dueAt))}`;
  } else reviewComplete.removeAttribute('title');
}

reviewToggle.addEventListener('click', () => {
  const enabled = Boolean(getState()[id]?.review?.enabled);
  if (performReadingReview(id, enabled ? 'disable' : 'enable')) {
    toast(enabled ? '已停止这篇文章的定期回顾。' : '已加入回顾，第一次将在一天后到期。');
  }
});
reviewComplete.addEventListener('click', () => {
  if (performReadingReview(id, 'complete')) toast('已完成本次回顾，下一次日期已更新。');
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

document.querySelectorAll<HTMLPreElement>('.prose pre').forEach(pre => {
  if (pre.closest('.content-widget') || pre.querySelector('code.language-mermaid,code.language-chart')) return;
  const wrapper = document.createElement('div'); wrapper.className = 'code-container';
  pre.before(wrapper); wrapper.append(pre);
  const copy = document.createElement('button'); copy.className = 'code-copy'; copy.textContent = '复制代码'; copy.setAttribute('aria-label', '复制代码');
  const language = document.createElement('span'); language.className = 'code-language'; language.textContent = pre.dataset.language?.toUpperCase() || 'CODE';
  wrapper.append(language, copy);
  copy.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(pre.querySelector('code')?.textContent || '');
      copy.textContent = '已复制 ✓'; copy.setAttribute('aria-label', '已复制 ✓'); toast('代码已复制');
      setTimeout(() => { copy.textContent = '复制代码'; copy.setAttribute('aria-label', '复制代码'); }, 2000);
    }
    catch { const selection = window.getSelection(); const range = document.createRange(); range.selectNodeContents(pre); selection?.removeAllRanges(); selection?.addRange(range); toast('已选中代码，请按 Ctrl/Cmd+C 复制。'); }
  });
});
document.querySelectorAll<HTMLTableElement>('.prose table').forEach(table => {
  if (table.closest('.chart-data,.table-wrap')) return;
  const wrapper = document.createElement('div'); wrapper.className = 'table-wrap'; wrapper.tabIndex = 0; wrapper.setAttribute('role', 'region'); wrapper.setAttribute('aria-label', '文章表格，可左右滚动'); table.before(wrapper); wrapper.append(table);
});

function saveProgress() {
  if (!pendingScroll || !id) return;
  pendingScroll = false;
  // Looking at the cover or controls should not erase an existing checkpoint.
  if (progress === 0 || Math.abs(lastSaved - progress) < .4) return;
  lastSaved = progress; patchEntry(id, { progress });
}
function updateProgress() {
  scheduled = false;
  if (!body || panel?.open) return;
  const top = body.getBoundingClientRect().top + window.scrollY;
  const distance = Math.max(1, body.offsetHeight - window.innerHeight + 100);
  progress = Math.min(100, Math.max(0, (window.scrollY - top + 100) / distance * 100));
  if (bar) bar.style.width = `${progress}%`;
  if (percent) percent.textContent = `${Math.round(progress)}%`;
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
    pendingScroll = true;
  }
  if (!scheduled) { scheduled = true; requestAnimationFrame(updateProgress); }
}, { passive: true });
window.addEventListener('resize', updateProgress);
function flushProgress() {
  if (scheduled) updateProgress();
  clearTimeout(saveTimer);
  saveProgress();
}
window.addEventListener('pagehide', flushProgress);
document.addEventListener('visibilitychange', () => { if (document.hidden) flushProgress(); });
panel?.addEventListener('close', updateProgress);

function resumeReading() {
  if (!body || panel?.open || !lastSaved) return;
  resumeRequested = false;
  pendingScroll = false;
  resume.hidden = true;
  const top = body.getBoundingClientRect().top + window.scrollY;
  const distance = Math.max(1, body.offsetHeight - window.innerHeight + 100);
  window.scrollTo({ top: top - 100 + distance * lastSaved / 100, behavior: 'instant' });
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
  if (resumeRequested && lastSaved && !location.hash && document.readyState === 'complete') {
    resumeReading();
  }
}
resume.addEventListener('click', resumeReading);
// A new device may receive its first server checkpoint after the article loads.
document.addEventListener('reading:change', syncCheckpoint);
if (document.readyState !== 'complete') window.addEventListener('load', syncCheckpoint, { once: true });
// Defer one frame so the live reader has finished creating its overview and code layout.
requestAnimationFrame(() => { syncCheckpoint(); updateProgress(); });

}
initReader();
