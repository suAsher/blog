import { announce } from '../reader-kit/dom';

/** A choice shows its result at once. The form and every link still work as
 * ordinary addresses, and the address always says what is shown. */
export function initField(page: HTMLElement) {
  const box = page.querySelector<HTMLDetailsElement>('.field-filters'), form = box?.querySelector('form');
  if (!box || !form) return;
  const wide = matchMedia('(min-width: 900px)');
  // Filters stand open where there is room beside the list.
  if (wide.matches) box.open = true;
  // Beside the list the box ends where the window does, so its buttons are in
  // sight from the start; it grows to its full height as the page scrolls.
  let queued = false;
  const fit = () => {
    queued = false;
    const top = Math.max(81, box.getBoundingClientRect().top);
    box.style.maxHeight = wide.matches ? `${Math.max(240, innerHeight - top - 20)}px` : '';
  };
  const soon = () => { if (!queued) { queued = true; requestAnimationFrame(fit); } };
  addEventListener('scroll', soon, { passive: true });
  addEventListener('resize', soon);
  fit();
  const addressOf = () => {
    const params = new URLSearchParams();
    new FormData(form).forEach((value, key) => { if (value) params.append(key, String(value)); });
    return form.action + (params.size ? `?${params}` : '');
  };
  let request: AbortController | undefined;
  const show = async (address: string) => {
    request?.abort();
    const mine = request = new AbortController(), list = page.querySelector<HTMLElement>('.field-list')!;
    list.setAttribute('aria-busy', 'true');
    try {
      const response = await fetch(address, { signal: mine.signal });
      if (!response.ok) throw new Error(String(response.status));
      const next = new DOMParser().parseFromString(await response.text(), 'text/html');
      if (mine !== request) return;
      const fresh = next.querySelector('.field-list'), summary = next.querySelector('.field-filters > summary'), go = next.querySelector('.field-apply .cat-go');
      if (!fresh || !summary || !go) throw new Error('incomplete');
      list.replaceWith(fresh);
      box.querySelector(':scope > summary')!.textContent = summary.textContent;
      form.querySelector('.field-apply .cat-go')!.textContent = go.textContent;
      // The boxes stay where they are; only what is chosen follows the address.
      const chosen = new Set([...next.querySelectorAll<HTMLInputElement>('.field-filters input[checked]')].map((input) => `${input.name} ${input.value}`));
      form.querySelectorAll('input').forEach((input) => { input.checked = chosen.has(`${input.name} ${input.value}`); });
      history.replaceState(history.state, '', address);
      announce(fresh.querySelector('[role="status"]')?.textContent || '');
    } catch {
      if (mine === request) location.assign(address);
    }
  };
  form.addEventListener('change', () => void show(addressOf()));
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    // The result is there already: on a phone this button leads to it.
    if (!wide.matches) box.open = false;
    page.querySelector('.field-list')?.scrollIntoView({ block: 'start', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth' });
  });
  page.addEventListener('click', (event) => {
    const link = (event.target as Element).closest<HTMLAnchorElement>('.field-chosen a, .field-apply a, .field-none a');
    if (!link || event.metaKey || event.ctrlKey || event.shiftKey) return;
    event.preventDefault();
    const inside = link.closest('.field-list');
    void show(link.href).then(() => { if (inside) box.querySelector<HTMLElement>(':scope > summary')?.focus({ preventScroll: true }); });
  });
}
