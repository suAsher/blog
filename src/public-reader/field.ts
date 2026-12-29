import { control, make } from '../reader-kit/dom';
import { wordWrap } from '../reader-kit/headline';
import { settle } from './feel';

const one = <T extends HTMLElement>(what: string, within: ParentNode) => within.querySelector<T>(what);
const all = <T extends HTMLElement>(what: string, within: ParentNode) => [...within.querySelectorAll<T>(what)];

/** A choice shows its result at once. The form and every link still work as
 * ordinary addresses, and the address always says what is shown. */
export function initField(page: HTMLElement) {
  const box = one<HTMLDetailsElement>('.field-filters', page), form = one<HTMLFormElement>('.field-filters form', page);
  if (!box || !form) return;
  const compare = initCompare(page), said = make('p', 'vh');
  said.setAttribute('role', 'status'); page.append(said);
  const addressOf = () => {
    const params = new URLSearchParams();
    new FormData(form).forEach((value, key) => { if (value) params.append(key, String(value)); });
    return form.action + (params.size ? `?${params}` : '');
  };
  let request: AbortController | undefined;
  const show = async (address: string) => {
    request?.abort();
    const mine = request = new AbortController(), list = one('.field-list', page)!;
    list.setAttribute('aria-busy', 'true');
    try {
      const response = await fetch(address, { signal: mine.signal });
      if (!response.ok) throw new Error(String(response.status));
      const next = new DOMParser().parseFromString(await response.text(), 'text/html');
      if (mine !== request) return;
      const fresh = one('.field-list', next), go = one('.field-apply button', next), strip = one('.w-bar .wrap', next), sum = one('.w-head .sub', next);
      if (!fresh || !go || !strip || !sum) throw new Error('incomplete');
      all('h3 .ph', fresh).forEach(wordWrap);
      // The link just used keeps the focus, though the strip is a new one.
      const old = one('.w-bar .wrap', page)!, at = all('.pick-m a', old).indexOf(document.activeElement as HTMLElement);
      old.replaceWith(strip);
      settle(strip);
      if (at >= 0) all('.pick-m a', strip)[at]?.focus({ preventScroll: true });
      list.replaceWith(fresh);
      one('.w-head .sub', page)!.replaceWith(sum);
      const kinds = one('.kinds', next), before = one('.kinds', page), pressed = all('a', before || page).indexOf(document.activeElement as HTMLElement);
      if (kinds && before) { before.replaceWith(kinds); if (pressed >= 0) all('a', kinds)[pressed]?.focus({ preventScroll: true }); }
      one('.field-apply button', form)!.textContent = go.textContent;
      // The boxes stay where they are; only what is chosen follows the address.
      const chosen = new Set(all<HTMLInputElement>('.field-filters input[checked]', next).map((input) => `${input.name} ${input.value}`));
      all<HTMLInputElement>('input', form).forEach((input) => { input.checked = chosen.has(`${input.name} ${input.value}`); });
      const counts = new Map(all<HTMLInputElement>('.field-filters input', next).map((input) => [`${input.name} ${input.value}`, one('small', input.parentElement!)]));
      all<HTMLInputElement>('input', form).forEach((input) => { const now = counts.get(`${input.name} ${input.value}`), was = one('small', input.parentElement!); if (now && was) was.replaceWith(now); });
      compare();
      history.replaceState(history.state, '', address);
      said.textContent = `符合条件的 ${all('.card', fresh).length} 张`;
      // Chosen from the strip further down: the result begins at its beginning.
      if (fresh.getBoundingClientRect().top < 0) fresh.scrollIntoView();
    } catch {
      if (mine === request) location.assign(address);
    }
  };
  form.addEventListener('change', () => void show(addressOf()));
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    // The result is there already: this button leads to it.
    box.open = false;
    one('.field-list', page)?.scrollIntoView();
  });
  page.addEventListener('click', (event) => {
    const link = (event.target as Element).closest<HTMLAnchorElement>('.pick-m a, .order a, .kinds a, .field-chosen a, .field-apply a, .field-none a');
    if (!link || event.metaKey || event.ctrlKey || event.shiftKey) return;
    event.preventDefault();
    const inside = link.closest('.field-list');
    void show(link.href).then(() => { if (inside) one('.field-filters > summary', page)?.focus({ preventScroll: true }); });
  });
}

const MOST = 4, KEPT = 'asher-compare-v1';
const ROWS = [['读数', '.figure'], ['没有覆盖', '.void dd'], ['条件', '.f-c dd'], ['代价', '.f-p dd'], ['状态', '.st']] as const;

/** Two to four cards side by side. A chosen card stays chosen when a filter
 * takes it off the page. Returns what to do when the cards are new ones. */
function initCompare(page: HTMLElement) {
  const chosen = new Map<string, HTMLElement>();
  const tray = make('div', 'tray'), names = make('p'), box = make('dialog', 'side-by');
  const pick = (card: ParentNode) => one<HTMLInputElement>('[data-pick]', card)!;
  const code = (card: HTMLElement) => (one('.kick', card) || one('h3', card))!.textContent || '';
  const go = control('并排看', '', open), clear = control('清空', '', () => {
    const [first] = chosen.keys();
    chosen.clear(); keep(); sync();
    const back = document.getElementById(first);
    if (back) pick(back).focus();
  });
  tray.setAttribute('role', 'region'); tray.setAttribute('aria-label', '挑好的实测卡');
  names.setAttribute('role', 'status');
  tray.append(names, go, clear);
  box.setAttribute('aria-labelledby', 'side-h');
  box.addEventListener('click', (event) => { if (event.target === box) box.close(); });
  document.body.append(tray, box);

  /* What was chosen outlives a filter, an article and the way back. It is kept
     for this tab, in the order in which it was chosen. */
  const keep = () => { try { if (chosen.size) sessionStorage.setItem(KEPT, JSON.stringify([...chosen].map(([id, card]) => [id, card.outerHTML]))); else sessionStorage.removeItem(KEPT); } catch { /* It lasts as long as the page. */ } };
  const recall = () => {
    chosen.clear();
    try {
      for (const [id, html] of JSON.parse(sessionStorage.getItem(KEPT) || '[]') as [string, string][]) {
        // The page's own card when it is there: it may be newer than the copy.
        const card = [...all('.card', page)].find((one) => one.id === id) || new DOMParser().parseFromString(html, 'text/html').querySelector<HTMLElement>('.card');
        if (card && chosen.size < MOST) chosen.set(id, card);
      }
    } catch { /* Nothing usable was kept. */ }
  };

  function sync() {
    const full = chosen.size === MOST;
    tray.hidden = !chosen.size;
    document.body.classList.toggle('has-tray', chosen.size > 0);
    names.replaceChildren(`挑了 ${chosen.size} 张`, make('span', '', `：${[...chosen.values()].map(code).join('、')}${full ? '。最多四张' : ''}`));
    go.disabled = chosen.size < 2;
    go.textContent = go.disabled ? '再挑一张就能并排' : '并排看';
    for (const card of all('.card', page)) {
      const input = pick(card);
      input.checked = chosen.has(card.id);
      input.disabled = full && !input.checked;
      card.classList.toggle('is-picked', input.checked);
    }
  }
  function open() {
    const cards = [...chosen.values()], head = make('tr'), title = make('h2', '', '并排看'), top = make('div', 'side-top'), body = make('tbody'), wrap = make('div', 'side-w'), table = make('table'), first = make('thead');
    head.append(make('td'), ...cards.map((card) => {
      const cell = make('th'), series = one('.kick', card);
      cell.scope = 'col';
      cell.setAttribute('role', 'columnheader');
      cell.append(...(series ? [make('span', 'kick', code(card))] : []), one('h3 a', card)!.cloneNode(true));
      return cell;
    }));
    for (const [name, what] of ROWS) {
      const row = make('tr', what.startsWith('.void') ? 'is-void' : what === '.figure' ? 'is-figure' : ''), label = make('th', '', name);
      label.scope = 'row';
      label.setAttribute('role', 'rowheader');
      row.append(label, ...cards.map((card) => {
        const cell = make('td');
        cell.dataset.of = code(card);
        const copy = one(what, card)!.cloneNode(true);
        cell.append(...(what.endsWith(' dd') ? copy.childNodes : [copy]));
        return cell;
      }));
      body.append(row);
    }
    title.id = 'side-h';
    top.append(title, make('p', '', '每张卡的条件不一样。先看条件，再看数字；单位不同的不能比大小。'), control('关闭', '', () => box.close()));
    first.append(head); table.append(first, body); wrap.append(table);
    // A phone lays the rows out anew, and a table laid out anew would lose its roles.
    table.setAttribute('role', 'table');
    for (const part of [first, body]) part.setAttribute('role', 'rowgroup');
    all('tr', table).forEach((row) => row.setAttribute('role', 'row'));
    all('td', table).forEach((cell) => cell.setAttribute('role', 'cell'));
    table.style.setProperty('--cards', String(cards.length));
    wrap.tabIndex = 0; wrap.setAttribute('role', 'region'); wrap.setAttribute('aria-label', '并排对照表，可左右滚动');
    box.replaceChildren(top, wrap);
    box.showModal();
  }
  page.addEventListener('change', (event) => {
    const input = event.target as HTMLInputElement, card = input.closest<HTMLElement>('.card');
    if (!card || !input.matches('[data-pick]')) return;
    if (input.checked && chosen.size < MOST) chosen.set(card.id, card); else chosen.delete(card.id);
    keep(); sync();
  });
  recall(); sync();
  // A page the browser had only put aside: the choice may have changed since.
  addEventListener('pageshow', (event) => { if (event.persisted) { recall(); sync(); } });
  return sync;
}
