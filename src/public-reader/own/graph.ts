import { normalizeGraphSnapshot, type GraphSnapshot } from '../../lib/graph';
import { KnowledgeGraphCanvas } from '../../scripts/graph/canvas';
import { make } from '../../reader-kit/dom';

/** The articles and the links between them. The list beside the drawing holds
 * the same articles for the keyboard and for reading aloud. */
export function initGraph(page: HTMLElement) {
  const one = <T extends HTMLElement>(what: string) => page.querySelector<T>(what)!;
  const stage = one('.g-stage'), say = one('.g-say'), list = one('.g-list'), field = one<HTMLInputElement>('#g-q'), picks = [...page.querySelectorAll<HTMLAnchorElement>('[data-chapter]')];
  let graph: KnowledgeGraphCanvas | undefined, turn = 0;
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
      field.dispatchEvent(new Event('input'));
    } catch { if (mine === turn) say.textContent = '星图暂时读不出来，按分类和标签找不受影响。'; }
  };
  picks.forEach((pick) => pick.addEventListener('click', (event) => {
    if (event.metaKey || event.ctrlKey || event.shiftKey) return;
    event.preventDefault();
    picks.forEach((other) => { if (other === pick) other.setAttribute('aria-current', 'true'); else other.removeAttribute('aria-current'); });
    void show(pick.dataset.chapter!);
  }));
  page.querySelectorAll<HTMLButtonElement>('[data-zoom]').forEach((button) => button.addEventListener('click', () => { const by = Number(button.dataset.zoom); if (by) graph?.zoomBy(by); else graph?.resetView(); }));
  field.addEventListener('input', () => {
    const words = field.value.trim().toLocaleLowerCase().split(/\s+/).filter(Boolean), links = [...list.querySelectorAll('a')];
    links.forEach((link) => { link.hidden = !words.every((word) => link.textContent!.toLocaleLowerCase().includes(word)); });
    const first = words.length ? links.find((link) => !link.hidden) : undefined;
    graph?.setHighlighted(first ? /[0-9a-f]{32}/.exec(first.href)![0] : '');
  });
  // Three hundred points need room; a phone begins with one chapter.
  const small = matchMedia('(max-width: 640px)').matches && (picks.find((pick) => /GPU/.test(pick.textContent!)) || picks[1]);
  if (small) small.click(); else void show('');
}
