// Appearance: light, dark, or following the device. Runs before first paint.
// The private space inlines this same file, so one choice covers every page.
(() => {
  const root = document.documentElement;
  const names = { light: '亮色', dark: '暗色', system: '跟随系统' };
  const device = matchMedia('(prefers-color-scheme: dark)');
  let mode = 'system';
  const read = () => {
    try {
      const saved = localStorage.getItem('asher-theme');
      return saved === 'light' || saved === 'dark' ? saved : 'system';
    } catch { return mode; }
  };
  const describe = () => {
    for (const choice of document.querySelectorAll('[data-theme-choice]'))
      choice.setAttribute('aria-pressed', String(choice.dataset.themeChoice === mode));
    for (const menu of document.querySelectorAll('[data-theme-menu]')) {
      menu.hidden = false;
      const opener = menu.querySelector('summary');
      opener?.setAttribute('aria-label', `外观：${names[mode]}`);
      if (opener) opener.title = `${opener.title.includes('账号') ? '外观与账号' : '外观'}：${names[mode]}`;
    }
  };
  const apply = next => {
    mode = next;
    const dark = mode === 'dark' || (mode === 'system' && device.matches);
    root.dataset.themeSwitching = '';
    requestAnimationFrame(() => requestAnimationFrame(() => { delete root.dataset.themeSwitching; }));
    root.dataset.themeMode = mode;
    root.dataset.theme = dark ? 'dark' : 'light';
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', dark ? '#12151e' : '#f2f4fa');
    describe();
  };
  const choose = next => {
    if (!names[next]) return;
    apply(next);
    let saved = true;
    try {
      if (next === 'system') localStorage.removeItem('asher-theme');
      else localStorage.setItem('asher-theme', next);
    } catch { saved = false; }
    document.dispatchEvent(new CustomEvent('asher:theme', { detail: { mode, saved } }));
  };
  apply(read());
  device.addEventListener('change', () => { if (mode === 'system') apply(mode); });
  addEventListener('storage', event => { if (event.key === 'asher-theme' || event.key === null) apply(read()); });
  addEventListener('pageshow', event => { if (event.persisted) apply(read()); });
  // Paper is white: light text from the dark palette would hardly show on it.
  addEventListener('beforeprint', () => { root.dataset.themeSwitching = ''; root.dataset.theme = 'light'; });
  addEventListener('afterprint', () => apply(mode));
  document.addEventListener('asher:choose-theme', event => choose(event.detail));
  document.addEventListener('DOMContentLoaded', describe);
  document.addEventListener('click', event => {
    const target = event.target instanceof Element ? event.target : null;
    const choice = target?.closest('[data-theme-choice]');
    if (choice) choose(choice.dataset.themeChoice);
    for (const menu of document.querySelectorAll('[data-theme-menu][open]')) {
      if (!choice && menu.contains(target)) continue;
      menu.open = false;
      if (choice && menu.contains(choice)) menu.querySelector('summary')?.focus();
    }
  });
  // Tabbing onwards leaves the menu, so it must not cover the field that comes next.
  document.addEventListener('focusout', event => {
    const next = event.relatedTarget;
    if (!(next instanceof Node)) return;
    for (const menu of document.querySelectorAll('[data-theme-menu][open]'))
      if (menu.contains(event.target) && !menu.contains(next)) menu.open = false;
  });
  document.addEventListener('keydown', event => {
    if (event.key !== 'Escape') return;
    for (const menu of document.querySelectorAll('[data-theme-menu][open]')) {
      menu.open = false;
      menu.querySelector('summary')?.focus();
    }
  });
})();
