/** Every public page: the appearance, the search over the page and the keys.
 * Without this file each of them is an ordinary link or simply absent. */
import { make } from '../reader-kit/dom';
import { wordWrap } from '../reader-kit/headline';
import { initCascade } from '../reader-kit/menu-cascade';
import { initMenu } from '../reader-kit/menu';
import { initFeel } from './feel';
import { openMenu } from './feel/layers';
import { isMember, onAccountChange } from '../reader-kit/owner';
import { beginAgain, initLeave } from '../reader-kit/leave';
import { keepPlace, returnToPlace } from './place';
import { initUncover } from '../reader-kit/uncover';
import { initGuest } from './guest';

const root = document.documentElement;
const one = <T extends HTMLElement>(what: string, within: ParentNode = document) => within.querySelector<T>(what);
const all = <T extends HTMLElement>(what: string, within: ParentNode = document) => [...within.querySelectorAll<T>(what)];

/* Appearance. theme.js has already applied the choice and keeps it. */
const tone = one<HTMLButtonElement>('[data-tone]');
const NEXT = { system: 'light', light: 'dark', dark: 'system' } as const, NAMES = { system: '跟随系统', light: '浅色', dark: '深色' } as const;
type Mode = keyof typeof NEXT;
const icon = (lines: string) => `<svg viewBox="0 0 24 24" class="ic" aria-hidden="true">${lines}</svg>`;
const ICONS: Record<Mode, string> = {
  system: icon('<circle cx="12" cy="12" r="8"/><path d="M12 4a8 8 0 0 1 0 16z" fill="currentColor"/>'),
  light: icon('<circle cx="12" cy="12" r="4"/><path d="M12 3v2M12 19v2M3 12h2M19 12h2M5.6 5.6 7 7M17 17l1.4 1.4M5.6 18.4 7 17M17 7l1.4-1.4"/>'),
  dark: icon('<path d="M19.5 14.5A8 8 0 0 1 9.5 4.5a8 8 0 1 0 10 10z"/>'),
};
const mode = () => (root.dataset.themeMode || 'system') as Mode;
const choose = (next: Mode) => document.dispatchEvent(new CustomEvent('asher:choose-theme', { detail: next }));
function sayTone() {
  // The bar of the browser takes the colour of the page.
  const dark = root.dataset.theme === 'dark', plain = document.body?.classList.contains('is-article');
  one('meta[name="theme-color"]')?.setAttribute('content', dark ? '#000000' : plain ? '#ffffff' : '#f2f2f7');
  if (!tone) return;
  tone.lastElementChild!.textContent = NAMES[mode()];
  tone.setAttribute('aria-label', `外观：${NAMES[mode()]}`);
}
tone?.setAttribute('aria-haspopup', 'menu');
tone?.addEventListener('click', () => openMenu(tone, '外观', (Object.keys(NAMES) as Mode[]).map((key) => ({ name: NAMES[key], icon: ICONS[key], chosen: key === mode(), choose: () => choose(key) }))));
new MutationObserver(sayTone).observe(root, { attributes: true, attributeFilter: ['data-theme', 'data-theme-mode'] });
sayTone();
document.addEventListener('DOMContentLoaded', sayTone);
initFeel();
const nav = one('.site-nav');
if (nav) { initMenu(nav.closest('header')!); initCascade(nav, '/blog/catalog/tree/menu/'); }
returnToPlace();
/* A link to a part that only members read leads to where the text ends. */
const toGate = () => { const gate = one('#more'); let id = ''; try { id = decodeURIComponent(location.hash.slice(1)); } catch { /* No heading is called that. */ }
  // The name of a paragraph is made of its words: once they are changed, nothing bears it.
  if (!gate && /^passage-/.test(id) && one('.prose') && !document.getElementById(id)) { one('.line-say')?.remove(); const say = make('div', 'line-say'), ok = make('button', '', '知道了'); say.setAttribute('role', 'status'); ok.type = 'button'; ok.addEventListener('click', () => say.remove()); say.append(make('p', '', '正文改过，链接指向的那一段找不到了。'), ok); document.body.append(say); }
  if (gate && /^(?:heading|passage|note)-/.test(id) && !document.getElementById(id)) gate.scrollIntoView({ behavior: 'instant' }); };
toGate(); addEventListener('hashchange', toGate);
initUncover();
initGuest();

for (const title of all('h1 .ph, .c-top h1, .card h3 .ph, .row-t .ph, .trail h2, .part > header h2')) wordWrap(title);

/** Up and down move through the results, and up from the first returns to the field. */
function arrows(field: HTMLElement, box: HTMLElement) {
  const go = (event: KeyboardEvent) => {
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
    const links = all('a', box);
    if (!links.length) return;
    event.preventDefault();
    const at = links.indexOf(document.activeElement as HTMLElement) + (event.key === 'ArrowDown' ? 1 : -1);
    (at < 0 ? field : links[Math.min(at, links.length - 1)]).focus();
  };
  field.addEventListener('keydown', go);
  box.addEventListener('keydown', go);
}

/* The search over the page. The rules and the results are the server's own. */
const HINT = matchMedia('(pointer: coarse)').matches ? '边输入边出结果。正文里的内容搜不到。' : '上下键选择，回车打开第一条，Esc 关闭。正文里的内容搜不到。';
let layer: HTMLDialogElement | undefined;
function search() {
  if (!layer) {
    const box = layer = make('dialog', 'find-box');
    box.setAttribute('aria-label', '搜索');
    const form = make('form', 'search'), label = make('label', '', '搜标题、标签、小节、知识点和路线'), row = make('div'), field = make('input'), go = make('button', '', '全部结果'), off = make('button', 'find-off', '取消');
    const say = make('p', 'layer-p', HINT), out = make('div', 'layer-out');
    field.id = label.htmlFor = 'find-q'; field.type = 'search'; field.name = 'q'; field.maxLength = 100; field.autocomplete = 'off'; field.spellcheck = false; field.placeholder = '例如 Service、RDMA 带宽、Go 037';
    say.setAttribute('role', 'status');
    form.action = '/blog/catalog/'; form.setAttribute('role', 'search');
    off.type = 'button'; off.addEventListener('click', () => box.close());
    row.append(field, off);
    const line = make('div', 'layer-line');
    line.append(say, go); form.append(label, row, line); box.append(form, out); document.body.append(box);
    arrows(field, out);
    let shown = '', timer = 0, request: AbortController | undefined, composing = false;
    const ask = async () => {
      const words = field.value.trim();
      request?.abort(); request = undefined;
      if (words === shown) return;
      if (!words) { shown = ''; out.replaceChildren(); say.textContent = HINT; return; }
      const mine = request = new AbortController(), late = setTimeout(() => mine.abort('late'), 6000);
      try {
        const response = await fetch(`/blog/catalog/?part=body&q=${encodeURIComponent(words)}`, { signal: mine.signal });
        if (mine !== request) return;
        if (response.status === 429) { say.textContent = '搜得有点快，稍等一分钟再试。'; return; }
        if (!response.ok) throw new Error(String(response.status));
        // Rendered by this site from published titles, escaped by its templates.
        out.innerHTML = await response.text();
        if (mine !== request) return;
        shown = words;
        const found = one('#cat-found', out);
        say.textContent = found?.textContent || ''; found?.remove();
      } catch { if (mine === request) { shown = '\n'; say.textContent = '搜索暂不可用，按回车到搜索页再试。'; } }
      finally { clearTimeout(late); }
    };
    // Waiting for a pause keeps a visitor well within the site's allowance.
    const soon = () => { clearTimeout(timer); timer = window.setTimeout(() => void ask(), 250); };
    field.addEventListener('compositionstart', () => { composing = true; });
    field.addEventListener('compositionend', () => { composing = false; soon(); });
    field.addEventListener('input', () => { if (!composing) soon(); });
    // The browser's own Escape would only empty the field.
    field.addEventListener('keydown', (event) => { if (event.key === 'Escape' && !event.isComposing) { event.preventDefault(); box.close(); } });
    form.addEventListener('submit', (event) => {
      // The first result, never one of the ways out that an empty answer offers.
      const first = one<HTMLAnchorElement>('.hits a', out);
      // Enter names the form's own button as well; only the focus tells the two apart.
      if (document.activeElement === field && first && shown === field.value.trim()) { event.preventDefault(); first.click(); }
    });
    box.addEventListener('click', (event) => { if (event.target === box) box.close(); });
    // On a phone the field stands right above the keyboard, wherever that ends.
    const view = window.visualViewport;
    const above = () => { if (view) box.style.setProperty('--keyboard', `${Math.max(0, innerHeight - view.height - view.offsetTop)}px`); };
    view?.addEventListener('resize', above);
    view?.addEventListener('scroll', above);
  }
  layer.showModal();
  one<HTMLInputElement>('input', layer)!.select();
}
for (const find of all('[data-find]')) find.addEventListener('click', (event) => {
  if (event.metaKey || event.ctrlKey || event.shiftKey) return;
  event.preventDefault(); search();
});

/* The keys, and the table that explains and can switch them off. */
const KEYS = [['/', '打开搜索'], ['s', '在打开的文章里查找'], ['c', '看全部主题'], ['j k', '下一节、上一节；工程现场是下一张、上一张'], ['[ ]', '上一篇、下一篇；列表是上一页、下一页'], ['t', '换外观：跟随系统、浅色、深色'], ['?', '打开这张表'], ['Esc', '关闭，回到原来的地方']];
const off = () => { try { return localStorage.getItem('asher-keys') === 'off'; } catch { return false; } };
let table: HTMLDialogElement | undefined;
function keys() {
  if (!table) {
    const box = table = make('dialog', 'keys'), title = make('h2', '', '按键'), list = make('dl'), label = make('label'), choice = make('input'), close = make('button', '', '关闭');
    title.id = 'keys-title'; box.setAttribute('aria-labelledby', title.id);
    for (const [names, what] of KEYS) { const row = make('div'), term = make('dt'); term.append(...names.split(' ').map((name) => make('kbd', '', name))); row.append(term, make('dd', '', what)); list.append(row); }
    choice.type = 'checkbox'; choice.className = 'switch'; choice.checked = !off();
    choice.addEventListener('change', () => { try { localStorage.setItem('asher-keys', choice.checked ? 'on' : 'off'); } catch { /* It holds for this page only. */ } });
    label.append(choice, ' 使用单键快捷键');
    close.type = 'button'; close.addEventListener('click', () => box.close());
    box.append(title, list, label, close);
    box.addEventListener('click', (event) => { if (event.target === box) box.close(); });
    document.body.append(box);
  }
  table.showModal();
}
all('[data-keys]').forEach((button) => button.addEventListener('click', keys));
/** The next heading below the reader's line, or the last one already passed. */
function step(way: 1 | -1) {
  const places = all('[data-step], .prose > h2').filter((node) => node.offsetParent), top = (node: Element) => node.getBoundingClientRect().top;
  const goal = way > 0 ? places.find((node) => top(node) > 160) : places.findLast((node) => top(node) < 50);
  if (!goal) return;
  if (!goal.hasAttribute('tabindex')) goal.tabIndex = -1;
  dispatchEvent(new CustomEvent('asher:landed')); goal.scrollIntoView(); goal.focus({ preventScroll: true });
}
addEventListener('keydown', (event) => {
  const at = document.activeElement;
  if (event.metaKey || event.ctrlKey || event.altKey || event.isComposing || off() || one('dialog[open]') || at?.matches('input, textarea, select, [contenteditable]')) return;
  const act = ({
    '/': one('[data-find]') && search, s: one('[data-look]') && (() => dispatchEvent(new CustomEvent('asher:look'))), c: nav && (() => location.assign('/blog/catalog/')), '?': keys, t: () => choose(NEXT[mode()]), j: () => step(1), k: () => step(-1),
    '[': () => one('.pager [rel="prev"], .pages [rel="prev"]')?.click(), ']': () => one('.pager [rel="next"], .pages [rel="next"]')?.click(),
  } as Record<string, (() => void) | null | undefined>)[event.key];
  if (act) { event.preventDefault(); act(); }
});

/* Whoever is signed in sees who that is, and the ways to and out of the
   account. The browser knows it from the signed-in pages; without that, or
   without this file, the link leads to the sign-in page. */
try {
  const enter = one<HTMLAnchorElement>('[data-enter]');
  if (enter && isMember()) {
    void import('./own/account').then(({ initAccount }) => initAccount(enter, all<HTMLAnchorElement>('.foot a[href^="/login/"]')));
    enter.lastElementChild!.textContent = '我的账号'; enter.href = '/account/';
  } else {
    // Signing in leads back to this page, and to the lines being read.
    const back = () => {
      if (location.pathname.startsWith('/blog/')) for (const link of all<HTMLAnchorElement>('a[href^="/login/"]')) link.href = `/login/?${link.search.includes('join=1') ? 'join=1&' : ''}next=${encodeURIComponent(location.pathname + location.search)}`;
      keepPlace();
    };
    for (const link of all<HTMLAnchorElement>('a[href^="/login/"]')) for (const kind of ['pointerdown', 'focus', 'click']) link.addEventListener(kind, back);
  }
} catch { /* It says 登录, which leads to the same place. */ }
/* Another account, or none, is signed in now: what this page shows of the one
   before is taken away at once, and the page begins again for the new one. */
const strip = () => {
  if (document.body.dataset.stripped !== undefined) return;
  document.body.dataset.stripped = '';
  dispatchEvent(new CustomEvent('asher:turn')); // words being written are put by for whoever wrote them
  for (const box of all<HTMLDialogElement>('dialog[open]')) box.close();
  for (const box of all('.notes-box, .import-box, .me-body > *, #continue > *, .r-resume, .r-saved, .r-tools, .snack, .pick-bar, .part-state, .ch-unread')) box.remove();
  if ('highlights' in CSS) CSS.highlights.clear();
  const enter = one<HTMLAnchorElement>('[data-enter]');
  if (enter) { enter.removeAttribute('title'); enter.removeAttribute('aria-label'); enter.lastElementChild!.textContent = '登录'; }
};
onAccountChange(() => { keepPlace(); void beginAgain(strip); });
// Its own flush reaches the account; what is kept for reading offline goes as well.
void import('../lib/offline-vault').catch(() => undefined);
initLeave({ send: () => import('./own/shelf').then(({ flush }) => flush()), strip, after: location.pathname + location.search });

/* What only one kind of page needs is fetched by that page. */
if (one('.plates')) void import('./front').then(({ initFront }) => initFront()).catch(() => { /* The drawing is links without it. */ });
if (one('#cat-body, [data-chapter]')) void import('./directory').then(({ initDirectory }) => initDirectory()).catch(() => { /* The fields are ordinary forms without it. */ });
const own = one('.r-tools');
if (own) void import('./own/article').then(({ initArticle }) => initArticle(own)).catch(() => { own.hidden = true; });
if (one('[data-route], [data-shelf]')) void import('./own/pages').then(({ initRoutes }) => initRoutes()).catch(() => { /* The links are there without the progress. */ });
const ahead = one('#continue'), me = one('#me'), stars = one('#graph');
if (ahead) void import('./own/pages').then(({ initContinue }) => initContinue(ahead)).catch(() => { /* It stays away. */ });
if (me) void import('./own/pages').then(({ initMe }) => initMe(me)).catch(() => { /* The chapters are links without it. */ });
if (stars) void import('./own/graph').then(({ initGraph }) => initGraph(stars)).catch(() => { /* The page says how else to find an article. */ });

const field = one('#field');
if (field) void import('./field').then(({ initField }) => initField(field)).catch(() => { /* The filters are links and a form without it. */ });
