import { announce, control, make } from '../../reader-kit/dom';
import { createQuoteResolver, createQuoteSelector } from '../../lib/annotations';
import { enough, goTo, goToSpot, landed, progressOf, spotOf, watchReading, type Spot } from '../../reader-kit/spot';
import { holdNote, pageOwner, turned } from '../../reader-kit/owner';
import { chooser, merging, when } from './clash';
import { bringBack, change, dropNote, flush, here, isMember, item, join, joinNotes, notes, push, role, saveNote, state, tell, type Item, type Note } from './shelf';
import { snack } from './snack';

/** What a reader does with an article: keep it, tick it, mark a sentence, set
 * the type, and come back to where the reading stopped. */
const TYPE = 'asher-public-type-v1';
interface Type { size: number; line: number; wide: number; }
const USUAL: Type = { size: 17, line: 1.85, wide: 38 };
const CHOICES: { key: keyof Type; name: string; values: [number, string][] }[] = [
  { key: 'size', name: '字号', values: [[16, '小'], [17, '标准'], [19, '大'], [21, '特大']] },
  { key: 'line', name: '行距', values: [[1.65, '紧'], [1.85, '标准'], [2.1, '松']] },
  { key: 'wide', name: '每行', values: [[32, '短'], [38, '标准'], [44, '长']] },
];
function chosen(): Type {
  try {
    const kept = JSON.parse(localStorage.getItem(TYPE) || '{}');
    return Object.fromEntries(CHOICES.map(({ key, values }) => [key, values.some(([value]) => value === kept[key]) ? kept[key] : USUAL[key]])) as unknown as Type;
  } catch { return USUAL; }
}
function apply(type: Type) {
  const style = document.documentElement.style;
  for (const [name, value, usual] of [['--type-size', `max(12px, ${type.size / 16}rem)`, type.size === USUAL.size], ['--line-height', String(type.line), type.line === USUAL.line], ['--chars', String(type.wide), type.wide === USUAL.wide]] as const)
    if (usual) style.removeProperty(name); else style.setProperty(name, value);
}

function typeSheet(): HTMLDialogElement {
  const box = make('dialog', 'type-box'), title = make('h2', '', '阅读设置'), top = make('div', 'box-top');
  title.id = 'type-title'; box.setAttribute('aria-labelledby', title.id);
  top.append(title, control('完成', '', () => box.close()));
  box.append(top);
  const now = chosen();
  for (const { key, name, values } of CHOICES) {
    const row = make('div', 'type-row'), label = make('span', '', name), group = make('div', 'type-seg');
    label.id = `type-${key}`; group.setAttribute('role', 'group'); group.setAttribute('aria-labelledby', label.id);
    const buttons = values.map(([value, text]) => {
      const button: HTMLButtonElement = control(text, '', () => {
        now[key] = value; apply(now);
        try { localStorage.setItem(TYPE, JSON.stringify(now)); } catch { /* It holds for this page. */ }
        buttons.forEach((one, at) => one.setAttribute('aria-pressed', String(values[at][0] === value)));
      });
      button.setAttribute('aria-pressed', String(now[key] === value));
      return button;
    });
    group.append(...buttons); row.append(label, group); box.append(row);
  }
  box.append(make('p', 'box-note', '只改这台设备上的正文。外观的深浅在右上角。'));
  box.addEventListener('click', (event) => { if (event.target === box) box.close(); });
  document.body.append(box);
  return box;
}

/** The text of the article as one string, and the way back from a place in it. */
function project(body: HTMLElement) {
  const walk = document.createTreeWalker(body, NodeFilter.SHOW_TEXT, (node) => (node.parentElement!.closest('button, [data-reader-tools], [aria-hidden="true"], .reader-live, script, style') ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT));
  const parts: { node: Text; from: number }[] = [];
  let text = '';
  for (let node = walk.nextNode() as Text | null; node; node = walk.nextNode() as Text | null) { parts.push({ node, from: text.length }); text += node.data; }
  const at = (place: number, end = false) => {
    const part = parts.findLast(({ from }) => (end ? from < place : from <= place)) || parts[0];
    return [part.node, Math.min(place - part.from, part.node.length)] as const;
  };
  const place = (node: Node, offset: number) => {
    const range = document.createRange();
    let sum = 0;
    for (const part of parts) {
      if (part.node === node) return part.from + offset;
      range.selectNode(part.node);
      if (range.comparePoint(node, offset) < 0) return part.from;
      sum = part.from + part.node.length;
    }
    return sum;
  };
  return { text, range(start: number, end: number) { const range = document.createRange(); range.setStart(...at(start)); range.setEnd(...at(end, true)); return range; }, place };
}

export function initArticle(bar: HTMLElement) {
  apply(chosen());
  // What a visitor has read is counted of the whole text, not of the part that is shown.
  const cut = bar.dataset.cut === undefined ? undefined : Number(bar.dataset.cut) || 0, share = cut === undefined ? 1 : cut / 100;
  const key = bar.dataset.article!, body = document.querySelector<HTMLElement>('.prose')!, title = document.querySelector('h1')!.textContent!.trim();
  const one = (what: string) => bar.querySelector<HTMLButtonElement>(what)!, save = one('[data-save]'), read = one('[data-read]'), noted = one('[data-notes]');
  const show = () => {
    const now = item(key);
    save.setAttribute('aria-pressed', String(Boolean(now?.saved))); save.lastElementChild!.textContent = now?.saved ? '已收藏' : '收藏';
    read.setAttribute('aria-pressed', String(Boolean(now?.read))); read.lastElementChild!.textContent = now?.read ? '已读' : '标为已读';
    const count = notes(key).length;
    noted.lastElementChild!.textContent = count ? `批注 ${count}` : '批注';
    // A sentence can be marked only where words can be chosen.
    noted.hidden = !isMember() && !count;
  };
  const member = isMember(), asked = new URLSearchParams(location.search), route = { trail: asked.get('trail') || undefined, by: asked.get('step') || undefined };
  let before = item(key);
  if (cut !== undefined && before && !before.read && before.progress > cut) before = change(key, title, { progress: cut });
  // The account may know a later place, from another device: it is asked first.
  // A page that begins again by itself, after somebody has signed out or in elsewhere,
  // was opened by whoever was here before. It counts once the present reader does something.
  const entry = (performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming | undefined)?.type;
  let counted = false;
  const visit = () => {
    if (counted) return;
    // Opened in a tab behind this one: it counts once somebody looks at it.
    if (document.hidden) { document.addEventListener('visibilitychange', visit, { once: true }); return; }
    counted = true;
    const at = Date.now();
    change(key, title, { at, cut, ...(member ? { seen: at } : route.trail ? route : {}) });
    if (member) void flush();
  };
  if (!member && entry !== 'reload') visit();
  show();
  addEventListener('asher:shelf', show);
  save.addEventListener('click', () => { const on = !item(key)?.saved; change(key, title, { saved: on ? Date.now() : undefined }); void tell(key, { bookmarked: on }); announce(on ? '已收藏，在「我的」里' : '已取消收藏'); });
  read.addEventListener('click', () => { const on = !item(key)?.read; change(key, title, on ? { read: Date.now(), progress: 100, ...(isMember() ? {} : { step: 0, due: undefined }) } : { read: undefined }); void tell(key, on ? { read: on, progress: 100 } : { read: on }); announce(!on ? '已改回没读过' : isMember() ? '已标为读过' : '已标为读过，过几天会提醒你再看一眼'); });
  let type: HTMLDialogElement | undefined;
  one('[data-type]').addEventListener('click', () => (type ||= typeSheet()).showModal());
  if (isMember()) { const desk = bar.querySelector<HTMLAnchorElement>('[data-desk]')!; desk.href = `/articles/${key}/`; desk.title = '复习卡、批注整理和专题在那里'; void join().then((inside) => { desk.hidden = !inside; if (inside && role !== 'reader') { const edit = bar.querySelector<HTMLAnchorElement>('[data-edit]')!; edit.href = `/manage/?id=${key}`; edit.hidden = false; } }); }

  /* Whether it has reached the account. */
  const told = make('p', 'r-saved'), words = make('span'), retry = control('再试一次', '', () => void push());
  told.setAttribute('role', 'status'); told.hidden = true; told.append(words, retry); bar.append(told);
  const sayState = () => {
    const { saving, left } = state(), offline = navigator.onLine === false;
    told.hidden = !isMember() || saving === 'none'; told.dataset.state = saving;
    words.textContent = { none: '', sending: '正在存到账号…', saved: '已存到账号', waiting: `断网了，${left} 项先存在这个浏览器里，联网后自动补存`, failed: `有 ${left} 项还没存到账号，会自动再试`, clash: '有批注和另一台设备对不上，请打开批注选一个版本' }[saving];
    retry.hidden = saving !== 'failed' || offline;
  };
  addEventListener('asher:saving', sayState); addEventListener('asher:shelf', sayState);

  /* Where the reading stopped. A place is taken only from what the reader does:
     being brought to one, or resizing the window, moves nothing on. */
  const wanted = asked.get('resume') === '1' && !location.hash, wantedNote = /^#note-([0-9a-f-]{8,40})$/.exec(location.hash)?.[1];
  if (wanted) { asked.delete('resume'); history.replaceState(history.state, '', location.pathname + (asked.size ? `?${asked}` : '')); }
  let timer = 0, most = before?.progress || 0, sent = most, last = 0, moved = false, far = 0, wayback: HTMLButtonElement | undefined;
  const known = (one: Item): Spot => (one.mark || one.slug || one.share ? one : { share: one.progress / 100 });
  const goOn = () => {
    wayback?.remove(); wayback = undefined;
    if (!before || (before.read || before.progress < 3) && !before.mark && !before.slug || moved) return;
    if (wanted) { goToSpot(body, known(before)); return; }
    if (before.read || before.progress >= 95 || location.hash) return;
    const button = wayback = make('button', 'r-resume'), spot = known(before);
    button.type = 'button';
    button.append(make('span', '', `上次读到 ${before.progress}%`), make('b', '', before.part || '继续读'));
    button.addEventListener('click', () => { button.remove(); goToSpot(body, spot); body.tabIndex = -1; body.focus({ preventScroll: true }); });
    bar.append(button);
  };
  goOn();
  if (member) void join().then(() => {
    if (moved) return;
    const newer = item(key);
    if (newer && (newer.pt || 0) !== (before?.pt || 0) || !before) { before = newer; most = sent = newer?.progress || 0; goOn(); }
    if (entry !== 'reload') visit();
  });
  const measure = () => {
    timer = 0;
    if (scrollY < 200 || far < enough()) return;
    moved = true;
    most = Math.max(most, Math.round(progressOf(body) * share));
    const spot = spotOf(body);
    change(key, title, { at: Date.now(), pt: Date.now(), progress: most, ...spot, ...(spot.share ? { share: Math.round(spot.share * share * 1000) / 1000 } : {}), ...route });
    if (most - sent >= 10 || most > 97 && sent <= 97) { sent = most; void tell(key, { progress: most }); } else if (Date.now() - last > 10000) { last = Date.now(); void here(); }
  };
  watchReading((travelled) => { far = travelled; if (travelled >= enough()) visit(); timer ||= window.setTimeout(measure, 700); }, Boolean(location.hash));
  addEventListener('pagehide', () => { if (timer) { clearTimeout(timer); measure(); } if (moved) { if (most > sent) void tell(key, { progress: most }); else void here(); } });

  /* Marked sentences. They are drawn over the text, which itself is not touched. */
  const paint = 'highlights' in CSS && typeof Highlight === 'function';
  let found: { note: Note; range?: Range }[] = [];
  const draw = () => {
    const text = project(body), resolve = createQuoteResolver(text.text);
    found = notes(key).map((note) => { const at = resolve(note.quote); return { note, range: at.state === 'matched' ? text.range(at.start, at.end) : undefined }; });
    if (paint) CSS.highlights.set('note', new Highlight(...found.flatMap(({ range }) => (range ? [range] : []))));
  };
  setTimeout(draw, 600);
  addEventListener('asher:shelf', () => { draw(); if (list?.open) fill(); });
  /** Brings a marked sentence into the middle and lights it for a moment. */
  const showNote = (id: string, tries = 6) => {
    const one = found.find(({ note }) => note.id === id);
    if (!one && tries) { setTimeout(() => showNote(id, tries - 1), 500); return; }
    if (one?.note.clash) { openNotes(id); return; }
    if (!one?.range) { announce(one ? '原文改过，找不到这句了，批注还在' : '这条批注已经不在了'); if (one) openNotes(id); return; }
    const { range } = one;
    landed();
    goTo(() => { const box = range.getBoundingClientRect(); return scrollY + box.top - (innerHeight - Math.min(box.height, innerHeight / 2)) / 2; });
    if (paint) { CSS.highlights.set('note-now', new Highlight(range)); setTimeout(() => CSS.highlights.delete('note-now'), 2600); }
  };
  void joinNotes(key).then(() => { draw(); if (wantedNote) showNote(wantedNote); });

  /* Writing. What is written is stored by itself, a moment after the hands rest and
     before the page goes; nothing has to be pressed. It is stored for whoever this
     page was opened for: if that is no longer who is signed in, it waits for them. */
  interface Writer { now: () => Note | undefined; last: () => Note; commit: () => void; say: () => void }
  const writers = new Map<HTMLTextAreaElement, Writer>(), whose = pageOwner(), commitAll = () => writers.forEach((one) => one.commit());
  const writer = (note: Note, field: HTMLTextAreaElement, saved: HTMLElement): Writer => {
    let id = note.id, last = note, seen = { remote: note.remote, body: note.body }, wrote = note.body, timer = 0;
    const now = () => { const all = notes(key), one = all.find((other) => other.id === id) || all.find((other) => other.quote.exact === note.quote.exact && other.quote.prefix === note.quote.prefix); if (one) { id = one.id; last = one; } return one; };
    const fresh = () => field.value !== field.defaultValue;
    const say = () => {
      const one = now(), { saving } = state(), waits = Boolean(one && isMember() && (one.wait || !one.remote));
      // Changed on another device while nothing was being written here: the new words simply stand here.
      if (one && !fresh() && one.body !== wrote && one.body !== field.value.trim()) { field.value = field.defaultValue = one.body; wrote = one.body; }
      if (one && !fresh()) seen = { remote: one.remote, body: one.body };
      saved.textContent = fresh() ? '还没保存' : !isMember() ? '已存在这个浏览器里' : !waits ? '已存到账号' : navigator.onLine === false ? '断网了，先存在这个浏览器里，联网后补存' : saving === 'failed' ? '还没存到账号，会自动再试' : '正在保存…';
      saved.dataset.state = fresh() || waits ? 'open' : 'done';
    };
    const commit = () => {
      clearTimeout(timer);
      if (!fresh()) return;
      const body = field.value.trim(), one = now();
      field.defaultValue = field.value;
      // Changed elsewhere since the writing began: the older number makes the account say so, and the reader is asked.
      const foreign = one && one.body !== seen.body && one.body !== wrote, next: Note = { ...(one || last), clash: undefined, remote: foreign ? seen.remote : (one || last).remote, body, at: Date.now() };
      wrote = body;
      if (turned()) { holdNote(whose, key, { ...next, ...(whose ? { wait: true } : {}) }); return; }
      void saveNote(key, next).then(say); say();
    };
    field.addEventListener('input', (event) => { say(); clearTimeout(timer); if (!(event as InputEvent).isComposing) timer = window.setTimeout(commit, 1000); });
    field.addEventListener('compositionend', () => { clearTimeout(timer); timer = window.setTimeout(commit, 1000); });
    field.addEventListener('change', commit);
    say();
    return { now, last: () => now() || last, commit, say };
  };
  for (const kind of ['pagehide', 'asher:gather', 'asher:turn']) addEventListener(kind, commitAll);
  addEventListener('asher:saving', () => writers.forEach((one) => one.say()));

  let list: HTMLDialogElement | undefined, fill = (_first?: string) => { /* The list is not open. */ };
  const openNotes = (first?: string) => {
    list?.remove();
    const box = list = make('dialog', 'notes-box'), heading = make('h2', '', '批注'), top = make('div', 'box-top'), rows = make('div', 'note-rows');
    heading.id = 'notes-title'; box.setAttribute('aria-labelledby', heading.id);
    top.append(heading, control('完成', '', () => box.close())); box.append(top, rows);
    // A row is not exchanged between a press and its click, nor a merged text while it is written.
    let pressing = false, late = false;
    rows.addEventListener('pointerdown', () => { pressing = true; });
    for (const kind of ['pointerup', 'pointercancel']) addEventListener(kind, () => { if (pressing) setTimeout(() => { pressing = false; if (late) { late = false; fill(); } }); });
    fill = (first) => {
      // The words under the hands stay where they are; only what is said of them changes.
      if (!first && (pressing || merging(rows))) { late = true; return; }
      const busy = rows.contains(document.activeElement) && document.activeElement instanceof HTMLTextAreaElement ? writers.get(document.activeElement) : undefined;
      if (!first && busy && !busy.now()?.clash) { writers.forEach((one) => one.say()); return; }
      const again = first || busy && busy.now()?.id;
      commitAll(); writers.clear();
      const all = [...found].sort((a, b) => (a.range && b.range ? a.range.compareBoundaryPoints(Range.START_TO_START, b.range) : a.range ? -1 : 1));
      rows.replaceChildren(...(all.length ? [] : [make('p', 'box-note', '选中正文里的一句话，就能高亮它，或者在旁边记一句。')]));
      for (const { note, range } of all) rows.append(noteRow(note, range));
      if (again) queueMicrotask(() => rows.querySelector<HTMLElement>(`[data-note="${CSS.escape(again)}"] :is(textarea, .note-clash button)`)?.focus());
    };
    const noteRow = (note: Note, range?: Range) => {
      const row = make('div', 'note-row'), short = note.quote.exact.length > 90 ? `${note.quote.exact.slice(0, 90)}…` : note.quote.exact, quote = control(short, 'note-quote', () => { box.close(); showNote(note.id); }), foot = make('div', 'note-foot');
      row.dataset.note = note.id;
      quote.disabled = !range;
      if (!range) row.append(make('small', '', '原文改过，找不到这句了'));
      row.append(quote);
      if (note.clash) { row.append(chooser(key, note, note.clash, () => { draw(); row.remove(); fill(); })); return row; }
      const field = make('textarea');
      field.value = field.defaultValue = note.body; field.rows = 2; field.maxLength = 2000; field.placeholder = '记一句'; field.setAttribute('aria-label', `给「${note.quote.exact.slice(0, 20)}」记一句`);
      const saved = make('small');
      saved.setAttribute('role', 'status');
      writers.set(field, writer(note, field, saved));
      foot.append(make('small', '', when(note.at)), saved, control('删除', 'note-drop', () => {
        // The note as it is now: it may have been stored, and numbered, since this row was drawn.
        const one = writers.get(field)!; one.commit();
        const last = one.last(); writers.delete(field);
        void dropNote(key, last).then(() => fill()); draw(); row.remove(); fill();
        snack('已删除这条批注', '撤销', () => void bringBack(key, last).then((back) => { draw(); fill(); announce(back ? '批注回来了' : '没能撤销，可以在「我的」的回收站里恢复'); }));
      }));
      row.append(field, foot);
      return row;
    };
    fill(first);
    box.addEventListener('click', (event) => { if (event.target === box) box.close(); });
    box.addEventListener('close', commitAll);
    document.body.append(box);
    box.showModal();
  };
  noted.addEventListener('click', () => openNotes());

  const pop = make('div', 'pick-bar');
  pop.setAttribute('role', 'toolbar'); pop.setAttribute('aria-label', '选中的文字'); pop.hidden = true; pop.dataset.readerTools = '';
  let picked: Note | undefined;
  const mark = async (write: boolean) => {
    if (!picked) return;
    const note = picked;
    pop.hidden = true; getSelection()?.removeAllRanges();
    await saveNote(key, note); draw(); announce('已标出这一句');
    // Once it is in the account it has the number it was given there.
    if (write) openNotes((notes(key).find((one) => one.id === note.id) || notes(key).find((one) => one.quote.exact === note.quote.exact && one.quote.prefix === note.quote.prefix) || note).id);
  };
  for (const button of [control('高亮', '', () => void mark(false)), control('记一句', '', () => void mark(true)), control('复制', '', () => { if (picked) void navigator.clipboard?.writeText(picked.quote.exact).then(() => announce('已复制')); pop.hidden = true; })]) {
    button.addEventListener('pointerdown', (event) => event.preventDefault()); // the selection stays
    pop.append(button);
  }
  document.body.append(pop);
  const offer = () => {
    const chosenText = getSelection(), range = chosenText?.rangeCount ? chosenText.getRangeAt(0) : undefined;
    if (!range || range.collapsed || !body.contains(range.commonAncestorContainer) || range.toString().trim().length < 2) { pop.hidden = true; return; }
    const text = project(body), quote = createQuoteSelector(text.text, text.place(range.startContainer, range.startOffset), text.place(range.endContainer, range.endOffset));
    if (!quote) { pop.hidden = true; return; }
    picked = { id: crypto.randomUUID(), quote, body: '', at: Date.now() };
    pop.hidden = false;
    const box = range.getBoundingClientRect(), high = pop.offsetHeight, wide = pop.offsetWidth;
    // Above the words, where the fingers and the phone's own menu are not: below on a phone.
    const above = !matchMedia('(pointer: coarse)').matches && box.top > high + 90;
    pop.style.top = `${scrollY + (above ? box.top - high - 10 : box.bottom + 14)}px`;
    pop.style.left = `${Math.max(12, Math.min(document.documentElement.clientWidth - wide - 12, box.left + box.width / 2 - wide / 2))}px`;
  };
  let later = 0;
  document.addEventListener('selectionchange', () => { clearTimeout(later); later = window.setTimeout(offer, 260); });
  offer(); // words chosen while this was still loading
}
