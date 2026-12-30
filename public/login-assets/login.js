(() => {
  const form = document.getElementById('login-form');
  const username = document.getElementById('username');
  const password = document.getElementById('password');
  const reveal = document.getElementById('password-toggle');
  const submit = document.getElementById('login-submit');
  const error = document.getElementById('login-error');
  const caps = document.getElementById('caps-lock');
  const params = new URLSearchParams(location.search);

  function safeDestination(value) {
    if (!value || !value.startsWith('/') || value.startsWith('//') || /[\\\u0000-\u001f\u007f]/.test(value)) return '/';
    try {
      const decoded = decodeURIComponent(value);
      if (decoded.startsWith('//') || /[\\\u0000-\u001f\u007f]/.test(decoded)) return '/';
      const url = new URL(value, location.origin);
      if (url.origin !== location.origin || /^\/(login|auth)(\/|$)/.test(url.pathname)) return '/';
      return url.pathname + url.search + url.hash;
    } catch { return '/'; }
  }
  const destination = safeDestination(params.get('next'));
  const cut = destination.indexOf('#');
  const next = cut < 0 ? destination : destination.slice(0, cut);
  // The browser carries the section of a shared link to this page, but not onwards.
  // Keep it in the address: moving to the form by keyboard replaces the hash, and
  // a reload would then have nothing left to return to.
  const section = value => /^#[^\s#]{1,300}$/.test(value) && value !== '#login-title' ? value : '';
  const anchor = section(location.hash) || section(cut < 0 ? '' : destination.slice(cut));
  if (anchor && next !== '/' && next + anchor !== destination) {
    params.set('next', next + anchor);
    history.replaceState(null, '', `${location.pathname}?${params}${location.hash}`);
  }
  const withAnchor = url => anchor && url === next && !url.includes('#') ? url + anchor : url;
  // The mark reloads this page; keep where the reader was going.
  if (next !== '/') document.querySelector('.login-header .brand')?.setAttribute('href', '/login/?' + new URLSearchParams({ next }) + anchor);
  // Several tabs can wait here at once: say what each of them leads back to.
  // Only the kind of page is named, never a title the visitor may not see.
  const path = next.split(/[?#]/)[0];
  const purpose = [
    [/^\/articles\/[^/]+\/?$/, '继续阅读文章'], [/^\/blog\/[0-9a-f]{32}\/?$/, '回到刚才那篇文章，接着读'], [/^\/blog\/me\/?$/, '回到我的阅读'], [/^\/blog\/learn\/?$/, '回到学习'], [/^\/articles\/?$/, '返回文章列表'], [/^\/learn\//, '返回学习路线'],
    [/^\/manage\//, '返回写作空间'], [/^\/inbox\//, '返回资料收件箱'], [/^\/workspaces\//, '返回专题'],
    [/^\/lab\//, '返回实验室'], [/^\/library\//, '返回我的书架'], [/^\/search\//, '返回段落检索'], [/^\/graph\//, '返回知识星图'],
  ].find(([pattern]) => pattern.test(path))?.[1];
  if (purpose) {
    document.getElementById('login-purpose').textContent = `登录后${purpose}。`;
    document.title = `登录后${purpose} · asher`;
  }
  // The name above the cover can wrap when type is enlarged; the cover starts below it.
  const header = document.querySelector('.login-header');
  if (header && 'ResizeObserver' in window)
    new ResizeObserver(() => document.documentElement.style.setProperty('--header', `${Math.ceil(header.getBoundingClientRect().height)}px`)).observe(header);
  // A keyboard or a smaller window must not push the field being typed in out of sight.
  const keepVisible = () => {
    const field = document.activeElement;
    if (!field?.matches('#login-form input')) return;
    const { top, bottom } = field.getBoundingClientRect();
    if (top < 8 || bottom > (window.visualViewport?.height ?? innerHeight) - 8) field.scrollIntoView({ block: 'center', behavior: 'instant' });
  };
  (window.visualViewport ?? window).addEventListener('resize', keepVisible);
  reveal?.addEventListener('click', () => {
    const visible = password.type === 'password';
    password.type = visible ? 'text' : 'password';
    reveal.setAttribute('aria-label', visible ? '隐藏密码' : '显示密码');
    reveal.setAttribute('aria-pressed', String(visible));
  });
  password?.addEventListener('keyup', event => { caps.hidden = !event.getModifierState('CapsLock'); });
  password?.addEventListener('blur', () => { caps.hidden = true; });
  if (params.get('reason') === 'logout') document.getElementById('session-message').hidden = false;
  if (params.get('cleanup') === 'incomplete') document.getElementById('cleanup-warning').hidden = false;

  function showError(message, invalid = false) {
    error.textContent = message;
    error.hidden = false;
    username.setAttribute('aria-invalid', String(invalid));
    password.setAttribute('aria-invalid', String(invalid));
  }
  // The next page must know at once who has signed in: what this browser holds of
  // another account is put away before anything of it is shown.
  async function remember() {
    try {
      const answer = await fetch('/auth/session', { credentials: 'same-origin', cache: 'no-store', signal: AbortSignal.timeout(4000) });
      const { user } = await answer.json();
      if (localStorage.getItem('asher-member') === '1' && !localStorage.getItem('asher-owner-v1')) localStorage.setItem('asher-owner-v1', '1');
      if (user?.id) localStorage.setItem('asher-member', user.id);
    } catch { /* The next page finds out by itself. */ }
  }
  form?.addEventListener('submit', async event => {
    event.preventDefault();
    if (submit.disabled) return;
    error.hidden = true;
    if (!username.value.trim() || !password.value) {
      showError('请输入账号和密码。');
      (!username.value.trim() ? username : password).focus();
      return;
    }
    username.removeAttribute('aria-invalid');
    password.removeAttribute('aria-invalid');
    submit.disabled = true;
    submit.classList.add('is-loading');
    submit.querySelector('.submit-label').textContent = '正在登录…';
    form.setAttribute('aria-busy', 'true');
    try {
      // From here on the pages of whoever was here before belong to nobody, and send nothing.
      try { localStorage.removeItem('asher-member'); } catch { /* Nothing was kept. */ }
      const response = await fetch('/auth/login', {
        method: 'POST', credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: username.value.trim(), password: password.value, remember: document.getElementById('remember').checked, next }),
        signal: AbortSignal.timeout(15000),
      });
      const result = await response.json();
      if (response.ok && result.ok === true) {
        password.value = '';
        try { localStorage.removeItem('asher-leaving-v1'); } catch { /* Nothing was kept. */ }
        await remember();
        location.replace(withAnchor(safeDestination(result.redirect || next)));
        return;
      }
      if (response.status === 429) showError('尝试次数过多，请稍后再试。');
      else if (response.status === 401) showError('账号或密码不正确，请重新输入。', true);
      else showError('暂时无法登录，请稍后重试。');
    } catch { showError('暂时无法连接，请检查网络后重试。'); }
    finally {
      submit.disabled = false;
      submit.classList.remove('is-loading');
      submit.querySelector('.submit-label').textContent = '登录';
      form.removeAttribute('aria-busy');
    }
  });
  // This device was locked while there was no connection: that session ends first,
  // or this page would lead straight back into it.
  async function finishLeaving() {
    try {
      const left = JSON.parse(localStorage.getItem('asher-leaving-v1') || 'null');
      if (left?.mode !== 'lock') return;
      const answer = await fetch('/auth/logout', { method: 'POST', credentials: 'same-origin', signal: AbortSignal.timeout(10000) });
      if (!answer.ok) throw new Error();
      localStorage.removeItem('asher-leaving-v1');
      document.getElementById('session-message').hidden = false;
    } catch { showError('上次的退出还没有完成，请联网后刷新这一页。'); throw new Error('still leaving'); }
  }
  // A returning session skips the form. Static preview has no auth endpoint.
  void finishLeaving().then(() => fetch('/auth/session', { credentials: 'same-origin', signal: AbortSignal.timeout(5000) }))
    .then(response => response.ok && response.headers.get('content-type')?.includes('application/json') ? response.json() : null)
    .then(async session => { if (session?.authenticated === true) { await remember(); location.replace(withAnchor(next)); } })
    .catch(() => { /* Connection errors leave the login form fully available. */ });
})();
