import { validateDiagram } from '../lib/content-blocks';
import { control, copyExact, make, takes } from '../reader-kit/dom';
import { diagramName, type Drawing } from '../reader-kit/diagram-engine';
import { openViewer } from '../reader-kit/viewer';

let frame: Promise<HTMLIFrameElement> | undefined;
let next = 0;
const waiting = new Map<number, (result: Drawing | undefined) => void>();

/** One hidden, sandboxed page draws all diagrams of an article. */
function painter(): Promise<HTMLIFrameElement> {
  return frame ||= new Promise((resolve, reject) => {
    const page = make('iframe', 'diagram-painter');
    page.setAttribute('sandbox', 'allow-scripts');
    page.setAttribute('aria-hidden', 'true');
    page.tabIndex = -1;
    page.title = '绘制流程图';
    page.src = '/blog/diagram/';
    const late = setTimeout(() => { page.remove(); frame = undefined; reject(new Error('timeout')); }, 20_000);
    addEventListener('message', (event) => {
      if (event.source !== page.contentWindow) return;
      const data = event.data as { ready?: boolean; id?: number; failed?: boolean } & Partial<Drawing>;
      if (data.ready) { clearTimeout(late); resolve(page); return; }
      const done = waiting.get(data.id ?? -1);
      if (!done) return;
      waiting.delete(data.id!);
      const good = !data.failed && data.src?.startsWith('data:image/svg+xml') && data.width! > 0 && data.height! > 0;
      done(good ? { src: data.src!, width: data.width!, height: data.height! } : undefined);
    });
    document.body.append(page);
  });
}
async function draw(source: string, dark: boolean): Promise<Drawing | undefined> {
  const page = await painter();
  const id = ++next;
  return new Promise((resolve) => {
    const late = setTimeout(() => { waiting.delete(id); resolve(undefined); }, 15_000);
    waiting.set(id, (result) => { clearTimeout(late); resolve(result); });
    page.contentWindow!.postMessage({ id, source, dark }, '*');
  });
}

const isDark = () => document.documentElement.dataset.theme === 'dark';

export function enhanceDiagrams(root: ParentNode): void {
  const soon = new IntersectionObserver((entries) => entries.forEach((entry) => {
    if (!entry.isIntersecting) return;
    soon.unobserve(entry.target);
    entry.target.dispatchEvent(new Event('draw'));
  }), { rootMargin: '900px' });
  const drawn: (() => void)[] = [];
  root.querySelectorAll<HTMLElement>('pre > code.language-mermaid').forEach((code) => {
    const pre = code.closest<HTMLElement>('.code-container') || code.parentElement!;
    const source = code.textContent || '';
    const name = diagramName(source);
    const figure = make('figure', 'diagram-figure');
    const plane = make('button', 'diagram-plane');
    plane.type = 'button';
    plane.setAttribute('aria-haspopup', 'dialog');
    plane.setAttribute('aria-label', `放大查看${name}`);
    const image = make('img');
    image.alt = `${name}，文字定义可在“查看源码”中读到`;
    plane.append(image);
    plane.hidden = true;
    const note = make('p', 'diagram-note');
    note.setAttribute('role', 'status');
    const row = make('figcaption', 'diagram-row');
    let picture: Drawing | undefined;
    const enlarge = () => { if (picture) openViewer({ kind: 'picture', ...picture, title: name, plate: true }, plane); };
    plane.addEventListener('click', enlarge);
    const zoom = control('放大查看', 'code-tool', enlarge, `放大查看${name}`);
    zoom.hidden = true;
    const show = control('查看源码', 'code-tool', () => open(pre.hidden));
    const open = (visible: boolean) => {
      pre.hidden = !visible;
      show.textContent = visible ? '收起源码' : '查看源码';
      show.setAttribute('aria-expanded', String(visible));
    };
    const copy: HTMLButtonElement = takes(control('复制 Mermaid', 'code-tool', () => { open(true); void copyExact(source, copy, code); }));
    row.append(make('span', 'diagram-name', name), zoom, show, copy);
    pre.before(figure);
    figure.append(plane, note, row, pre);
    // Until there is a picture, the definition stays in view.
    open(true);
    let theme: boolean | undefined;
    const paint = async () => {
      const dark = isDark();
      if (theme === dark) return;
      theme = dark;
      if (!picture) note.textContent = '正在绘制…';
      let result: Drawing | undefined, why = '';
      try { validateDiagram(source); } catch (error) { why = (error as Error).message; }
      try { if (!why) result = await draw(source, dark); } catch { result = undefined; }
      if (theme !== dark) return;
      if (!result) {
        theme = undefined;
        if (!picture) note.textContent = why || '图解暂时无法显示，可查看源码。';
        return;
      }
      const first = !picture;
      picture = result;
      image.width = Math.round(result.width);
      image.height = Math.round(result.height);
      image.src = result.src;
      note.textContent = '';
      plane.hidden = zoom.hidden = false;
      if (first) open(false);
    };
    figure.addEventListener('draw', () => { void paint(); drawn.push(() => void paint()); }, { once: true });
    soon.observe(figure);
  });
  // Colours are part of the picture, so a change of appearance draws it again.
  new MutationObserver(() => { if (!matchMedia('print').matches) drawn.forEach((again) => again()); })
    .observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
}
