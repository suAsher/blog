/** What a reader has read, kept and marked. Without an account it is a record of
 * this browser and is never sent. For somebody who is signed in the account holds
 * it, the same here and at the desk: this is a copy of that, and what could not
 * be sent yet is marked and goes with the next page. */
import { isMember, OWN, confirmOwner, signedOut, VISITOR } from '../../reader-kit/owner';

export { isMember };
type Field = 'bookmarked' | 'read' | 'progress';
type Wait = Partial<Pick<Remote, Field>> & { at: number; review?: 'enable' | 'complete' };
export interface Item {
  title: string; at: number; progress: number;
  slug?: string; part?: string; // the heading that was being read
  trail?: string; by?: string; // the route one came by, and the step on it
  saved?: number; read?: number;
  step?: number; due?: number; // of looking at it again
  inside?: true; // only at the desk: a public page has no name for it
  wait?: Wait; // not sent yet
}
export interface Note { id: string; quote: { exact: string; prefix: string; suffix: string }; body: string; at: number; remote?: number; wait?: true; gone?: true }
interface Remote { bookmarked: boolean; read: boolean; progress: number; updatedAt: number; fieldRevisions: Record<string, number>; review?: { enabled: boolean; step: number; dueAt: string | null } }
interface Visit { at: number; slug?: string; part?: string; trail?: string; step?: string }

const MOST = 600, DAY = 86400000;
/** Days until an article is worth another look; each time it was still known, the next one. */
export const AGAIN = [3, 7, 21, 60];
const id = /^[0-9a-f]{32}$/;
const store = () => (isMember() ? OWN : VISITOR);

const get = <T>(key: string): Record<string, T> => {
  try { const value = JSON.parse(localStorage.getItem(key) || '{}'); return value && typeof value === 'object' && !Array.isArray(value) ? value : {}; } catch { return {}; }
};
const put = (key: string, value: unknown) => { try { localStorage.setItem(key, JSON.stringify(value)); return true; } catch { return false; } };
const told = () => dispatchEvent(new CustomEvent('asher:shelf'));

const within = (key: string) => { const all = get<Item>(key); for (const one of Object.keys(all)) if (!id.test(one) || typeof all[one]?.at !== 'number') delete all[one]; return all; };
export const items = () => within(store().items);
export const item = (key: string): Item | undefined => items()[key];

/** Changes one record. The oldest that nobody kept make room. */
export function change(key: string, title: string, patch: Partial<Item>) {
  const all = items(), now: Item = { ...(all[key] || { title, at: Date.now(), progress: 0 }), title, ...patch };
  all[key] = now;
  const keys = Object.keys(all);
  if (keys.length > MOST) keys.filter((name) => !all[name].saved && !all[name].read && !all[name].wait).sort((a, b) => all[a].at - all[b].at).slice(0, keys.length - MOST).forEach((name) => delete all[name]);
  put(store().items, all);
  told();
  return now;
}
/** Empties the record of a visitor. That of an account is not this page's to empty. */
export function forget() {
  try { localStorage.removeItem(VISITOR.items); localStorage.removeItem(VISITOR.notes); } catch { /* There was nothing. */ }
  told();
}

/** The public articles by number: title and chapter. */
let named: Promise<Record<string, [string, string]>> | undefined;
export const names = (): Promise<Record<string, [string, string]>> => (named ||= fetch('/blog/me/titles.json').then((response) => { if (!response.ok) throw new Error(String(response.status)); return response.json(); }).catch((error) => { named = undefined; throw error; }));

/* The account. A session that has run out turns this back into a visitor's record. */
const ask = async (path: string, method = 'GET', body?: unknown) => {
  const response = await fetch(path, { method, credentials: 'same-origin', redirect: 'manual', headers: body ? { 'Content-Type': 'application/json' } : undefined, body: body ? JSON.stringify(body) : undefined, keepalive: method !== 'GET' });
  if (response.status === 401 || response.type === 'opaqueredirect') { signedOut(); told(); throw new Error('signed out'); }
  const answer = response.status === 204 ? {} : await response.json().catch(() => ({}));
  if (!response.ok) throw Object.assign(new Error(answer.error?.message || String(response.status)), { status: response.status });
  return answer.data;
};
let remote: Record<string, Remote> | undefined, asked: Promise<void> | undefined;

/** The desk keeps its own list of what it has yet to send. A page left in a hurry
 * may have some; sending them twice does no harm, each has a number of its own. */
async function sendDesk() {
  try {
    const waiting = JSON.parse(localStorage.getItem('asher-reading-sync-v1') || '{}').outbox as { opId: string; key: string; base: object; patch: object }[] | undefined;
    if (waiting?.length) await ask('/api/reading-state', 'POST', { operations: waiting.slice(0, 32).map(({ opId, key, base, patch }) => ({ opId, key, base, patch })) });
  } catch (error) { if ((error as Error).message === 'signed out') throw error; }
}

/** Takes over what the account knows. Says whether there is one. */
export async function join(): Promise<boolean> {
  if (!isMember()) return false;
  asked ||= (async () => {
    const session = await fetch('/auth/session', { credentials: 'same-origin', cache: 'no-store' }).then((response) => response.json()) as { authenticated?: boolean; user?: { id: string; role: string; elder: boolean } };
    if (!session.authenticated || !session.user) { signedOut(); told(); throw new Error('signed out'); }
    role = session.user.role;
    if (session.user.id && confirmOwner(session.user)) told();
    await sendDesk();
    const [state, places] = await Promise.all([ask('/api/reading-state'), ask('/api/places').catch(() => ({ visits: {} }))]);
    remote = state.entries || {};
    const visits = places.visits as Record<string, Visit>, before = items();
    // The account knows numbers only. A name is asked for once, and is needed
    // before an article can stand under 接着读. Nothing may be waited for after
    // this: what the reader does in the meantime must not be written over.
    const nameless = [...Object.keys(remote!), ...Object.keys(visits), ...Object.keys(before)].some((key) => id.test(key) && !before[key]?.title && !before[key]?.inside);
    const titles = nameless ? await names().catch(() => undefined) : undefined, all = items();
    for (const [key, entry] of Object.entries(remote!)) {
      if (!id.test(key) || !(entry.bookmarked || entry.read || entry.progress || all[key])) continue;
      const own = all[key] || { title: '', at: visits[key] ? 0 : entry.updatedAt || 0, progress: 0 }, wait = own.wait;
      const says = <T>(field: Field, value: T) => (wait?.[field] === undefined ? value : wait[field] as T);
      own.progress = wait?.progress === undefined ? Math.round(entry.progress || 0) : Math.max(wait.progress, Math.round(entry.progress || 0));
      if (says('bookmarked', entry.bookmarked)) own.saved ||= entry.updatedAt || Date.now(); else delete own.saved;
      if (says('read', entry.read)) own.read ||= entry.updatedAt || Date.now(); else delete own.read;
      if (entry.review?.enabled && entry.review.dueAt) { own.step = entry.review.step; own.due = Date.parse(entry.review.dueAt); } else { delete own.step; delete own.due; }
      all[key] = own;
    }
    // Something the account has never heard of was kept here while it could not be told.
    for (const [key, own] of Object.entries(all)) if (!remote![key] && !own.wait && (own.saved || own.read || own.progress)) own.wait = { at: own.at, ...(own.saved ? { bookmarked: true } : {}), ...(own.read ? { read: true } : {}), ...(own.progress ? { progress: own.progress } : {}) };
    for (const [key, visit] of Object.entries(visits)) if (id.test(key) && visit.at >= (all[key]?.at || 0)) { const { step, ...where } = visit; all[key] = { ...(all[key] || { title: '', progress: 0 }), slug: undefined, part: undefined, trail: undefined, ...where, by: step }; }
    const later = Object.fromEntries(Object.entries(all).filter(([key, one]) => one.slug && one.at > (visits[key]?.at || 0)).sort((a, b) => b[1].at - a[1].at).slice(0, 60).map(([key, one]) => [key, visitOf(one)]));
    if (titles) for (const [key, one] of Object.entries(all)) if (!one.title) { if (titles[key]) { one.title = titles[key][0]; delete one.inside; } else one.inside = true; }
    put(OWN.items, all);
    told();
    if (Object.keys(later).length) void ask('/api/places', 'PUT', { visits: later }).catch(() => undefined);
  })();
  try { await asked; } catch { asked = undefined; return false; }
  void flush();
  return true;
}
const visitOf = (one: Item): Visit => ({ at: one.at, slug: one.slug, part: one.part, trail: one.trail, step: one.by });
/** Tells the account where one is, and by which route. */
export async function here(key: string) {
  const one = item(key);
  if (one && await join()) try { await ask('/api/places', 'PUT', { visits: { [key]: visitOf(one) } }); } catch { /* The next page tells it. */ }
}

/** Notes one change for the account and sends it. What cannot be sent stays here,
 * marked, and goes with the next page; nothing is dropped. */
export async function tell(key: string, patch: Omit<Wait, 'at'>) {
  if (!isMember()) return;
  const all = items();
  if (!all[key]) return;
  all[key].wait = { ...all[key].wait, ...patch, at: Date.now() };
  put(OWN.items, all);
  if (await join()) await flush();
}
/** Whether this is an account that may write in the space. */
export let role = '';
let sending: Promise<number> | undefined;
/** Sends everything that waits. Says how much is still waiting. */
export const flush = (): Promise<number> => (sending ||= send().finally(() => { sending = undefined; }));
async function send(): Promise<number> {
  const waiting = () => Object.entries(items()).filter(([, one]) => one.wait);
  try {
    let size = 16;
    // Twice round: an answer may say that another device was here in between.
    for (let round = 0; round < 48 && waiting().length; round++) {
      const batch = waiting().slice(0, size);
      const operations = batch.map(([key, one]) => {
        const { at: _, review: asked, ...patch } = one.wait!, now = remote?.[key];
        const review = asked === 'complete' && !now?.review?.enabled ? 'enable' : asked; // a plan ended elsewhere begins again
        for (const field of ['bookmarked', 'read', 'progress'] as const) {
          if (patch[field] === undefined) continue;
          // Already so: then there is nothing to say. Otherwise the last hand decides.
          if (now && (now[field] === patch[field] || field === 'progress' && now.progress >= patch.progress!)) delete patch[field];
        }
        const all = { ...patch, ...(review ? { reviewAction: review } : {}) } as Record<string, unknown>;
        return { opId: crypto.randomUUID(), key, base: Object.fromEntries(Object.keys(all).map((name) => { const field = name === 'reviewAction' ? 'review' : name; return [field, now?.fieldRevisions[field] || 0]; })), patch: all };
      }).filter((one) => Object.keys(one.patch).length);
      const again = new Set<string>();
      try {
        if (operations.length) for (const result of (await ask('/api/reading-state', 'POST', { operations })).results as { key: string; entry: Remote; conflicts: string[] }[]) { (remote ||= {})[result.key] = result.entry; if (result.conflicts.length) again.add(result.key); }
      } catch (error) {
        // One that the server cannot take must not hold up the others.
        const status = (error as { status?: number }).status || 0;
        if (![400, 404, 409, 413].includes(status)) throw error;
        if (batch.length > 1) { size = 1; continue; }
      }
      const all = items();
      for (const [key, one] of batch) if (all[key]?.wait && !again.has(key) && all[key].wait!.at === one.wait!.at) delete all[key].wait;
      put(OWN.items, all);
    }
    for (const [key, list] of Object.entries(get<Note[]>(OWN.notes))) for (const note of list) if (!note.remote || note.wait || note.gone) await sendNote(key, note);
  } catch { /* It keeps its mark. */ }
  const left = waiting().length + Object.values(get<Note[]>(OWN.notes)).flat().filter((note) => !note.remote || note.wait || note.gone).length;
  told();
  return left;
}

/* Notes */
export const notes = (key: string) => (get<Note[]>(store().notes)[key] || []).filter((note) => note?.quote?.exact && !note.gone);
export const allNotes = (): Record<string, Note[]> => Object.fromEntries(Object.keys(get<Note[]>(store().notes)).map((key) => [key, notes(key)]));
const keepNote = (key: string, was: string, note?: Note) => {
  const all = get<Note[]>(store().notes), list = (all[key] || []).filter((one) => one.id !== was && one.id !== note?.id);
  if (note) list.push(note);
  if (list.length) all[key] = list; else delete all[key];
  put(store().notes, all); told();
};
async function sendNote(key: string, note: Note) {
  try {
    if (note.gone) { if (note.remote) await ask(`/api/annotations/${note.id}`, 'DELETE', { version: note.remote }); keepNote(key, note.id); return; }
    const kept = note.remote
      ? await ask(`/api/annotations/${note.id}`, 'PUT', { version: note.remote, body: note.body, color: 'amber' })
      : await ask('/api/annotations', 'POST', { documentId: key, quote: note.quote, body: note.body, color: 'amber' });
    keepNote(key, note.id, { id: kept.id, quote: note.quote, body: note.body, at: note.at, remote: kept.version });
  } catch (error) {
    const status = (error as { status?: number }).status;
    // It is gone on the server, or was changed there: the words are kept as a new note, never lost.
    if (status === 404 && note.gone) keepNote(key, note.id);
    else if ((status === 404 || status === 409) && note.remote && note.body) keepNote(key, note.id, { ...note, id: crypto.randomUUID(), remote: undefined, wait: true });
    else throw error;
  }
}
interface Kept { id: string; documentId: string; quote: Note['quote']; body: string; version: number; updatedAt: string }
const fromAccount = (list: Kept[], own: Note[]) => {
  const mine = own.filter((note) => !note.remote || note.wait || note.gone), held = new Set(mine.map((note) => note.id));
  return [...list.filter((one) => !held.has(one.id)).map((one) => ({ id: one.id, quote: one.quote, body: one.body, at: Date.parse(one.updatedAt) || 0, remote: one.version })), ...mine];
};
export async function joinNotes(key?: string) {
  if (!(await join())) return;
  await flush();
  try {
    const list = (await ask(`/api/annotations?${key ? `documentId=${key}` : 'all=1'}`)).annotations as Kept[], all = get<Note[]>(OWN.notes);
    for (const one of key ? [key] : new Set([...Object.keys(all), ...list.map((note) => note.documentId)])) {
      const now = fromAccount(list.filter((note) => note.documentId === one), all[one] || []);
      if (now.length) all[one] = now; else delete all[one];
    }
    put(OWN.notes, all); told();
  } catch { /* The ones of this browser remain. */ }
}
export async function saveNote(key: string, note: Note) {
  const mark: Note = isMember() ? { ...note, wait: true } : note;
  keepNote(key, note.id, mark);
  if (isMember() && await join()) await flush();
}
export async function dropNote(key: string, note: Note) {
  keepNote(key, note.id, isMember() && note.remote ? { ...note, gone: true } : undefined);
  if (isMember() && await join()) await flush();
}

/* What was kept here before signing in. It is somebody's, but not certainly this
 * account's: a shared computer has one browser. So it is asked, never assumed. */
const PASSED = 'asher-visitor-passed';
export function before() {
  const all = Object.values(within(VISITOR.items)).filter((one) => one.saved || one.read || one.progress >= 5), marks = Object.values(get<Note[]>(VISITOR.notes)).flat().length;
  const last = Math.max(0, ...all.map((one) => one.at));
  if (!isMember() || !(all.length || marks) || last <= Number(localStorage.getItem(PASSED) || 0)) return undefined;
  return { read: all.length, saved: all.filter((one) => one.saved).length, notes: marks };
}
export const passOver = () => { try { localStorage.setItem(PASSED, String(Date.now())); } catch { /* It asks again. */ } told(); };
export async function takeIn(): Promise<number> {
  if (!(await join())) return -1;
  const all = items(), old = within(VISITOR.items), marks = get<Note[]>(OWN.notes);
  for (const [key, one] of Object.entries(old)) {
    const own = all[key];
    all[key] = { ...one, ...own, title: one.title || own?.title, at: Math.max(one.at, own?.at || 0), progress: Math.max(one.progress, own?.progress || 0), saved: own?.saved || one.saved, read: own?.read || one.read, due: own?.due, step: own?.step,
      wait: { ...own?.wait, at: Date.now(), ...(one.saved ? { bookmarked: true } : {}), ...(one.read ? { read: true } : {}), ...(one.progress ? { progress: Math.max(one.progress, own?.progress || 0) } : {}) } };
  }
  for (const [key, list] of Object.entries(get<Note[]>(VISITOR.notes))) marks[key] = [...(marks[key] || []), ...list.filter((note) => !(marks[key] || []).some((other) => other.quote.exact === note.quote.exact && other.body === note.body)).map((note) => ({ ...note, remote: undefined, wait: true as const }))];
  // First written down under the account, then taken from the visitor.
  if (!put(OWN.items, all) || !put(OWN.notes, marks)) return -1;
  forget();
  return flush();
}

/* Looking again. For an account it is the plan the desk keeps. */
export const due = (now = Date.now()) => Object.entries(items()).filter(([, one]) => one.read && (isMember() ? one.due! <= now : (one.due || one.read + AGAIN[0] * DAY) <= now));
export function again(key: string, known: boolean) {
  const one = item(key);
  if (!one) return;
  const step = known ? Math.min((one.step || 0) + 1, AGAIN.length - 1) : 0;
  change(key, one.title, { step, due: Date.now() + (isMember() ? (known ? [1, 3, 7, 30][step] : 1) : AGAIN[step]) * DAY });
  void tell(key, { review: known ? 'complete' : 'enable' });
}
export const ago = (at: number) => { const days = Math.floor((Date.now() - at) / DAY); return days < 1 ? '今天' : days < 2 ? '昨天' : days < 30 ? `${days} 天前` : days < 365 ? `${Math.floor(days / 30)} 个月前` : '一年多以前'; };
