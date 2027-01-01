/** What a reader has read, kept and marked. Without an account it is a record of
 * this browser and is never sent. For somebody who is signed in the account holds
 * it, the same here and at the desk: this is a copy of that, and what could not
 * be sent yet is marked and goes with the next page. */
import { announce } from '../../reader-kit/dom';
import { isMember, knowMember, OWN, claimStray, confirmOwner, signedOut, turned, VISITOR } from '../../reader-kit/owner';
import type { Spot } from '../../reader-kit/spot';
import { explicitLogoutInProgress } from '../../lib/auth-lifecycle';

export { isMember };
type Field = 'bookmarked' | 'read' | 'progress';
type Wait = Partial<Pick<Remote, Field>> & { at: number; exact?: true; review?: 'enable' | 'complete' };
export interface Item extends Spot {
  title: string; at: number; progress: number;
  pt?: number; put?: number; // when the place in the text was taken, and which of them the account has
  seen?: number; // opened then, and the account has not heard of it yet
  trail?: string; by?: string; // the route one came by, and the step on it
  saved?: number; read?: number;
  step?: number; due?: number; // of looking at it again
  cut?: number; // a visitor was shown this much of it, in hundredths; 0 is the title only
  inside?: true; // only at the desk: a public page has no name for it
  wait?: Wait; // not sent yet
}
export interface Note { id: string; quote: { exact: string; prefix: string; suffix: string }; body: string; at: number; remote?: number; wait?: true;
  gone?: number; // deleted, and when
  clash?: { body: string; at: number; version: number; gone?: true }; // what another device wrote in the meantime, or that it deleted it
}
interface Remote { bookmarked: boolean; read: boolean; progress: number; updatedAt: number; fieldRevisions: Record<string, number>; review?: { enabled: boolean; step: number; dueAt: string | null } }
interface Visit extends Spot { at: number; seen?: number; trail?: string; step?: string }

const MOST = 600, DAY = 86400000;
/** Days until an article is worth another look; each time it was still known, the next one. */
export const AGAIN = [3, 7, 21, 60];
const id = /^[0-9a-f]{32}$/;
const NOBODY = { items: '', notes: '' };
/** The record of whoever this page was opened for. Once somebody else is signed
 * in, there is none: nothing of the one is shown to, or written for, the other. */
const store = () => (turned() ? NOBODY : isMember() ? OWN : VISITOR);

const get = <T>(key: string): Record<string, T> => {
  if (!key) return {};
  try { const value = JSON.parse(localStorage.getItem(key) || '{}'); return value && typeof value === 'object' && !Array.isArray(value) ? value : {}; } catch { return {}; }
};
/** Once signing out has begun, an answer still on its way writes nothing down. */
let shut = false;
const put = (key: string, value: unknown) => { if (!key || turned() || shut && (key === OWN.items || key === OWN.notes)) return false; try { localStorage.setItem(key, JSON.stringify(value)); return true; } catch { return false; } };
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
  if (turned()) throw new Error('signed out');
  const response = await fetch(path, { method, credentials: 'same-origin', redirect: 'manual', headers: body ? { 'Content-Type': 'application/json' } : undefined, body: body ? JSON.stringify(body) : undefined, keepalive: method !== 'GET' });
  // Asked for one account, answered when another, or none, is signed in: nobody's to see.
  if (turned()) throw new Error('signed out');
  if (explicitLogoutInProgress()) throw new Error('signed out');
  if (response.status === 401 || response.type === 'opaqueredirect') { signedOut(); throw new Error('signed out'); }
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
  const fresh = !asked;
  asked ||= (async () => {
    // Taken before the record is read, so that nothing changed since is missed.
    const mark = ask('/api/pulse').then((answer) => answer.mark as string);
    mark.catch(() => undefined);
    const session = await fetch('/auth/session', { credentials: 'same-origin', cache: 'no-store' }).then((response) => response.json()) as { authenticated?: boolean; user?: { id: string; username: string; role: string; elder: boolean; waiting?: number } };
    if (turned() || explicitLogoutInProgress()) throw new Error('signed out');
    if (!session.authenticated || !session.user) { signedOut(); throw new Error('signed out'); }
    role = session.user.role; called = session.user.username; waitingRequests = session.user.waiting || 0;
    if (session.user.id) {
      const known = isMember(), was = localStorage.getItem('asher-member');
      const changed = confirmOwner(session.user);
      // Somebody else than this page was opened for: it begins again.
      if (known && was !== '1' && was !== session.user.id) { dispatchEvent(new CustomEvent('asher:account')); throw new Error('another account'); }
      knowMember();
      if (changed) told();
    }
    pulse = await mark;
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
      own.progress = wait?.exact ? wait.progress! : wait?.progress === undefined ? Math.round(entry.progress || 0) : Math.max(wait.progress, Math.round(entry.progress || 0));
      if (says('bookmarked', entry.bookmarked)) own.saved ||= entry.updatedAt || Date.now(); else delete own.saved;
      if (says('read', entry.read)) own.read ||= entry.updatedAt || Date.now(); else delete own.read;
      if (entry.review?.enabled && entry.review.dueAt) { own.step = entry.review.step; own.due = Date.parse(entry.review.dueAt); } else { delete own.step; delete own.due; }
      all[key] = own;
    }
    // Something the account has never heard of was kept here while it could not be told.
    for (const [key, own] of Object.entries(all)) if (!remote![key] && !own.wait && (own.saved || own.read || own.progress)) own.wait = { at: own.at, ...(own.saved ? { bookmarked: true } : {}), ...(own.read ? { read: true } : {}), ...(own.progress ? { progress: own.progress } : {}) };
    for (const one of Object.values(all)) if (one.slug && !one.pt) one.pt = one.at; // kept before places had a time of their own
    for (const [key, visit] of Object.entries(visits)) if (id.test(key) && visit.at > (all[key]?.pt || 0)) {
      const { at, step, ...where } = visit, own = all[key] || { title: '', at: 0, progress: 0 };
      all[key] = { ...own, block: undefined, mark: undefined, into: undefined, share: undefined, slug: undefined, part: undefined, trail: undefined, ...where, by: step, at: Math.max(own.at, at), pt: at, put: at };
    }
    // Opened on another device, if only for a look.
    for (const [key, visit] of Object.entries(visits)) if (id.test(key) && visit.seen) { const own = all[key] ||= { title: '', at: 0, progress: 0 }; own.at = Math.max(own.at, visit.seen); }
    if (titles) for (const [key, one] of Object.entries(all)) if (!one.title) { if (titles[key]) { one.title = titles[key][0]; delete one.inside; } else one.inside = true; }
    put(OWN.items, all);
    told();
  })();
  try { await asked; } catch { asked = undefined; return false; }
  if (fresh && waiting()) setTimeout(() => void push());
  return true;
}
const visitOf = (one: Item): Visit => ({ at: one.pt || 0, seen: one.seen, slug: one.slug, part: one.part, trail: one.trail, step: one.by, block: one.block, mark: one.mark, into: one.into, share: one.share });
const unplaced = ([, one]: [string, Item]) => Boolean(one.seen || one.pt && (one.put || 0) < one.pt);

/* What the reader is told about it. */
export type Saving = 'none' | 'sending' | 'saved' | 'waiting' | 'failed' | 'clash';
let saving: Saving = 'none', tries = 0, timer: ReturnType<typeof setTimeout> | undefined;
export const state = () => ({ saving, left: waiting() });
const say = (now: Saving) => { if (now === saving) return; saving = now; dispatchEvent(new CustomEvent('asher:saving')); };
const waitingNote = (note: Note) => !note.clash && (!note.remote || Boolean(note.wait) || Boolean(note.gone));
const clashes = () => Object.values(get<Note[]>(OWN.notes)).flat().some((note) => note.clash);
function waiting(): number { if (turned()) return 0; return Object.entries(within(OWN.items)).filter((one) => one[1].wait || unplaced(one)).length + Object.values(get<Note[]>(OWN.notes)).flat().filter(waitingNote).length; }
/** Sends everything that waits, and tries again by itself when it could not. */
export async function push(): Promise<number> {
  if (!isMember() || turned()) return 0;
  clearTimeout(timer);
  if (waiting()) say('sending');
  const joined = await join(), left = joined ? await flush() : waiting();
  if (!isMember()) return left;
  if (left) {
    say(navigator.onLine === false ? 'waiting' : 'failed');
    timer = setTimeout(() => void push(), [4000, 15000, 30000, 60000][Math.min(tries++, 3)]);
  } else { tries = 0; say(clashes() ? 'clash' : 'saved'); }
  return left;
}
/** Tells the account where one is, and by which route. */
export const here = () => push();

/* Another device, another tab. */
let pulse = '', looked = 0, looking = false, marks: string | undefined | null = null;
/** Asks whether the account has something new, and takes it over. */
export async function look(now = false) {
  if (!isMember() || looking || sending || !now && (document.hidden || Date.now() - looked < 3000)) return;
  looking = true; looked = Date.now();
  try {
    const { mark } = await ask('/api/pulse');
    if (mark !== pulse) {
      asked = undefined;
      if (await join() && marks !== null) await joinNotes(marks);
      dispatchEvent(new CustomEvent('asher:pulse'));
    }
  } catch { /* Without a connection the page stays as it is. */ } finally { looking = false; }
}
if (typeof addEventListener === 'function' && typeof document !== 'undefined') {
  addEventListener('online', () => { tries = 0; if (waiting()) void push(); else void look(true); });
  addEventListener('offline', () => { if (waiting()) say('waiting'); });
  addEventListener('focus', () => void look());
  document.addEventListener('visibilitychange', () => { if (!document.hidden) { if (isMember() && waiting()) void push(); void look(); } });
  setInterval(() => void look(), 30000);
  document.addEventListener('auth:clear', () => { shut = true; clearTimeout(timer); });
  document.addEventListener('auth:resume', () => { shut = false; });
  let later: ReturnType<typeof setTimeout> | undefined;
  addEventListener('storage', (event) => {
    if (event.key === store().items || event.key === store().notes) told();
    // The desk has changed something here; the account will know it in a moment.
    else if (event.key === 'asher-reading-v1' && isMember()) { clearTimeout(later); later = setTimeout(() => void look(true), 1500); }
  });
}

/** Notes one change for the account and sends it. What cannot be sent stays here,
 * marked, and goes with the next page; nothing is dropped. */
export async function tell(key: string, patch: Omit<Wait, 'at'>) {
  if (!isMember()) return;
  const all = items();
  if (!all[key]) return;
  all[key].wait = { ...all[key].wait, ...patch, at: Date.now() };
  put(OWN.items, all);
  await push();
}
/** Whether this is an account that may write in the space. */
export let role = '';
/** Requests for an account that wait for this administrator. */
export let waitingRequests = 0;
let called = '';
/** The name of the account, once it is known. */
export const whoAmI = () => called;
let sending: Promise<number> | undefined;
/** Sends everything that waits. Says how much is still waiting. */
export const flush = (): Promise<number> => (sending ||= send().finally(() => { sending = undefined; }));
async function send(): Promise<number> {
  const states = () => Object.entries(items()).filter(([, one]) => one.wait);
  try {
    let size = 16;
    // Twice round: an answer may say that another device was here in between.
    for (let round = 0; round < 48 && states().length; round++) {
      const batch = states().slice(0, size);
      const operations = batch.map(([key, one]) => {
        const { at: _, review: asked, exact, ...patch } = one.wait!, now = remote?.[key];
        const review = asked === 'complete' && !now?.review?.enabled ? 'enable' : asked; // a plan ended elsewhere begins again
        for (const field of ['bookmarked', 'read', 'progress'] as const) {
          if (patch[field] === undefined) continue;
          // Already so: then there is nothing to say. Otherwise the last hand decides.
          if (now && (now[field] === patch[field] || field === 'progress' && !exact && now.progress >= patch.progress!)) delete patch[field];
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
    for (let places = Object.entries(items()).filter(unplaced).slice(0, 60); places.length; places = Object.entries(items()).filter(unplaced).slice(0, 60)) {
      await ask('/api/places', 'PUT', { visits: Object.fromEntries(places.map(([key, one]) => [key, visitOf(one)])) });
      const all = items();
      for (const [key, one] of places) if (all[key]) { if (one.pt) all[key].put = Math.max(all[key].put || 0, one.pt); if (all[key].seen === one.seen) delete all[key].seen; }
      put(OWN.items, all);
    }
    // What was written on while the last words were under way goes with the next round.
    for (let round = 0; round < 4; round++) {
      const wait = Object.entries(get<Note[]>(OWN.notes)).flatMap(([key, list]) => list.filter(waitingNote).map((note) => [key, note] as const));
      if (!wait.length) break;
      for (const [key, note] of wait) await sendNote(key, note);
    }
  } catch { /* It keeps its mark. */ }
  const left = waiting();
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
  const other = async () => (((await ask(`/api/annotations?documentId=${key}`)).annotations as Kept[]).find((one) => one.id === note.id));
  try {
    if (note.gone) { if (note.remote) await ask(`/api/annotations/${note.id}`, 'DELETE', { version: note.remote }); keepNote(key, note.id); return; }
    const kept = note.remote
      ? await ask(`/api/annotations/${note.id}`, 'PUT', { version: note.remote, body: note.body, color: 'amber' })
      : await ask('/api/annotations', 'POST', { documentId: key, quote: note.quote, body: note.body, color: 'amber' });
    // Written on while this was under way: the next round sends that.
    const now = (get<Note[]>(OWN.notes)[key] || []).find((one) => one.id === note.id);
    const later = now && (now.body !== note.body || now.gone);
    keepNote(key, note.id, { id: kept.id, quote: note.quote, body: later ? now.body : note.body, at: later ? now.at : note.at, remote: kept.version, ...(later ? { wait: true, gone: now.gone } : {}) });
  } catch (error) {
    const status = (error as { status?: number }).status, asked = note;
    // What was written on while the server was being asked is what counts here.
    const latest = () => { const one = (get<Note[]>(OWN.notes)[key] || []).find((other) => other.id === asked.id); if (one && !one.clash) note = one; };
    latest();
    if (status === 404 && note.gone) { keepNote(key, note.id); return; }
    if (status === 404 && note.remote) {
      // Deleted elsewhere, written on here. Which of the two holds is for the reader to say.
      const gone = ((await ask('/api/annotations/trash')).notes as (Kept & { deletedAt: string })[]).find((one) => one.id === note.id);
      latest();
      const same = !note.body || gone && gone.body === note.body;
      keepNote(key, note.id, same ? undefined : { ...note, wait: undefined, clash: { body: gone?.body || '', at: Date.parse(gone?.deletedAt || '') || Date.now(), version: gone?.version || 0, gone: true } });
      announce(same ? '另一台设备已经删掉了这条批注' : '这条批注在另一台设备上删除了，你又改过，请选一种处理');
      return;
    }
    if (status !== 409 || !note.remote) throw error;
    const now = await other();
    latest();
    if (!now || now.body === note.body && !note.gone) { keepNote(key, note.id, now ? fromAccount([now], [])[0] : undefined); return; }
    // Neither version is thrown away: the reader says which one it is to be.
    if (note.gone) { keepNote(key, note.id, fromAccount([now], [])[0]); announce('另一台设备刚改过这条批注，没有删除'); return; }
    keepNote(key, note.id, { ...note, wait: undefined, clash: { body: now.body, at: Date.parse(now.updatedAt) || Date.now(), version: now.version } });
    announce('这条批注在另一台设备上也改过，请选一个版本');
  }
}
/** Ends a clash as the reader has decided: with these words, by leaving the note
 * deleted, or by writing them down as a note of their own. */
export async function settleNote(key: string, note: Note, body: string, how: 'keep' | 'drop' | 'new' = 'keep'): Promise<boolean> {
  if (!note.clash) return true;
  const fresh: Note = { id: crypto.randomUUID(), quote: note.quote, body, at: Date.now(), ...(isMember() ? { wait: true as const } : {}) };
  if (how === 'drop') keepNote(key, note.id);
  // From a file: neither version has a number in this account.
  else if (how === 'new' || !note.remote) keepNote(key, note.id, fresh);
  else if (note.clash.gone) {
    let back: Kept | undefined;
    try { back = await ask(`/api/annotations/${note.id}/restore`, 'POST') as Kept; } catch (error) { if ((error as { status?: number }).status !== 404) return false; }
    // Gone from the bin as well: the words themselves are still here.
    keepNote(key, note.id, back ? { id: back.id, quote: note.quote, body, at: Date.now(), remote: back.version, wait: true } : fresh);
  } else {
    const same = body === note.clash.body;
    keepNote(key, note.id, { id: note.id, quote: note.quote, body, at: same ? note.clash.at : Date.now(), remote: note.clash.version, ...(same ? {} : { wait: true }) });
  }
  await push();
  dispatchEvent(new CustomEvent('asher:pulse'));
  return true;
}
interface Kept { id: string; documentId: string; quote: Note['quote']; body: string; version: number; updatedAt: string }
const fromAccount = (list: Kept[], own: Note[]) => {
  const mine = own.filter((note) => waitingNote(note) || note.clash), held = new Set(mine.map((note) => note.id));
  return [...list.filter((one) => !held.has(one.id)).map((one) => ({ id: one.id, quote: one.quote, body: one.body, at: Date.parse(one.updatedAt) || 0, remote: one.version })), ...mine];
};
export async function joinNotes(key?: string) {
  marks = key;
  if (!(await join())) return;
  await flush();
  try {
    const list = (await ask(`/api/annotations?${key ? `documentId=${key}` : 'all=1'}`)).annotations as Kept[], all = get<Note[]>(OWN.notes);
    for (const one of key ? [key] : new Set([...Object.keys(all), ...list.map((note) => note.documentId)])) {
      const now = fromAccount(list.filter((note) => note.documentId === one), all[one] || []);
      if (now.length) all[one] = now; else delete all[one];
    }
    for (const { key: at, note } of claimStray(new Map(list.map((one) => [one.id, one.documentId])))) {
      const now = all[at]?.find((one) => one.id === note.id), old = note as unknown as Note;
      if (now && !waitingNote(now) && !now.clash && old.body && old.body !== now.body) Object.assign(now, { body: old.body, at: old.at, remote: old.remote, wait: true });
    }
    put(OWN.notes, all); told();
    if (Object.values(all).flat().some(waitingNote)) void push();
  } catch { /* The ones of this browser remain. */ }
}
export async function saveNote(key: string, note: Note) {
  keepNote(key, note.id, isMember() ? { ...note, clash: undefined, wait: true } : note);
  await push();
}
const KEPT_FOR = 30;
export async function dropNote(key: string, note: Note) {
  keepNote(key, note.id, isMember() && !note.remote ? undefined : { ...note, gone: Date.now() });
  await push();
}
/** Takes a deletion back, whether the account has heard of it or not. */
export async function bringBack(key: string, note: Note): Promise<boolean> {
  const here = (get<Note[]>(store().notes)[key] || []).find((one) => one.id === note.id);
  if (!isMember() || here || !note.remote) { keepNote(key, note.id, { ...note, gone: undefined, ...(isMember() && !note.remote ? { wait: true } : {}) }); await push(); return true; }
  try { const [back] = fromAccount([await ask(`/api/annotations/${note.id}/restore`, 'POST')], []); keepNote(key, note.id, back); return true; } catch { return false; }
}
/** What was deleted within the last month. */
export async function binned(): Promise<{ key: string; note: Note }[]> {
  const old = Date.now() - KEPT_FOR * DAY;
  if (isMember()) return ((await ask('/api/annotations/trash')).notes as (Kept & { deletedAt: string })[]).map((one) => ({ key: one.documentId, note: { ...fromAccount([one], [])[0], gone: Date.parse(one.deletedAt) } }));
  return Object.entries(get<Note[]>(VISITOR.notes)).flatMap(([key, list]) => list.filter((note) => note.gone && note.gone > old).map((note) => ({ key, note }))).sort((a, b) => b.note.gone! - a.note.gone!);
}
export async function emptyBin() {
  if (isMember()) await ask('/api/annotations/trash', 'DELETE');
  else { const all = get<Note[]>(VISITOR.notes); for (const key of Object.keys(all)) { all[key] = all[key].filter((note) => !note.gone); if (!all[key].length) delete all[key]; } put(VISITOR.notes, all); }
  told();
}

/* What was kept here before signing in. It is somebody's, but not certainly this
 * account's: a shared computer has one browser. So it is asked, never assumed. */
const PASSED = 'asher-visitor-passed';
export function before() {
  const all = Object.values(within(VISITOR.items)).filter((one) => one.saved || one.read || one.progress >= 5), marks = Object.values(get<Note[]>(VISITOR.notes)).flat().filter((note) => !note.gone).length;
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
    // The later place is the place, with its route; the numbers alone are not enough.
    const place = (own?.pt || 0) >= (one.pt || (one.slug ? one.at : 0)) ? own || one : { ...one, pt: one.pt || one.at, put: 0 };
    all[key] = { ...one, ...own, ...placeOf(place), cut: undefined, title: one.title || own?.title, at: Math.max(one.at, own?.at || 0), seen: Math.max(one.at, own?.seen || 0), progress: Math.max(one.progress, own?.progress || 0), saved: own?.saved || one.saved, read: own?.read || one.read, due: own?.due, step: own?.step,
      wait: { ...own?.wait, at: Date.now(), ...(one.saved ? { bookmarked: true } : {}), ...(one.read ? { read: true } : {}), ...(one.progress ? { progress: Math.max(one.progress, own?.progress || 0) } : {}) } };
  }
  for (const [key, list] of Object.entries(get<Note[]>(VISITOR.notes))) marks[key] = [...(marks[key] || []), ...list.filter((note) => !note.gone && !(marks[key] || []).some((other) => other.quote.exact === note.quote.exact && other.body === note.body)).map((note) => ({ ...note, remote: undefined, wait: true as const }))];
  // First written down under the account, then taken from the visitor.
  if (!put(OWN.items, all) || !put(OWN.notes, marks)) return -1;
  forget();
  return push();
}
const placeOf = (one: Item): Partial<Item> => ({ block: one.block, mark: one.mark, into: one.into, share: one.share, slug: one.slug, part: one.part, trail: one.trail, by: one.by, pt: one.pt, put: one.put, ...(isMember() ? {} : { cut: one.cut }) });

/** Takes over what a file holds, as the reader has decided about what differs. */
export async function takeOver(articles: Map<string, Item>, list: { key: string; note: Note }[], choice: 'both' | 'file' | 'keep'): Promise<number> {
  const all = items(), marks = get<Note[]>(store().notes), member = isMember();
  for (const [key, one] of articles) {
    const own = all[key], bare = !own || !own.saved && !own.read && !own.progress;
    if (!bare && choice === 'keep') continue;
    const take = bare || choice === 'file', next: Item = { ...own, title: own?.title || one.title, at: Math.max(own?.at || 0, one.at), progress: take ? one.progress : Math.max(own!.progress, one.progress), saved: take ? one.saved : own!.saved || one.saved, read: take ? one.read : own!.read || one.read };
    if ((one.pt || 0) > (own?.pt || 0) || take && one.pt) Object.assign(next, placeOf(one), { pt: choice === 'file' ? Math.max(one.pt || 0, (own?.pt || 0) + 1) : one.pt, put: 0 });
    if (member && one.at > (own?.at || 0)) next.seen = one.at;
    if (member) next.wait = { ...own?.wait, at: Date.now(), bookmarked: Boolean(next.saved), read: Boolean(next.read), progress: next.progress, ...(choice === 'file' ? { exact: true as const } : {}) };
    all[key] = next;
  }
  for (const { key, note } of list) {
    const here = (marks[key] || []).filter((one) => !one.gone && one.quote.exact === note.quote.exact);
    if (here.some((one) => one.body === note.body) || here.length && choice === 'keep') continue;
    // Not decided yet when it was exported, so not decided now: it is asked again here.
    if (note.clash) { marks[key] = [...(marks[key] || []), note]; continue; }
    if (here.length && choice === 'file') { const [first] = here; marks[key] = marks[key].map((one) => (one === first ? { ...one, body: note.body, at: note.at, ...(member ? { wait: true as const } : {}) } : one)); continue; }
    marks[key] = [...(marks[key] || []), { ...note, ...(member ? { wait: true as const } : {}) }];
  }
  if (!put(store().items, all) || !put(store().notes, marks)) return -1;
  told();
  return push();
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
