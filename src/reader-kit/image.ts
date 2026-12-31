import { announce, control, make } from './dom';
import { openViewer } from './viewer';

/** Every picture gets a visible way to enlarge it and shows its description. */
export function enhanceImages(root: ParentNode): void {
  const set: HTMLImageElement[] = [];
  root.querySelectorAll<HTMLImageElement>('img').forEach((image) => {
    if (image.dataset.ready || image.closest('.content-widget, .diagram-figure, .interactive-block, .explore-widget, button')) return;
    image.dataset.ready = 'true';
    set.push(image);
    const name = image.alt.trim() || '文章配图';
    // A linked picture keeps its link; the button stands beside it.
    const host = image.closest('a') || image;
    const row = make('span', 'image-row');
    const caption = make('span', 'image-caption', image.title.trim() || image.alt.trim());
    // Screen readers already have this text from the picture itself.
    caption.setAttribute('aria-hidden', 'true');
    const open = () => {
      if (!image.naturalWidth) {
        // Not here yet: fetch it now and open as soon as it arrives.
        announce('图片正在载入');
        image.addEventListener('load', open, { once: true });
        image.loading = 'eager';
        return;
      }
      const all = () => set.map((one) => ({ kind: 'picture' as const, src: one.currentSrc || one.src, title: one.title.trim() || '文章图片', caption: one.alt.trim() || '文章配图', width: one.naturalWidth || one.width || 1200, height: one.naturalHeight || one.height || 800 }));
      const at = set.indexOf(image);
      openViewer({ ...all()[at], set: all, at }, button);
    };
    const button = control('放大查看', 'image-open', open, `放大查看：${name}`);
    button.setAttribute('aria-haspopup', 'dialog');
    row.append(caption, button);
    host.after(row);
    if (host === image) { image.classList.add('is-zoomable'); image.addEventListener('click', open); }
    const failed = () => {
      row.classList.add('has-failed');
      button.hidden = true;
      if (row.querySelector('.image-retry')) return;
      row.append(control('图片没有载入，重试', 'image-open image-retry', () => { const { src } = image; image.removeAttribute('src'); image.src = src; }));
    };
    image.addEventListener('error', failed);
    image.addEventListener('load', () => { row.classList.remove('has-failed'); row.querySelector('.image-retry')?.remove(); button.hidden = false; });
    if (image.complete && image.currentSrc && !image.naturalWidth) failed();
  });
}
