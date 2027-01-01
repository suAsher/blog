import { normalizeGraphSnapshot, type GraphSnapshot } from '../../lib/graph';
import { KnowledgeGraphCanvas } from '../../scripts/graph/canvas';
import { control, make } from '../../reader-kit/dom';
import { answers } from '../../reader-kit/terms';
import { uncover } from '../../reader-kit/uncover';
import { names } from './shelf';

/** The articles and the links between them. The list beside the drawing holds
 * the same articles for the keyboard and for reading aloud. */
export function initGraph(page: HTMLElement) {
  const one = <T extends HTMLElement>(what: string) => page.querySelector<T>(what)!;
  const stage = one('.g-stage'), say = one('.g-say'), list = one('.g-list'), field = one<HTMLInputElement>('#g-q'), picks = [...page.querySelectorAll<HTMLAnchorElement>('[data-chapter]')];
  let graph: KnowledgeGraphCanvas | undefined, turn = 0, wanted = '';
  const count = one('.g-count'), others = one('.g-others');
  const all: Promise<Record<string, [string, string]>> = names().catch(() => ({}));
  const show = async (chapter: string) => {
    const mine = ++turn;
    say.hidden = false; say.textContent = '正在读取文章之间的连线…';
    try {
      const response = await fetch(`/blog/graph/data.json${chapter ? `?chapter=${chapter}` : ''}`);
      if (!response.ok) throw new Error(String(response.status));
      const snapshot: GraphSnapshot = normalizeGraphSnapshot(await response.json());
      if (mine !== turn) return;
      graph?.destroy();
      const old = one<HTMLCanvasElement>('canvas'), canvas = old.cloneNode() as HTMLCanvasElement;
      old.replaceWith(canvas); // a drawing takes its listeners with it
      list.replaceChildren(...snapshot.nodes.map((node) => {
        const link = make('a', '', node.title);
        link.href = `/blog/${node.id}/`;
        for (const [event, id] of [['focus', node.id], ['pointerenter', node.id], ['pointerleave', '']] as const) link.addEventListener(event, () => graph?.setHighlighted(id));
        return link;
      }));
      say.hidden = snapshot.nodes.length > 0;
      say.textContent = '这一章的文章还没有和别处互相引用。';
      stage.dataset.count = String(snapshot.nodes.length);
      graph = snapshot.nodes.length ? new KnowledgeGraphCanvas(canvas, stage, snapshot, (id) => `/blog/${id}/`) : undefined;
      void find();
      // The points need a moment to find their places before one can be shown.
      if (wanted) { const id = wanted, drawing = graph; wanted = ''; for (const wait of [250, 900, 1800]) setTimeout(() => { if (drawing === graph) drawing?.locate(id); }, wait); }
    } catch { if (mine === turn) say.textContent = '星图暂时读不出来，按分类和标签找不受影响。'; }
  };
  picks.forEach((pick) => pick.addEventListener('click', (event) => {
    if (event.metaKey || event.ctrlKey || event.shiftKey) return;
    event.preventDefault();
    picks.forEach((other) => { if (other === pick) other.setAttribute('aria-current', 'true'); else other.removeAttribute('aria-current'); });
    void show(pick.dataset.chapter!);
  }));
  page.querySelectorAll<HTMLButtonElement>('[data-zoom]').forEach((button) => button.addEventListener('click', () => { const by = Number(button.dataset.zoom); if (by) graph?.zoomBy(by); else graph?.resetView(); }));
  /** Looks in this drawing first, then among every article of the space. */
  const find = async () => {
    const typed = field.value.trim(), words = typed.split(/\s+/).filter(Boolean), fits = (title: string) => !words.length || answers(title, typed);
    const links = [...list.querySelectorAll('a')], here = new Set(links.map((link) => /[0-9a-f]{32}/.exec(link.href)![0]));
    links.forEach((link) => { link.hidden = !fits(link.textContent!); });
    const shown = links.filter((link) => !link.hidden), first = words.length ? shown[0] : undefined;
    graph?.setHighlighted(first ? /[0-9a-f]{32}/.exec(first.href)![0] : '');
    if (!words.length) { count.textContent = `图里 ${links.length} 篇。输入标题里的词，会在全部文章里找。`; others.replaceChildren(); list.hidden = false; return; }
    const titles = await all;
    if (field.value.trim() !== typed) return;
    const away = Object.entries(titles).filter(([id, [title]]) => !here.has(id) && fits(title));
    count.textContent = shown.length || away.length ? `图里 ${shown.length} 篇，图外 ${away.length} 篇` : `没有标题包含「${typed}」的文章。`;
    others.replaceChildren(...away.slice(0, 40).map(([id, [title, chapter]]) => {
      const pick = picks.find((one) => one.textContent === chapter), text = [make('span', '', title), make('small', '', pick ? `${chapter}，点开定位` : '没有和别的文章相连，直接打开')];
      if (pick) { const go = control('', '', () => { wanted = id; pick.click(); }, `在图里定位：${title}`); go.append(...text); return go; }
      const link = make('a'); link.href = `/blog/${id}/`; link.append(...text); return link;
    }));
    list.hidden = !shown.length;
    if (away.length > 40) others.append(make('p', '', `还有 ${away.length - 40} 篇，再加一个词会更准。`));
    if (!shown.length && !away.length) { const link = make('a', '', '到搜索里找：标签、课程和知识点也能搜'); link.href = `/blog/catalog/?q=${encodeURIComponent(typed)}`; others.append(link); }
    const top = first || others.querySelector<HTMLElement>('button, a');
    if (top && matchMedia('(max-width: 899px)').matches) uncover(top, 16, field);
  };
  field.addEventListener('input', () => void find());
  field.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter') return;
    event.preventDefault();
    const first = [...list.querySelectorAll('a')].find((link) => !link.hidden);
    if (first) graph?.locate(/[0-9a-f]{32}/.exec(first.href)![0]); else others.querySelector<HTMLElement>('button, a')?.click();
  });
  // Three hundred points need room; a phone begins with one chapter.
  const small = matchMedia('(max-width: 640px)').matches && (picks.find((pick) => /GPU/.test(pick.textContent!)) || picks[1]);
  if (small) small.click(); else void show('');
}
