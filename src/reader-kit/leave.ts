import { beginLogout, clearPrivateSession, releaseLogoutIntent } from '../lib/auth-lifecycle';
import { announce, control, make } from './dom';
import { DRAFTS, isLeaving, isMember, pageOwner, pending, putAside, putAway, signedOut } from './owner';

/** Signing out, the same on the public pages and at the desk.
 *
 * What was written is stored first, the server is told next, and only when it
 * has ended the session is this browser's copy put away. Without a connection
 * nothing is pretended: the reader waits, locks the device, or stays. Both of the
 * first go on by themselves once there is a connection, on whatever page. */
const LEFT = 'asher-leaving-v1';
interface Left { id: string; mode: 'wait' | 'lock'; then: string }
const read = (): Left | undefined => { try { const left = JSON.parse(localStorage.getItem(LEFT) || 'null'); return left && typeof left.id === 'string' && /^(?:wait|lock)$/.test(left.mode) ? left : undefined; } catch { return undefined; } };
/** Whoever has chosen to leave is not shown their things any more, whether or not
 * the server has heard of it. They come back only if the leaving is given up. */
const publicPage = () => location.pathname.startsWith('/blog/');
const cover = (on: boolean) => { document.documentElement.classList.remove('is-leaving', 'is-leaving-page'); if (on) document.documentElement.classList.add(publicPage() ? 'is-leaving-page' : 'is-leaving'); };
const write = (left?: Left) => { try { if (left) localStorage.setItem(LEFT, JSON.stringify(left)); else localStorage.removeItem(LEFT); } catch { /* It holds for this page. */ } };

export interface Desk {
  /** Sends everything that has not reached the account. */
  send: () => Promise<unknown>;
  /** Takes what is private off this page, which stays open without a connection. */
  strip: () => void;
  /** Where one is afterwards. */
  after: string;
}
let desk: Desk | undefined, busy = false, timer: ReturnType<typeof setTimeout> | undefined;

/** Whether the server can be reached at all, and who it says is signed in. */
async function session(): Promise<{ id: string } | null | undefined> {
  if (navigator.onLine === false) return undefined;
  try {
    const answer = await fetch('/auth/session', { credentials: 'same-origin', cache: 'no-store', signal: AbortSignal.timeout(5000) });
    if (!answer.ok) return undefined;
    const { authenticated, user } = await answer.json() as { authenticated?: boolean; user?: { id?: string } };
    return authenticated ? { id: user?.id || '' } : null;
  } catch { return undefined; }
}
const end = async () => { try { return (await fetch('/auth/logout', { method: 'POST', credentials: 'same-origin', signal: AbortSignal.timeout(10000) })).ok; } catch { return false; } };

/* What the page says of it, for as long as it lasts. */
let bar: HTMLElement | undefined;
function say(text: string, ...acts: HTMLButtonElement[]) {
  bar?.remove();
  bar = make('div', 'leave-bar');
  bar.setAttribute('role', 'status');
  bar.append(make('p', '', text), ...acts);
  document.body.append(bar);
}
const hush = () => { bar?.remove(); bar = undefined; };
function ask(title: string, text: string, acts: [string, string][]): Promise<string> {
  const box = make('dialog', 'leave-dialog'), head = make('h2', '', title), row = make('div', 'dialog-actions');
  head.id = 'leave-title'; box.setAttribute('aria-labelledby', head.id);
  return new Promise((resolve) => {
    // Answered at once, not when the browser gets round to saying that the box is closed.
    const answer = (value: string) => { resolve(value); box.close(); box.remove(); };
    row.append(...acts.map(([value, name]) => control(name, '', () => answer(value))));
    box.append(head, make('p', '', text), row);
    box.addEventListener('close', () => { resolve('stay'); box.remove(); });
    document.body.append(box); box.showModal();
  });
}
/** What is still on its way, in words. */
const what = () => { const { waiting, clashes, drafts } = pending(); return [waiting ? `${waiting} 项还没存到账号` : '', clashes ? `${clashes} 条有两个版本，等你选一个` : '', drafts ? `${drafts} 条批注还没写完` : ''].filter(Boolean).join('，'); };
const CLASHES = '/library/?tab=notes';
/** Where the words are that were not finished: in their article, or in the list of several. */
const unfinished = () => { try { const at = new Set(Object.values(JSON.parse(localStorage.getItem(DRAFTS) || '{}') as Record<string, { document?: string }>).map((one) => one.document)); const [only] = at; if (at.size === 1 && /^[0-9a-f]{32}$/.test(only || '')) return `/articles/${only}/#annotations`; } catch { /* The list has them. */ } return CLASHES; };

/** Asks every open page to store what is being written, and gives it a moment. */
async function gather() {
  dispatchEvent(new CustomEvent('asher:gather'));
  try { const all = new BroadcastChannel('asher-pages'); all.postMessage('gather'); setTimeout(() => all.close(), 1000); } catch { /* Then each page keeps it for its own account. */ }
  await new Promise((resolve) => setTimeout(resolve, 300));
}
try { new BroadcastChannel('asher-pages').addEventListener('message', (event) => { if (event.data === 'gather') dispatchEvent(new CustomEvent('asher:gather')); }); } catch { /* As above. */ }

/** The session is over: now the copy in this browser goes, and so does this page. */
async function gone(then: string) {
  putAside();
  const cleared = await clearPrivateSession('logout');
  putAway(false); signedOut(true); write();
  // The same page once more is no visit of its own: it is loaded again, not opened.
  if (cleared && then === location.pathname + location.search) { history.replaceState(null, '', then); location.reload(); } else location.replace(cleared ? then : '/login/?reason=logout&cleanup=incomplete');
}
/** Locks this device at once. The server hears of it as soon as it can be reached. */
async function lock(then: string) {
  const id = pageOwner();
  clearTimeout(timer);
  putAside();
  write({ id, mode: 'lock', then });
  const cleared = await clearPrivateSession('logout');
  putAway(false); signedOut(true);
  desk?.strip();
  locked(cleared);
}
function locked(cleared = true) {
  say(`已锁定，私人内容已经从这台设备收起。联网后会自动完成退出。${cleared ? '' : '离线资料没能清干净，请关掉这个网站的其他标签页。'}`, control('现在再试', '', () => void resume()));
  again();
}
function waiting(left: Left) {
  write(left); cover(true);
  say(`正在等网络：连上以后先把${what() || '记录'}存好，再退出。`, control('取消退出', '', () => { write(); cover(false); hush(); clearTimeout(timer); announce('已取消，仍然登录着'); }), control('先锁定这台设备', '', () => void lock(left.then)));
  again();
}
const again = () => { clearTimeout(timer); timer = setTimeout(() => void resume(), 15000); };

/** Signs out. `then` is where one goes afterwards. */
export async function leave(then = desk?.after || '/login/?reason=logout') {
  if (busy || !desk) return;
  busy = true; clearTimeout(timer);
  let over = false;
  try {
    await gather();
    cover(true);
    for (;;) {
      say('正在存好记录，然后退出…');
      const there = await session();
      if (there === undefined) {
        hush();
        const choice = await ask('断网了，还没有退出', `现在连不上服务器，账号还登录着。${what() ? `另外有${what()}，先留在这个浏览器里，只有你的账号能看到。` : ''}两种退出都会马上收起私人内容，联网后自动完成。锁定还会清掉这台设备上的副本，不能取消。`, [['wait', '等联网，存好再退出'], ['lock', '先锁定这台设备'], ['stay', '不退出']]);
        if (choice === 'wait') waiting({ id: pageOwner(), mode: 'wait', then }); else if (choice === 'lock') await lock(then); else write();
        return;
      }
      // Somebody else has signed in since, in another tab: nothing is sent to them, and nothing of theirs is ended.
      if (there?.id && /^[0-9a-f]{32}$/.test(pageOwner()) && there.id !== pageOwner()) { write(); hush(); try { localStorage.setItem('asher-member', there.id); } catch { /* The page finds out by itself. */ } putAside(); void beginAgain(desk.strip); return; }
      if (there) await desk.send();
      const { total, clashes, waiting: late } = pending();
      if (there && total) {
        hush();
        // Words that were not finished are not stored by trying again: they are to be written on.
        const only = !late && !clashes;
        const choice = await ask('还有记录没有存到账号', `${what()}。先退出的话，它们留在这个浏览器里，别的账号和游客都看不到，等你下次在这里登录再处理。`, [...(clashes ? [['look', '去处理']] : only ? [['look', '继续编辑']] : [['again', '再试一次']]) as [string, string][], ['keep', '先退出，下次登录时补存'], ['stay', '不退出']]);
        if (choice === 'stay') { write(); return; }
        if (choice === 'look') { write(); location.assign(only ? unfinished() : CLASHES); return; }
        if (choice === 'again') continue;
      }
      say('正在退出…');
      // From here a late "not signed in" is expected, and is no reason to leave before all is put away.
      beginLogout(); isLeaving(true);
      if (there && !await end()) {
        // The connection went in between, or the server did not answer: it is asked again.
        releaseLogoutIntent(); isLeaving(false); hush();
        const choice = await ask('服务器没有回应，还没有退出', '账号还登录着。可以再试一次，也可以先锁定这台设备，连上以后自动完成退出。', [['again', '再试一次'], ['lock', '先锁定这台设备'], ['stay', '不退出']]);
        if (choice === 'again') continue;
        if (choice === 'lock') await lock(then); else write();
        return;
      }
      over = true;
      await gone(then);
      return;
    }
  } finally { busy = false; if (!over && read()?.mode !== 'wait') cover(false); }
}

/** Goes on with a sign-out that a missing connection has held up. Every page does
 * so when it opens, before it shows anything of the account. What was chosen may
 * change while the server is being asked, here or in another tab: the latest holds. */
let resuming = false;
/** The lock has been settled with the server, by this page or by another tab:
 * every page that was closed for it goes on, none stays behind. */
function settled() {
  hush(); clearTimeout(timer);
  document.documentElement.classList.remove('is-locked');
  if (!location.pathname.startsWith('/blog/')) location.replace('/login/?reason=logout'); else if (document.body.dataset.stripped !== undefined) location.reload(); else announce('已退出登录');
}
async function resume() {
  const left = read();
  if (!left || busy || resuming) return;
  resuming = true;
  const same = () => { const now = read(); return Boolean(now && !busy && now.id === left.id && now.mode === left.mode); };
  try {
    if (left.mode === 'wait' && (!isMember() || pageOwner() !== left.id)) { write(); cover(false); hush(); return; }
    if (left.mode === 'wait' && !bar) say('正在完成刚才的退出…', control('取消退出', '', () => { write(); cover(false); hush(); clearTimeout(timer); announce('已取消，仍然登录着'); }));
    const there = await session();
    if (!same()) return;
    if (left.mode === 'wait') { if (there === undefined) waiting(left); else { hush(); resuming = false; await leave(left.then); } return; }
    if (there === undefined) { locked(); return; }
    // Somebody else has signed in since: their session is not this one's to end.
    const another = Boolean(there && left.id && there.id && there.id !== left.id && left.id !== '1');
    if (there && !another && !await end()) { locked(); return; }
    if (read()?.mode !== 'lock') { if (!read() && document.body.dataset.stripped !== undefined) settled(); return; }
    write();
    if (another) { hush(); clearTimeout(timer); document.documentElement.classList.remove('is-locked'); location.reload(); return; }
    settled();
  } finally { resuming = false; }
}
export function initLeave(options: Desk) {
  desk = options;
  if (read()?.mode === 'wait' && isMember()) cover(true);
  if (read()) void resume();
  addEventListener('online', () => void resume());
  // Chosen in another tab.
  addEventListener('storage', (event) => {
    if (event.key !== LEFT) return;
    if (event.newValue) { if (read()?.mode === 'wait' && isMember()) void resume(), cover(true); return; }
    cover(false); if (document.body.dataset.stripped !== undefined || document.documentElement.classList.contains('is-locked')) settled(); else if (bar) { hush(); clearTimeout(timer); }
  });
}

/** Another account, or none, is signed in now. The page begins again for it; as
 * long as that cannot be loaded, what it showed of the one before is taken away. */
export async function beginAgain(strip: () => void) {
  strip();
  if (await session() !== undefined) { location.reload(); return; }
  if (!read()) say('这一页是给刚才登录的账号打开的，私人内容已经收起。联网后会重新载入。');
  const retry = () => void session().then((there) => { if (there !== undefined) location.reload(); });
  addEventListener('online', retry); setInterval(retry, 15000);
}
/** Whether a lock is still to be told to the server. */
export const isLocked = () => read()?.mode === 'lock';
