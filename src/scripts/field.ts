import { ApiError, jsonRequest, requestJSON } from '../lib/documents';
import type { SearchArticle } from '../lib/search';
import { element, loadIndex } from './shared';

interface Facts {
  kinds: string[]; project: string; components: string[]; evidence: string[]; origin: string; date: string;
  conditions: string; result: string; cost: string; limits: string; status: string; anchor: string; related: string; pick: boolean;
}
interface Case { id: string; version: number; draft: Facts; shown?: Facts; note: string }
interface Answer { records: Case[]; kinds: string[]; evidence: string[]; origins: string[]; status: string[] }

const list = document.getElementById('field-cases')!, status = document.getElementById('field-status')!, tabs = document.getElementById('field-tabs')!;
const bulk = document.querySelector<HTMLFormElement>('#field-bulk')!, origin = document.querySelector<HTMLSelectElement>('#field-origin')!;
const say = (text: string) => { status.textContent = text; };
const blank = (): Facts => ({ kinds: [], project: '', components: [], evidence: [], origin: '', date: '', conditions: '', result: '', cost: '', limits: '', status: '', anchor: '', related: '', pick: false });
const problem = (error: unknown) => (error instanceof ApiError ? error.message : '没有完成，请检查连接后重试。');

let options: Answer = { records: [], kinds: [], evidence: [], origins: [], status: [] };
let documents = new Map<string, SearchArticle>();
let view: 'waiting' | 'shown' | 'all' = 'waiting';
const cases = new Map<string, Case>(), selected = new Set<string>(), editing = new Set<string>();

const stateOf = (item: Case) => !item.shown ? '待确认' : JSON.stringify(item.shown) === JSON.stringify(item.draft) ? '已公开' : '已公开，有未发布的修改';
const visible = () => [...cases.values()].filter((item) => view === 'all' || (view === 'shown') === Boolean(item.shown) || (view === 'waiting' && stateOf(item).includes('修改')))
  .sort((a, b) => (documents.get(a.id)?.title || '').localeCompare(documents.get(b.id)?.title || '', 'zh-CN', { numeric: true }));

async function save(item: Case, facts: Facts, note = item.note) {
  const next = await requestJSON<Case>(`/api/field/${item.id}`, jsonRequest('PUT', { version: item.version, facts, note }));
  cases.set(item.id, next);
  return next;
}
async function act(item: Case, action: 'show' | 'hide') {
  const next = await requestJSON<Case>(`/api/field/${item.id}/${action}`, jsonRequest('POST', { version: item.version }));
  cases.set(item.id, next);
  return next;
}

function form(item: Case) {
  const box = element('form', 'field-form');
  const facts = item.draft;
  const text = (label: string, key: 'project' | 'date' | 'conditions' | 'result' | 'cost' | 'limits' | 'anchor' | 'related', long = false, hint = '') => {
    const row = element('label', '', label), input = document.createElement(long ? 'textarea' : 'input');
    if (input instanceof HTMLInputElement) input.type = 'text'; else input.rows = 2;
    input.name = key; input.value = facts[key]; input.placeholder = hint; input.maxLength = key === 'related' || key === 'anchor' ? 300 : 300;
    row.append(input); box.append(row);
  };
  const checks = (label: string, key: 'kinds' | 'evidence', values: string[]) => {
    const set = element('fieldset'), row = element('div'); set.append(element('legend', '', label), row);
    for (const value of values) {
      const option = element('label'), input = element('input'); input.type = 'checkbox'; input.name = key; input.value = value; input.checked = facts[key].includes(value);
      option.append(input, value); row.append(option);
    }
    box.append(set);
  };
  const choice = (label: string, key: 'origin' | 'status', values: string[]) => {
    const row = element('label', '', label), select = element('select'); select.name = key;
    select.append(new Option('还没有选', ''), ...values.map((value) => new Option(value, value))); select.value = facts[key];
    row.append(select); box.append(row);
  };
  checks('内容类型', 'kinds', options.kinds);
  checks('证据类型，按原文写明的选', 'evidence', options.evidence);
  choice('来源', 'origin', options.origins);
  choice('结论状态', 'status', options.status);
  text('主要结果，一个就够', 'result', true);
  text('随之而来的代价，没有就空着', 'cost', true);
  text('条件', 'conditions', true);
  text('没有覆盖的部分', 'limits', true);
  text('项目或硬件', 'project');
  const parts = element('label', '', '组件，用顿号隔开'), partsInput = element('input'); partsInput.type = 'text'; partsInput.name = 'components'; partsInput.value = facts.components.join('、');
  parts.append(partsInput); box.append(parts);
  text('记录日期，不清楚就空着', 'date', false, '2026-11-21');
  text('核对段落，文章里那一节的 # 锚点', 'anchor', false, '#heading-3');
  text('相关或替代它的文章编号', 'related');
  const pick = element('label', '', ''), pickInput = element('input'); pickInput.type = 'checkbox'; pickInput.name = 'pick'; pickInput.checked = facts.pick;
  const pickRow = element('fieldset'), pickBox = element('div'); pick.append(pickInput, '编辑精选，排在前面'); pickBox.append(pick); pickRow.append(pickBox); box.append(pickRow);
  const buttons = element('div', 'field-actions'), store = element('button', 'button button-primary', '保存草稿'), drop = element('button', 'button', '取消');
  store.type = 'submit'; drop.type = 'button'; drop.addEventListener('click', () => { editing.delete(item.id); draw(); });
  buttons.append(store, drop); box.append(buttons);
  box.addEventListener('submit', (event) => {
    event.preventDefault();
    const data = new FormData(box), one = (key: string) => String(data.get(key) || '').trim();
    const related = /[a-f0-9]{32}/.exec(one('related'))?.[0] || '';
    store.disabled = true;
    void save(item, { kinds: data.getAll('kinds').map(String), evidence: data.getAll('evidence').map(String), origin: one('origin'), status: one('status'), project: one('project'),
      components: one('components').split(/[、,，]/).map((part) => part.trim()).filter(Boolean), date: one('date'), conditions: one('conditions'), result: one('result'), cost: one('cost'), limits: one('limits'),
      anchor: one('anchor'), related, pick: data.get('pick') === 'on' })
      .then(() => { editing.delete(item.id); say('草稿已保存。公开页要等你点“公开”才会变。'); draw(); })
      .catch((error) => { store.disabled = false; say(problem(error)); });
  });
  return box;
}

function card(item: Case) {
  const row = element('li', 'field-item'), head = element('header'), facts = item.draft, doc = documents.get(item.id);
  const box = element('input'); box.type = 'checkbox'; box.checked = selected.has(item.id); box.setAttribute('aria-label', `选中《${doc?.title || item.id}》`);
  box.addEventListener('change', () => { if (box.checked) selected.add(item.id); else selected.delete(item.id); drawBulk(); });
  const title = element('h2'), link = element('a', '', doc?.title || '这篇文章已不可见'); link.href = `/articles/${item.id}/`; title.append(link);
  const state = stateOf(item);
  head.append(box, title, element('span', `field-state${item.shown ? ' is-shown' : ''}`, state));
  const table = element('dl');
  const line = (name: string, value: string) => { if (!value) return; const pair = element('div'); pair.append(element('dt', '', name), element('dd', '', value)); table.append(pair); };
  line('类型', [...facts.kinds, ...facts.evidence].join(' · ')); line('结果', facts.result); line('代价', facts.cost); line('条件', facts.conditions); line('没有覆盖', facts.limits);
  line('其他', [facts.project, facts.components.join('、'), facts.date ? `记录于 ${facts.date}` : '记录时间未注明', facts.status, facts.origin ? `来源：${facts.origin}` : '来源待你确认'].filter(Boolean).join(' · '));
  row.append(head, table);
  if (item.note) row.append(element('p', 'field-doubt', `请核对：${item.note}`));
  if (editing.has(item.id)) row.append(form(item));
  else {
    const actions = element('div', 'field-actions');
    const add = (label: string, run: () => void, primary = false) => { const button = element('button', `button${primary ? ' button-primary' : ''}`, label); button.type = 'button'; button.addEventListener('click', run); actions.append(button); };
    const step = (action: 'show' | 'hide', done: string) => () => void act(item, action).then(() => { say(done); draw(); }).catch((error) => say(`《${doc?.title}》：${problem(error)}`));
    if (state !== '已公开') add(item.shown ? '用修改替换公开版' : '公开', step('show', '已经公开，公开页最多半分钟后更新。'), true);
    add('修改', () => { editing.add(item.id); draw(); });
    if (item.shown) add('撤下', step('hide', '已经撤下，草稿还在。'));
    if (item.note) add('核对过了，清除提醒', () => void save(item, facts, '').then(() => { say('提醒已清除。'); draw(); }).catch((error) => say(problem(error))));
    row.append(actions);
  }
  return row;
}

function drawBulk() {
  bulk.hidden = selected.size === 0;
  document.getElementById('field-selected')!.textContent = `已选 ${selected.size} 篇`;
}
function draw() {
  const all = [...cases.values()], shown = all.filter((item) => item.shown).length;
  tabs.replaceChildren(...([['waiting', `待确认 ${all.length - shown}`], ['shown', `已公开 ${shown}`], ['all', `全部 ${all.length}`]] as const).map(([key, label]) => {
    const button = element('button', 'field-tab', label); button.type = 'button'; button.setAttribute('aria-pressed', String(view === key));
    button.addEventListener('click', () => { view = key; draw(); }); return button;
  }));
  const rows = visible();
  list.replaceChildren(...rows.map(card));
  if (!rows.length) list.append(element('li', 'field-item', view === 'waiting' ? '没有等你确认的卡片。' : '还没有公开的卡片。'));
  const open = document.getElementById('field-public');
  if (open) {
    const link = element('a', '', '打开公开的案例页'); link.href = '/blog/field/';
    open.replaceChildren(...(shown ? [`已公开 ${shown} 张，`, link, '。'] : ['现在还没有公开的卡片，访客也看不到「案例」入口；公开第一张后，它会出现在博客的导航里。']));
    open.hidden = false;
  }
  drawBulk();
}

bulk.addEventListener('submit', (event) => {
  event.preventDefault();
  const from = origin.value;
  if (!from) { say('请先选择来源。'); origin.focus(); return; }
  void (async () => {
    const failed: string[] = [];
    let done = 0;
    for (const id of [...selected]) {
      const item = cases.get(id)!;
      say(`正在公开 ${done + failed.length + 1} / ${selected.size} …`);
      try { await act(await save(item, { ...item.draft, origin: from }), 'show'); selected.delete(id); done++; }
      catch (error) { failed.push(`《${documents.get(id)?.title || id}》${problem(error)}`); }
    }
    say(`公开了 ${done} 篇。${failed.length ? `没有成功的 ${failed.length} 篇仍选中：${failed.join(' ')}` : ''}`);
    draw();
  })();
});
document.getElementById('field-add')!.addEventListener('submit', (event) => {
  event.preventDefault();
  const input = document.querySelector<HTMLInputElement>('#field-article')!, id = /[a-f0-9]{32}/.exec(input.value)?.[0];
  if (!id || !documents.has(id)) { say('没有找到这篇已发布的文章，请粘贴它的完整链接。'); return; }
  if (!cases.has(id)) cases.set(id, { id, version: 0, draft: blank(), note: '' });
  editing.add(id); view = 'all'; input.value = ''; draw();
  say('填好后先保存草稿，再公开。');
});

void (async () => {
  say('正在读取…');
  try {
    const [answer, published] = await Promise.all([requestJSON<Answer>('/api/field'), loadIndex()]);
    options = answer;
    documents = new Map(published.map((doc) => [doc.id, doc]));
    answer.records.forEach((item) => cases.set(item.id, item));
    origin.append(...answer.origins.map((value) => new Option(value, value)));
    say(''); draw();
  } catch (error) { say(problem(error)); }
  finally { list.removeAttribute('aria-busy'); }
})();
