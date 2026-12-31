import { make } from '../../reader-kit/dom';
import { openMenu } from '../feel/layers';
import { keepPlace } from '../place';
import { leave } from '../../reader-kit/leave';
import { join, look, role, waitingRequests, whoAmI } from './shelf';

const ROLES: Record<string, string> = { admin: '管理员', editor: '编辑', reader: '读者' };
/** The page stays where it is, also without a connection. */
const go = (then: string) => { keepPlace(); void leave(then); };

export function initAccount(enter: HTMLAnchorElement, below: HTMLAnchorElement[]) {
  const label = enter.lastElementChild!;
  const name = () => {
    const who = whoAmI();
    if (!who) return;
    label.textContent = who;
    enter.classList.toggle('has-waiting', waitingRequests > 0);
    enter.setAttribute('aria-label', `${who}，${ROLES[role] || ''}，打开账号菜单`);
    enter.title = `${who}（${ROLES[role] || ''}）`;
  };
  enter.classList.add('is-in');
  enter.setAttribute('role', 'button'); enter.setAttribute('aria-haspopup', 'menu');
  void join().then(name); addEventListener('asher:shelf', name);
  enter.addEventListener('keydown', (event) => { if (event.key === ' ') { event.preventDefault(); enter.click(); } });
  enter.addEventListener('click', (event) => {
    if (event.metaKey || event.ctrlKey || event.shiftKey) return;
    event.preventDefault();
    void look(true);
    const here = location.pathname + location.search, open = (to: string) => () => location.assign(to);
    openMenu(enter, whoAmI() ? `${whoAmI()}，${ROLES[role] || ''}` : '我的账号', [
      ...(waitingRequests ? [{ name: `${waitingRequests} 个账号申请`, choose: open('/account/#requests') }] : []),
      { name: '我的阅读', choose: open('/blog/me/') }, { name: role === 'reader' ? '我的书架' : '工作台', choose: open(role === 'reader' ? '/library/' : '/') }, { name: '账号设置', choose: open('/account/') },
      { name: '切换账号', choose: () => go(`/login/?next=${encodeURIComponent(here)}`) }, { name: '退出登录', choose: () => go(here) },
    ], whoAmI() ? `${whoAmI()} · ${ROLES[role] || ''}` : '');
  });
  for (const link of below) { const out = make('button', '', '退出登录'); out.type = 'button'; out.addEventListener('click', () => go(location.pathname + location.search)); link.replaceWith(out); }
}
