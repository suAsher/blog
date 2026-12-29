/** What a reader has read, kept and marked. Without an account it stays in this
 * browser and is never sent. Somebody who is signed in here has the same record
 * as at the desk: 收藏, 已读, 进度 and 批注 go to the account as well. */
export interface Item {
  title: string; at: number; progress: number;
  slug?: string; part?: string; // the heading that was being read
  saved?: number; read?: number;
  step?: number; due?: number; // of looking at it again
  inside?: true; // only at the desk: a public page has no name for it
}
export interface Note { id: string; quote: { exact: string; prefix: string; suffix: string }; body: string; at: number; remote?: number }
interface Remote { bookmarked: boolean; read: boolean; progress: number; updatedAt: number; fieldRevisions: Record<string, number> }

const ITEMS = 'asher-visitor-v1', NOTES = 'asher-visitor-notes-v1', MEMBER = 'asher-member', MOST = 600, DAY = 86400000;
/** Days until an article is worth another look; each time it was still known, the next one. */
export const AGAIN = [3, 7, 21, 60];
const id = /^[0-9a-f]{32}$/;

const get = <T>(key: string): Record<string, T> => {
  try { const value = JSON.parse(localStorage.getItem(key) || '{}'); return value && typeof value === 'object' && !Array.isArray(value) ? value : {}; } catch { return {}; }
};
const put = (key: string, value: unknown) => { try { localStorage.setItem(key, JSON.stringify(value)); return true; } catch { return false; } };

export const isMember = () => { try { return localStorage.getItem(MEMBER) === '1'; } catch { return false; } };
export const items = () => { const all = get<Item>(ITEMS); for (const key of Object.keys(all)) if (!id.test(key) || typeof all[key]?.at !== 'number') delete all[key]; return all; };
export const item = (key: string): Item | undefined => items()[key];

/** Changes one record. The oldest that nobody kept make room. */
export function change(key: string, title: string, patch: Partial<Item>) {
  const all = items(), now: Item = { ...(all[key] || { title, at: Date.now(), progress: 0 }), title, ...patch };
  all[key] = now;
  const names = Object.keys(all);
  if (names.length > MOST) names.filter((name) => !all[name].saved && !all[name].read).sort((a, b) => all[a].at - all[b].at).slice(0, names.length - MOST).forEach((name) => delete all[name]);
  put(ITEMS, all);
  dispatchEvent(new CustomEvent('asher:shelf'));
  return now;
}
export function forget(key?: string) {
  if (!key) { try { localStorage.removeItem(ITEMS); localStorage.removeItem(NOTES); } catch { /* There was nothing. */ } } else { const all = items(); delete all[key]; put(ITEMS, all); }
  dispatchEvent(new CustomEvent('asher:shelf'));
}

/** The public articles by number: title and chapter. */
let named: Promise<Record<string, [string, string]>> | undefined;
export const names = () => (named ||= fetch('/blog/me/titles.json').then((response) => { if (!response.ok) throw new Error(String(response.status)); return response.json(); }).catch((error) => { named = undefined; throw error; }));

/* The account. A session that has run out turns this back into a visitor's record. */
const ask = async (path: string, method = 'GET', body?: unknown) => {
  const response = await fetch(path, { method, credentials: 'same-origin', redirect: 'manual', headers: body ? { 'Content-Type': 'application/json' } : undefined, body: body ? JSON.stringify(body) : undefined, keepalive: method !== 'GET' });
  if (response.status === 401 || response.type === 'opaqueredirect') { try { localStorage.removeItem(MEMBER); } catch { /* It stays as it was. */ } throw new Error('signed out'); }
  const answer = response.status === 204 ? {} : await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(answer.error?.message || String(response.status));
  return answer.data;
};
let remote: Record<string, Remote> | undefined, asked: Promise<void> | undefined;
/** Takes over what the account knows. Says whether there is one. */
export async function join(): Promise<boolean> {
  if (!isMember()) return false;
  asked ||= (async () => {
    remote = (await ask('/api/reading-state')).entries || {};
    const all = items();
    for (const [key, entry] of Object.entries(remote!)) {
      if (!id.test(key) || !(entry.bookmarked || entry.read || entry.progress)) continue;
      const own = all[key] || { title: '', at: entry.updatedAt || 0, progress: 0 };
      own.progress = Math.max(own.progress, Math.round(entry.progress || 0));
      if (entry.bookmarked) own.saved ||= entry.updatedAt || Date.now(); else delete own.saved;
      if (entry.read) own.read ||= entry.updatedAt || Date.now(); else delete own.read;
      all[key] = own;
    }
    // The account knows numbers only. A name is asked for once, and is needed
    // before an article can stand under 接着读.
    if (Object.values(all).some((one) => !one.title && !one.inside)) {
      const titles = await names().catch(() => undefined);
      if (titles) for (const [key, one] of Object.entries(all)) if (!one.title) { if (titles[key]) { one.title = titles[key][0]; delete one.inside; } else one.inside = true; }
    }
    put(ITEMS, all);
    dispatchEvent(new CustomEvent('asher:shelf'));
  })();
  try { await asked; return true; } catch { asked = undefined; return false; }
}
/** Sends one change. What cannot be sent stays here and goes with the next. */
export async function tell(key: string, patch: Partial<Pick<Remote, 'bookmarked' | 'read' | 'progress'>>) {
  if (!(await join())) return;
  const send = async () => {
    const known = remote![key]?.fieldRevisions || {}, base = Object.fromEntries(Object.keys(patch).map((name) => [name, known[name] || 0]));
    const [result] = (await ask('/api/reading-state', 'POST', { operations: [{ opId: crypto.randomUUID(), key, base, patch }] })).results;
    remote![key] = result.entry;
    return result.conflicts.length > 0;
  };
  try { if (await send()) await send(); } catch { /* The browser has it. */ }
}

/* Notes */
export const notes = (key: string) => (get<Note[]>(NOTES)[key] || []).filter((note) => note?.quote?.exact);
export const allNotes = () => get<Note[]>(NOTES);
const keepNotes = (key: string, list: Note[]) => { const all = get<Note[]>(NOTES); if (list.length) all[key] = list; else delete all[key]; put(NOTES, all); dispatchEvent(new CustomEvent('asher:shelf')); };
export async function joinNotes(key: string) {
  if (!(await join())) return;
  try {
    const list = (await ask(`/api/annotations?documentId=${key}`)).annotations as { id: string; quote: Note['quote']; body: string; version: number; updatedAt: string }[];
    keepNotes(key, [...list.map((one) => ({ id: one.id, quote: one.quote, body: one.body, at: Date.parse(one.updatedAt) || 0, remote: one.version })), ...notes(key).filter((note) => !note.remote)]);
  } catch { /* The ones of this browser remain. */ }
}
export async function saveNote(key: string, note: Note) {
  const others = notes(key).filter((one) => one.id !== note.id);
  keepNotes(key, [...others, note]);
  if (!(await join())) return;
  try {
    const kept = note.remote
      ? await ask(`/api/annotations/${note.id}`, 'PUT', { version: note.remote, body: note.body, color: 'amber' })
      : await ask('/api/annotations', 'POST', { documentId: key, quote: note.quote, body: note.body, color: 'amber' });
    keepNotes(key, [...others, { ...note, id: kept.id, remote: kept.version }]);
  } catch { /* It stays in this browser. */ }
}
export async function dropNote(key: string, note: Note) {
  keepNotes(key, notes(key).filter((one) => one.id !== note.id));
  if (note.remote && await join()) try { await ask(`/api/annotations/${note.id}`, 'DELETE', { version: note.remote }); } catch { /* It is gone here. */ }
}

/* Looking again */
export const due = (now = Date.now()) => Object.entries(items()).filter(([, one]) => one.read && (one.due || one.read + AGAIN[0] * DAY) <= now);
export function again(key: string, known: boolean) {
  const one = item(key);
  if (!one) return;
  const step = known ? Math.min((one.step || 0) + 1, AGAIN.length - 1) : 0;
  change(key, one.title, { step, due: Date.now() + AGAIN[step] * DAY });
}
export const ago = (at: number) => { const days = Math.floor((Date.now() - at) / DAY); return days < 1 ? '今天' : days < 2 ? '昨天' : days < 30 ? `${days} 天前` : days < 365 ? `${Math.floor(days / 30)} 个月前` : '一年多以前'; };
