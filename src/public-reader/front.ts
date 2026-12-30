import { wordWrap } from '../reader-kit/headline';

const all = <T extends Element>(what: string, within: ParentNode = document) => [...within.querySelectorAll<T>(what)];

/** Following one measured path, and seeing one chapter, on the drawing. Below it
 * stands one text at a time: while a chapter is pointed at, no path is drawn and
 * none is pressed, and leaving it gives the path back. */
export function initFront() {
  all<HTMLElement>('.m-lead h3 .ph, .w-group h4 .ph').forEach((phrase) => wordWrap(phrase));
  const plates = document.querySelector<HTMLElement>('.plates'), reads = plates?.querySelector('.reads');
  if (!plates || !reads) return;
  const texts = [...reads.children] as HTMLElement[], picks = all<HTMLButtonElement>('[data-path]', plates), names = all<SVGAElement>('.lk', plates);
  const mark = (told?: SVGAElement) => names.forEach((name) => {
    name.classList.toggle('is-told', name === told);
    if (name === told) name.setAttribute('aria-describedby', `note-${name.dataset.c}`); else name.removeAttribute('aria-describedby');
  });
  const show = (text?: Element | null) => texts.forEach((other) => { other.hidden = other !== text; });
  const press = (key?: string) => picks.forEach((pick) => pick.setAttribute('aria-pressed', String(pick.dataset.path === key)));
  const path = () => { plates.classList.remove('told'); mark(); press(plates.dataset.trace); show(reads.querySelector(`.read-${plates.dataset.trace}`)); };
  picks.forEach((pick) => pick.addEventListener('click', () => {
    plates.dataset.trace = pick.dataset.path;
    plates.classList.remove('drawing-now');
    void plates.offsetWidth; // The line is drawn again, also when it was the same one.
    plates.classList.add('drawing-now');
    path();
  }));
  const tell = (name: SVGAElement) => {
    plates.classList.remove('drawing-now');
    plates.classList.add('told');
    mark(name); press(); show(reads.querySelector(`[data-note="${name.dataset.c}"]`));
  };
  const back = () => setTimeout(() => {
    const still = names.find((name) => name.matches(':hover')) || names.find((name) => name.matches(':focus-visible'));
    if (still) tell(still); else path();
  });
  for (const name of names) {
    name.addEventListener('pointerenter', (event) => { if (event.pointerType === 'mouse') tell(name); });
    name.addEventListener('focus', () => { if (name.matches(':focus-visible')) tell(name); });
    name.addEventListener('pointerleave', back);
    name.addEventListener('blur', back);
  }
}
