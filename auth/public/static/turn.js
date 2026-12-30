/* Runs before the first paint, so that the browser's own passage from page to
   page knows where it goes: beside each other, one step in, or one step back.
   Browsers without it simply go there. */
(() => {
  const root = document.documentElement;
  const article = (path) => /^\/blog\/[0-9a-f]{32}\/$/.test(path);
  const depth = (address) => {
    const { pathname, search } = new URL(address, location.href);
    if (article(pathname)) return 2;
    return /^\/blog\/catalog\/[^/]+\/$/.test(pathname) || /[?&](q|tag|topic)=/.test(search) ? 1 : 0;
  };
  const way = (from, to, kind) => (kind === 'traverse' && depth(to) < depth(from) ? 'pop' : depth(to) > depth(from) ? 'push' : 'beside');
  const during = (transition, kind) => {
    transition.types?.add(kind);
    root.classList.add('is-turning');
    transition.finished.finally(() => root.classList.remove('is-turning'));
  };
  addEventListener('pageswap', (event) => {
    if (event.viewTransition && event.activation) during(event.viewTransition, way(location.href, event.activation.entry.url, event.activation.navigationType));
  });
  addEventListener('pagereveal', (event) => {
    const activation = globalThis.navigation?.activation;
    if (!event.viewTransition || !activation?.from?.url) return;
    // The lens has to be there already for the browser to slide it.
    const tabs = [...document.querySelectorAll('.tabs')].find((row) => row.offsetWidth), here = tabs?.querySelector('[aria-current]');
    if (here && !tabs.querySelector('.lens')) {
      const lens = document.createElement('span');
      lens.className = 'lens';
      lens.setAttribute('aria-hidden', 'true');
      lens.style.width = `${here.offsetWidth}px`;
      lens.style.transform = `translateX(${here.offsetLeft}px)`;
      tabs.prepend(lens);
      tabs.classList.add('has-lens');
    }
    during(event.viewTransition, way(activation.from.url, location.href, activation.navigationType));
  });

  /* On a phone the text of a measured article comes first: what is not covered
     stays in sight, the conditions are folded before they are ever drawn. */
  if (article(location.pathname) && matchMedia('(max-width: 640px)').matches) {
    const fold = new MutationObserver(() => {
      const conditions = document.querySelector('.conds');
      if (conditions) conditions.open = false;
      if (conditions || document.querySelector('.prose')) fold.disconnect();
    });
    fold.observe(root, { childList: true, subtree: true });
  }

  /* An article stays under the tab it was opened from, as long as the reader came from inside. */
  const KEY = 'asher-tab';
  try {
    if (!article(location.pathname)) {
      const tab = location.pathname === '/blog/field/' ? '/blog/field/' : /[?&]view=latest/.test(location.search) ? '/blog/?view=latest' : '';
      sessionStorage.setItem(KEY, tab);
    } else {
      const tab = sessionStorage.getItem(KEY);
      if (tab && document.referrer.startsWith(location.origin + '/')) {
        const watch = new MutationObserver(() => {
          const tabs = document.querySelector('.tabs');
          if (!tabs?.nextElementSibling) return;
          watch.disconnect();
          const own = [...tabs.querySelectorAll('a')].find((link) => link.getAttribute('href') === tab);
          if (!own) return;
          tabs.querySelector('[aria-current]')?.removeAttribute('aria-current');
          own.setAttribute('aria-current', 'true');
        });
        watch.observe(root, { childList: true, subtree: true });
      }
    }
  } catch { /* Without storage the article stands under 文章. */ }
})();
