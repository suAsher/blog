/** A list longer than this opens only the part that is being read. */
const LONG = 24;

/** Says in the list of headings which part of the text is on screen. */
export function followContents(lists: Iterable<HTMLElement>) {
  const entries = [...lists].map((list) => ({ list, links: [...list.querySelectorAll<HTMLAnchorElement>('a[href^="#"]')] }));
  // A part behind the sign-in has no place of its own here: it is never the one being read.
  const targets = (entries[0]?.links || []).map((link) => (link.matches('.is-behind') ? null : document.getElementById(decodeURIComponent(link.hash.slice(1)))));
  if (!targets.length) return;
  // Each smaller heading belongs to the larger one above it.
  const row = (link: HTMLElement) => link.closest('li') || link;
  const parts = entries[0].links.map((link, index, all) => (row(link).matches('.is-sub') ? all.slice(0, index).findLastIndex((other) => !row(other).matches('.is-sub')) : index));
  const folds = targets.length > LONG && parts.some((part, index) => part !== index);
  if (folds) for (const { list } of entries) if (list.matches('.contents-side')) list.classList.add('is-folded');
  let now = -2, queued = false;
  const update = () => {
    queued = false;
    let here = targets.findLastIndex((target) => target && target.getBoundingClientRect().top < Math.min(160, innerHeight * 0.3));
    // The last parts may be too short to reach the top of the window.
    if (scrollY + innerHeight >= document.documentElement.scrollHeight - 2) here = targets.findLastIndex(Boolean);
    if (here === now) return;
    now = here;
    for (const { list, links } of entries) {
      if (folds) links.forEach((link, index) => row(link).classList.toggle('is-near', parts[index] === parts[Math.max(0, here)]));
      links.forEach((link, index) => {
        if (index !== here) { link.removeAttribute('aria-current'); return; }
        link.setAttribute('aria-current', 'true');
        const box = list.getBoundingClientRect(), at = link.getBoundingClientRect();
        if (at.top < box.top + 30 || at.bottom > box.bottom - 30) list.scrollTop += at.top - box.top - box.height / 2;
      });
    }
  };
  const soon = () => { if (!queued) { queued = true; requestAnimationFrame(update); } };
  addEventListener('scroll', soon, { passive: true });
  addEventListener('resize', soon);
  update();
}
