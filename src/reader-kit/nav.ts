import { announce, control, make, overlayEntry } from './dom';

/** The directory tree beside an article, its panel on small windows, and the
 * directory page's search. Every link works before any of this runs. */
const STATE = 'asher-tree-v1';
const MARK = 'asherPanel';

const branches = new Map<string, Promise<DocumentFragment>>();
function branch(tree: HTMLElement, chapter: string): Promise<DocumentFragment> {
  let wanted = branches.get(chapter);
  if (!wanted) {
    wanted = fetch(`${tree.dataset.branch}${chapter}/`, { credentials: 'same-origin' }).then(async (response) => {
      if (!response.ok) throw new Error(String(response.status));
      const holder = document.createElement('template');
      holder.innerHTML = await response.text();
      return holder.content;
    });
    // A failed branch may be asked for again; the others are not affected.
    wanted.catch(() => branches.delete(chapter));
    branches.set(chapter, wanted);
  }
  return wanted;
}
const copyOf = async (tree: HTMLElement, chapter: string) => (await branch(tree, chapter)).cloneNode(true) as DocumentFragment;

function markCurrent(tree: HTMLElement, within: ParentNode) {
  const id = tree.dataset.current;
  if (!id) return;
  within.querySelectorAll<HTMLAnchorElement>(`.cat-leaves a[href*="/${id}/"]`).forEach((link) => link.setAttribute('aria-current', 'page'));
  within.querySelector(`li[data-section="${CSS.escape(tree.dataset.section || '')}"]`)?.classList.add('is-here');
}

async function open(tree: HTMLElement, item: HTMLElement, button: HTMLButtonElement, expanded: boolean) {
  const chapter = item.dataset.chapter || item.closest<HTMLElement>('[data-chapter]')!.dataset.chapter!;
  item.querySelector(':scope > .cat-failed')?.remove();
  const name = (button.getAttribute('aria-label') || '').replace(/^(?:展开|收起) /, '');
  const side = tree.closest<HTMLElement>('.cat-side'), top = (node: Element) => node.getBoundingClientRect().top;
  const show = () => {
    const list = item.querySelector<HTMLElement>(':scope > ol');
    if (list) list.hidden = !expanded;
    button.setAttribute('aria-expanded', String(expanded));
    button.setAttribute('aria-label', `${expanded ? '收起' : '展开'} ${name}`);
    remember(tree);
  };
  /* Rows that arrive late push the others down; the one in use stays where it is. */
  const steady = (change: () => void) => {
    const used = document.activeElement, was = used && side?.contains(used) ? top(used) : undefined;
    change();
    if (used && was !== undefined && document.activeElement === used) side!.scrollTop += top(used) - was;
  };
  if (expanded && !item.querySelector(':scope > ol:not([data-empty])')) {
    const slow = setTimeout(() => button.classList.add('is-waiting'), 300);
    try {
      const fresh = await copyOf(tree, chapter);
      steady(() => {
        if (item.dataset.section) {
          const leaves = fresh.querySelector(`li[data-section="${CSS.escape(item.dataset.section)}"] > .cat-leaves`);
          if (leaves) item.querySelector(':scope > ol')?.replaceWith(leaves);
        } else item.append(fresh);
        markCurrent(tree, item);
        ready(item);
        show();
      });
      return;
    } catch {
      item.append(make('p', 'cat-failed', '章节暂时无法加载，可以点名称打开章节页。'));
      return;
    } finally { clearTimeout(slow); button.classList.remove('is-waiting'); }
  }
  show();
}
const ready = (within: ParentNode) => within.querySelectorAll<HTMLButtonElement>('.cat-toggle[hidden]').forEach((button) => { button.hidden = false; });

interface Kept { revision?: string; open: string[]; closed: string[]; scroll: number }
function read(): Kept | undefined {
  try { return JSON.parse(sessionStorage.getItem(STATE) || 'null') || undefined; } catch { return undefined; }
}
function remember(tree: HTMLElement) {
  const keys = (state: string) => [...tree.querySelectorAll<HTMLElement>(`.cat-toggle[aria-expanded="${state}"]`)]
    .map((button) => { const item = button.closest<HTMLElement>('li')!; return item.dataset.section || item.dataset.chapter!; });
  const kept: Kept = { revision: tree.dataset.revision, open: keys('true'), closed: keys('false').filter((key) => key === tree.dataset.chapter || key === tree.dataset.section), scroll: tree.closest('.cat-side')?.scrollTop || 0 };
  try { sessionStorage.setItem(STATE, JSON.stringify(kept)); } catch { /* The tree still opens at the current article. */ }
}

/** Puts the current article in sight without moving the page itself. */
function locate(tree: HTMLElement) {
  const side = tree.closest<HTMLElement>('.cat-side');
  const row = tree.querySelector<HTMLElement>('.cat-leaves [aria-current]') || tree.querySelector<HTMLElement>('.is-here');
  if (!side || !row) return;
  const box = side.getBoundingClientRect(), at = row.getBoundingClientRect();
  // The button that opened the tree stays at the top of the column.
  if (at.top < box.top + 60 || at.bottom > box.bottom) side.scrollTop += at.top - box.top - box.height / 3;
}

const item = (tree: HTMLElement, key: string) =>
  tree.querySelector<HTMLElement>(key.includes('.') ? `li[data-section="${CSS.escape(key)}"]` : `li[data-chapter="${CSS.escape(key)}"]`);
async function restore(tree: HTMLElement) {
  const kept = read();
  // Chapters first: their sections do not exist before the branch arrives.
  for (const key of [...(kept?.open || [])].sort((a, b) => a.length - b.length)) {
    const place = item(tree, key);
    const button = place?.querySelector<HTMLButtonElement>(':scope > .cat-row > .cat-toggle');
    if (place && button?.getAttribute('aria-expanded') === 'false') await open(tree, place, button, true);
  }
  const side = tree.closest<HTMLElement>('.cat-side');
  if (side && kept) side.scrollTop = kept.scroll;
  locate(tree);
}

export function initTree(tree: HTMLElement) {
  if (tree.dataset.ready) return;
  tree.dataset.ready = 'true';
  ready(tree);
  tree.addEventListener('click', (event) => {
    const button = (event.target as Element).closest<HTMLButtonElement>('.cat-toggle');
    if (button) void open(tree, button.closest('li')!, button, button.getAttribute('aria-expanded') !== 'true');
  });
  const side = tree.closest<HTMLElement>('.cat-side');
  if (tree.dataset.current && side) {
    const local = tree.classList.contains('is-local');
    const all = control('展开全部章节', 'cat-locate', () => {
      const whole = tree.classList.toggle('is-local');
      all.textContent = whole ? '展开全部章节' : '只看本节';
      if (!whole) void restore(tree); else side.scrollTop = 0;
    });
    const pin = make('div', 'cat-pin'); pin.append(all);
    if (local) tree.before(pin);
  }
  let queued = 0;
  const passed = () => side?.classList.toggle('is-scrolled', side.scrollTop > 2);
  side?.addEventListener('scroll', () => { passed(); clearTimeout(queued); queued = window.setTimeout(() => remember(tree), 200); }, { passive: true });
  if (!tree.classList.contains('is-local')) void restore(tree);
}

/** The same directory one level at a time, for windows without a side column. */
export function initPanel(tree: HTMLElement, opener: HTMLAnchorElement) {
  const box = make('dialog', 'cat-panel');
  const title = make('h2', 'cat-panel-title');
  title.id = 'cat-panel-title';
  title.tabIndex = -1;
  box.setAttribute('aria-labelledby', title.id);
  const up = control('← 上一层', 'cat-panel-up', () => void climb());
  const close = control('关闭', 'cat-panel-close', () => box.close());
  const bar = make('header', 'cat-panel-bar');
  bar.append(up, title, close);
  const search = make('form', 'cat-search');
  search.action = tree.dataset.catalog!;
  search.setAttribute('role', 'search');
  const field = make('input');
  field.type = 'search'; field.name = 'q'; field.placeholder = '搜标题、知识点或课号'; field.maxLength = 100;
  field.setAttribute('aria-label', '搜索目录');
  const go = make('button', 'cat-go', '搜索'); go.type = 'submit';
  search.append(field, go);
  const list = make('div', 'cat-panel-list');
  box.append(bar, search, list);
  let chapter = '', section = '', turn = 0;
  let leave: (() => void) | undefined;
  const row = (label: string, note: string, action: () => void, here: boolean) => {
    const button = control('', 'cat-panel-row', action);
    button.append(make('span', '', label));
    if (note) button.append(make('small', '', note));
    if (here) { button.classList.add('is-here'); button.append(make('em', '', '当前')); }
    return button;
  };
  async function show(nextChapter: string, nextSection: string, focus = true) {
    chapter = nextChapter; section = nextSection;
    const mine = ++turn;
    up.hidden = !chapter;
    list.replaceChildren();
    if (!chapter) {
      title.textContent = '全部章节';
      tree.querySelectorAll<HTMLElement>('.cat-field').forEach((name) => {
        list.append(make('p', 'cat-field', name.textContent || ''));
        name.nextElementSibling?.querySelectorAll<HTMLElement>(':scope > li').forEach((entry) => {
          const key = entry.dataset.chapter!;
          list.append(row(entry.querySelector('.cat-row > a')!.textContent!.replace(key, `${key} `), '', () => void show(key, ''), key === tree.dataset.chapter));
        });
      });
    } else {
      const head = item(tree, chapter)?.querySelector<HTMLAnchorElement>('.cat-row > a');
      title.textContent = section || `${head?.textContent?.replace(chapter, `${chapter} `)}`;
      list.append(make('p', 'cat-size', '正在读取…'));
      try {
        const fresh = await copyOf(tree, chapter);
        if (mine !== turn) return;
        markCurrent(tree, fresh);
        list.replaceChildren();
        if (!section) {
          if (head) { const all = make('a', 'cat-panel-link', '打开这一章的完整页面'); all.href = head.href; list.append(all); }
          fresh.querySelectorAll<HTMLElement>('li[data-section]').forEach((entry) => {
            const key = entry.dataset.section!;
            const name = entry.querySelector('.cat-row > a')!.textContent!.replace(key, `${key} `);
            list.append(row(name, `${entry.querySelectorAll('.cat-leaves > li').length} 篇`, () => void show(chapter, key), key === tree.dataset.section));
          });
        } else {
          const entry = fresh.querySelector<HTMLElement>(`li[data-section="${CSS.escape(section)}"]`);
          const name = entry?.querySelector<HTMLAnchorElement>('.cat-row > a');
          title.textContent = name?.textContent?.replace(section, `${section} `) || section;
          if (name) { const all = make('a', 'cat-panel-link', '看本节说明和直达段落'); all.href = name.getAttribute('href')!; list.append(all); }
          entry?.querySelectorAll<HTMLAnchorElement>('.cat-leaves a').forEach((link) => { link.className = 'cat-panel-link is-article'; link.removeAttribute('title'); list.append(link); });
        }
      } catch {
        if (mine !== turn) return;
        const page = make('a', 'cat-panel-link', '打开章节页面'); page.href = head?.href || tree.dataset.catalog!;
        list.replaceChildren(make('p', 'cat-size', '章节暂时无法加载。'), control('重试', 'cat-panel-row', () => void show(chapter, section)), page);
      }
    }
    const here = list.querySelector<HTMLElement>('[aria-current], .is-here');
    here?.scrollIntoView({ block: 'center' });
    note();
    if (focus) title.focus({ preventScroll: true });
  }
  // The row the reader sees, kept in the middle when the window turns.
  let seen: Element | undefined;
  const note = () => {
    const box = list.getBoundingClientRect(), inside = (row: Element) => { const at = row.getBoundingClientRect(); return at.bottom > box.top + 4 && at.top < box.bottom - 4; };
    const here = list.querySelector('[aria-current], .is-here');
    seen = here && inside(here) ? here : [...list.children].find(inside);
  };
  let turning = 0;
  list.addEventListener('scroll', () => { if (!turning) note(); }, { passive: true });
  addEventListener('resize', () => {
    if (!box.open) return;
    clearTimeout(turning);
    turning = window.setTimeout(() => { turning = 0; }, 200);
    requestAnimationFrame(() => seen?.scrollIntoView({ block: 'center' }));
  });
  const climb = () => (section ? show(chapter, '') : show('', ''));
  box.addEventListener('click', (event) => {
    if (event.target === box) { box.close(); return; }
    const link = (event.target as Element).closest('a');
    if (!link || event.metaKey || event.ctrlKey || event.shiftKey) return;
    event.preventDefault();
    if (link.getAttribute('aria-current')) { box.close(); return; }
    // The panel's own entry becomes the new page, so going back meets no empty layer.
    location.replace(link.href);
  });
  search.addEventListener('submit', (event) => {
    event.preventDefault();
    const words = field.value.trim();
    if (words) location.replace(`${search.action}${search.action.includes('?') ? '&' : '?'}q=${encodeURIComponent(words)}`);
  });
  box.addEventListener('close', () => {
    document.documentElement.classList.remove('viewer-open');
    leave?.(); leave = undefined;
    if (opener.isConnected) opener.focus({ preventScroll: true });
  });
  window.addEventListener('popstate', () => { if (box.open && !history.state?.[MARK]) box.close(); });
  // A window grown wide enough shows the side column instead.
  addEventListener('resize', () => { if (box.open && opener.isConnected && !opener.offsetParent) box.close(); });
  opener.setAttribute('role', 'button');
  opener.setAttribute('aria-haspopup', 'dialog');
  opener.addEventListener('keydown', (event) => { if (event.key === ' ') { event.preventDefault(); opener.click(); } });
  opener.addEventListener('click', (event) => {
    if (event.metaKey || event.ctrlKey || event.shiftKey) return;
    event.preventDefault();
    if (!box.isConnected) document.body.append(box);
    leave = overlayEntry(MARK);
    document.documentElement.classList.add('viewer-open');
    box.showModal();
    void show(tree.dataset.chapter || '', tree.dataset.section || '');
  });
}

/** Results while typing. Only a submitted search becomes an address. */
export function initSearch(page: HTMLElement, address: (search: string) => string, body: (search: string, signal: AbortSignal) => Promise<string>) {
  const form = page.querySelector<HTMLFormElement>('.cat-head .cat-search');
  const field = form?.querySelector<HTMLInputElement>('input');
  const target = page.querySelector<HTMLElement>('#cat-body');
  if (!form || !field || !target || form.dataset.ready) return;
  form.dataset.ready = 'true';
  // The view a search began in comes back when its field is emptied.
  const view = new URLSearchParams(location.search).get('view') || '';
  const asks = (words: string) => { const params = new URLSearchParams(); if (view) params.set('view', view); if (words) params.set('q', words); return params.size ? `?${params}` : ''; };
  let first = target.innerHTML, asked = field.value.trim();
  let shown = asked, timer = 0, composing = false;
  let request: AbortController | undefined;
  // A search that was opened by its address is over once its field is empty.
  const over = () => {
    asked = ''; first = target.innerHTML;
    history.replaceState(history.state, '', address(asks('')));
    document.title = document.title.slice(Math.max(0, document.title.indexOf('技术目录', document.title.startsWith('搜索') ? 3 : 0)));
    [...page.querySelectorAll<HTMLAnchorElement>('.cat-modes a')].find((link) => (new URL(link.href).searchParams.get('view') || '') === view)?.setAttribute('aria-current', 'page');
  };
  const run = async () => {
    const words = field.value.trim();
    // Also when nothing is left to ask: an answer still on its way would replace what is shown.
    request?.abort(); request = undefined;
    if (words === shown) return;
    if (words === asked) { target.innerHTML = first; shown = words; return; }
    const mine = request = new AbortController();
    const late = setTimeout(() => mine.abort('late'), 5000);
    try {
      const html = await body(asks(words), mine.signal);
      if (mine !== request) return;
      target.innerHTML = html;
      shown = words;
      if (!words) over();
      announce(target.querySelector('#cat-found')?.textContent || '搜索已清空');
    } catch {
      if (mine !== request) return;
      const problem = make('p', 'cat-lead', '搜索暂不可用。');
      problem.setAttribute('role', 'status');
      target.replaceChildren(problem, control('重试', 'cat-start', () => { shown = '\n'; void run(); }));
    } finally { clearTimeout(late); }
  };
  const soon = () => { clearTimeout(timer); timer = window.setTimeout(() => void run(), 200); };
  field.addEventListener('compositionstart', () => { composing = true; });
  field.addEventListener('compositionend', () => { composing = false; soon(); });
  field.addEventListener('input', () => { if (!composing) soon(); });
  form.addEventListener('submit', (event) => { if (composing) event.preventDefault(); });
  // Narrowing, ordering and asking for more change the results in place. The
  // address says what is shown, so going back and sharing find the same.
  target.addEventListener('click', (event) => {
    const link = (event.target as Element).closest<HTMLAnchorElement>('[data-narrow]');
    if (!link || event.metaKey || event.ctrlKey || event.shiftKey) return;
    event.preventDefault();
    const { search } = new URL(link.href), from = Number(link.dataset.from || -1), group = link.closest('nav')?.getAttribute('aria-label');
    request?.abort();
    const mine = request = new AbortController();
    void body(search, mine.signal).then((html) => {
      if (mine !== request) return;
      target.innerHTML = html;
      first = html; asked = shown = field.value.trim();
      history.replaceState(history.state, '', address(search));
      const next = from >= 0 ? target.querySelectorAll<HTMLElement>('.cat-list.is-texts > li > a')[from] : [...target.querySelectorAll('nav')].find((nav) => nav.getAttribute('aria-label') === group)?.querySelector<HTMLElement>('[aria-current]');
      next?.focus({ preventScroll: true });
      announce(target.querySelector('.more-hits span')?.textContent || target.querySelector('#cat-found')?.textContent || '');
    }).catch(() => { if (mine === request) location.assign(link.href); });
  });
  // Coming back from a result finds the same words and the same row again.
  target.addEventListener('click', (event) => {
    if ((event.target as Element).closest('a:not([data-narrow])') && shown !== asked && shown.trim()) history.replaceState(history.state, '', address(asks(shown)));
  }, { capture: true });
}

/** Leaving a route changes the links around the text, not the place in it. */
export function initLeaving(read: (href: string) => Promise<ParentNode>, renewed: () => void) {
  document.addEventListener('click', (event) => {
    const link = (event.target as Element).closest<HTMLAnchorElement>('[data-leave-trail]');
    if (!link || event.metaKey || event.ctrlKey || event.shiftKey) return;
    event.preventDefault();
    void read(link.href).then((page) => {
      const text = document.querySelector('#article-body, .article .prose');
      const top = text?.getBoundingClientRect().top;
      for (const part of ['.place', '.pager']) {
        const now = document.querySelector(part), next = page.querySelector(part);
        if (now && next) now.replaceWith(next);
      }
      history.replaceState(history.state, '', link.pathname + location.hash);
      announce('已退出路线，按本章顺序阅读');
      renewed();
      document.querySelector<HTMLElement>('.pager a')?.focus({ preventScroll: true });
      // The route's own line above the text is gone; the text itself stays put.
      requestAnimationFrame(() => {
        const moved = text && top !== undefined ? text.getBoundingClientRect().top - top : 0;
        if (Math.abs(moved) > 1) scrollBy({ top: moved, behavior: 'instant' });
      });
    }).catch(() => location.assign(link.href));
  });
}

/** An address with the wrong step of a route, or with no route at all, is put
 * right, so that a copied link says what the page shows. */
function keepStep() {
  const params = new URLSearchParams(location.search), step = document.querySelector<HTMLElement>('.on-trail')?.dataset.step;
  if (!params.has('trail') && !params.has('step')) return;
  if (step) params.set('step', step); else { params.delete('trail'); params.delete('step'); }
  const search = params.size ? `?${params}` : '';
  if (search !== location.search) history.replaceState(history.state, '', location.pathname + search + location.hash);
}

/** A link to the article alone, and one that keeps the route being followed. */
export function initSharing(pager: HTMLElement) {
  if (pager.querySelector('.pager-share')) return;
  keepStep();
  const row = make('p', 'pager-share'), plain = make('code', 'line-address');
  plain.hidden = true;
  let done = () => { /* Nothing was copied yet. */ };
  const share = (label: string, what: string, address: () => string) => {
    const button: HTMLButtonElement = control(label, 'cat-start', () => {
      const link = address();
      void navigator.clipboard.writeText(link).then(() => {
        plain.hidden = true;
        // Only the last copy is what the clipboard holds.
        done();
        button.textContent = `已复制${what} ✓`; announce(`已复制${what}`);
        const timer = setTimeout(() => done(), 2000);
        done = () => { clearTimeout(timer); button.textContent = label; };
      }).catch(() => {
        // The address bar may say another part, so the link itself is shown and chosen.
        done();
        plain.textContent = link; plain.hidden = false;
        getSelection()?.selectAllChildren(plain);
        button.textContent = '请手动复制'; announce(`未能自动复制。${what}已选中，请按 Ctrl 或 Cmd + C。`);
        const timer = setTimeout(() => done(), 4000);
        done = () => { clearTimeout(timer); button.textContent = label; };
      });
    });
    return button;
  };
  const clean = () => (document.querySelector<HTMLLinkElement>('link[rel="canonical"]')?.href || location.origin + location.pathname);
  const route = Boolean(new URLSearchParams(location.search).get('trail') && document.querySelector('.on-trail'));
  row.append(share('复制文章链接', '文章链接', clean));
  if (route) row.append(share('分享当前路线', '路线链接', () => location.origin + location.pathname + location.search));
  // The part is the one the contents mark at this moment, never an address left
  // behind by an earlier click. The button names it, so nobody has to guess.
  const base = () => (route ? location.origin + location.pathname + location.search : clean());
  const marked = () => document.querySelector<HTMLAnchorElement>('.toc a[aria-current], .toc-sidebar nav a.active')?.getAttribute('href') || '';
  // A short article has no contents: then the last heading above the middle of the window.
  const above = () => { const head = [...document.querySelectorAll<HTMLElement>('.prose :is(h2, h3)[id]')].filter((node) => !node.closest('.gate')).findLast((node) => node.getBoundingClientRect().top < innerHeight * 0.45); return head ? `#${encodeURIComponent(head.id)}` : ''; };
  // Above the first heading only an address the reader has opened can name a part.
  const opened = () => { const part = location.hash && document.getElementById(decodeURIComponent(location.hash.slice(1))); return part && !part.closest('.gate') ? location.hash : ''; };
  const now = () => marked() || above() || opened();
  const button = share('分享当前段落', '段落链接', () => base() + now());
  const which = make('span', 'share-part');
  const named = () => {
    const part = now(), name = part ? document.getElementById(decodeURIComponent(part.slice(1)))?.textContent?.trim() || '' : '';
    button.hidden = which.hidden = !part;
    if (which.textContent !== name) which.textContent = name;
  };
  named(); addEventListener('scroll', () => requestAnimationFrame(() => requestAnimationFrame(named)), { passive: true }); addEventListener('hashchange', named);
  row.append(button, which, plain);
  pager.append(row);
}
