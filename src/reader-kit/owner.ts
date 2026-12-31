/** Whose record this browser holds. What an account has read, kept and marked is
 * copied here so that a page need not wait for it, and that copy belongs to the
 * account alone: when somebody else signs in, it is put away before any page
 * looks at it. What a visitor keeps without an account is a record of its own. */
export const MEMBER = 'asher-member'; // who is signed in, as far as this browser knows
const OWNER = 'asher-owner-v1'; // whose copy it is
const ADOPTED = 'asher-owner-adopted'; // a copy from before, whose owner is only presumed
const HELD = 'asher-held-v1:'; // what an account could not send before it left
export const VISITOR = { items: 'asher-visitor-v1', notes: 'asher-visitor-notes-v1' };
export const OWN = { items: 'asher-own-v1', notes: 'asher-own-notes-v1' };
/** Words written at the desk and not saved yet. They belong to the account like the rest. */
export const DRAFTS = 'asher-note-drafts-v1';
const STRAY = 'asher-stray-notes-v1'; // words of an account that an older version had put into a visitor's record
const DESK = ['asher-reading-v1', 'asher-reading-sync-v1', DRAFTS], JOURNAL = 'asher-reading-sync-journal-';
const account = /^[0-9a-f]{32}$/;

const read = (key: string) => { try { return localStorage.getItem(key); } catch { return null; } };
const write = (key: string, value: string | null) => { try { if (value === null) localStorage.removeItem(key); else localStorage.setItem(key, value); return true; } catch { return false; } };
const kept = () => { try { return Object.keys(localStorage).filter((key) => DESK.includes(key) || key.startsWith(JOURNAL) || key === OWN.items || key === OWN.notes); } catch { return []; } };

const parsed = (key: string) => { try { return JSON.parse(read(key) || '{}') || {}; } catch { return {}; } };
type Kept = { id?: string; remote?: number; wait?: true; gone?: number; clash?: object };
/** What the account has not received yet, by kind. Every page counts it here, so
 * none says that all is stored while another still asks about something. */
export interface Pending { waiting: number; clashes: number; drafts: number; total: number }
export function pending(): Pending {
  const items = Object.values(parsed(OWN.items)) as { wait?: object; pt?: number; put?: number; seen?: number }[], notes = Object.values(parsed(OWN.notes)).flat() as Kept[];
  const waiting = items.filter((one) => one && (one.wait || one.seen || one.pt && (one.put || 0) < one.pt)).length + notes.filter((one) => one && !one.clash && (!one.remote || one.wait || one.gone)).length
    + (parsed(DESK[1]).outbox?.length || 0) + kept().filter((key) => key.startsWith(JOURNAL)).length;
  const clashes = notes.filter((one) => one?.clash).length + (parsed(DESK[1]).conflicts?.length || 0), drafts = Object.keys(parsed(DRAFTS)).length;
  return { waiting, clashes, drafts, total: waiting + clashes + drafts };
}
export const unsent = () => pending().total;

/** Before signing out: what was not sent waits here for the same account, and
 * nobody else is shown it. */
export function putAside() {
  const owner = read(OWNER);
  if (owner && account.test(owner) && unsent()) write(HELD + owner, JSON.stringify(Object.fromEntries(kept().map((key) => [key, read(key)]))));
}

/** Words that were being written when the page stopped being this account's: they
 * wait under the name of whoever wrote them, and nobody else is shown them. */
export function holdNote(owner: string, key: string, note: { id: string; quote: { exact: string; prefix: string; suffix: string } }) {
  const mine = owner === (read(OWNER) || ''), place = mine ? OWN.notes : HELD + owner;
  if (owner && !account.test(owner)) return;
  const all = parsed(owner ? place : VISITOR.notes), book = !owner || mine ? all : (() => { try { return JSON.parse(all[OWN.notes] || '{}'); } catch { return {}; } })();
  const spot = (quote?: { exact: string; prefix: string; suffix: string }) => JSON.stringify([quote?.exact, quote?.prefix, quote?.suffix]);
  const list = ((book[key] || []) as (typeof note)[]).filter((one) => one.id !== note.id && spot(one.quote) !== spot(note.quote));
  book[key] = [...list, note];
  write(owner ? place : VISITOR.notes, JSON.stringify(!owner || mine ? book : { ...all, [OWN.notes]: JSON.stringify(book) }));
}
/** The same for words that were not saved as a note yet. */
export function holdDraft(owner: string, name: string, draft: object) {
  if (!account.test(owner)) return;
  const mine = owner === read(OWNER), all = parsed(mine ? DRAFTS : HELD + owner);
  if (mine) { write(DRAFTS, JSON.stringify({ ...all, [name]: draft })); return; }
  let book = {}; try { book = JSON.parse(all[DRAFTS] || '{}'); } catch { /* It begins anew. */ }
  write(HELD + owner, JSON.stringify({ ...all, [DRAFTS]: JSON.stringify({ ...book, [name]: draft }) }));
}
/** An older version could write an account's note into the visitor's record. Such
 * a note carries the account's number; it is taken out before anybody sees it. */
function takeOutStray() {
  const all = parsed(VISITOR.notes) as Record<string, Kept[]>, stray = parsed(STRAY) as Record<string, Kept[]>;
  let found = false;
  for (const [key, list] of Object.entries(all)) {
    if (!Array.isArray(list)) continue;
    const others = list.filter((one) => one?.remote || one?.wait);
    if (!others.length) continue;
    found = true;
    stray[key] = [...(stray[key] || []), ...others];
    all[key] = list.filter((one) => !others.includes(one));
    if (!all[key].length) delete all[key];
  }
  if (found && write(STRAY, JSON.stringify(stray))) write(VISITOR.notes, JSON.stringify(all));
}
/** Gives such notes back to the account that has them by these numbers. */
export function claimStray(known: Map<string, string>): { key: string; note: Kept }[] {
  const stray = parsed(STRAY) as Record<string, Kept[]>, mine: { key: string; note: Kept }[] = [];
  for (const [key, list] of Object.entries(stray)) { for (const note of list) if (note.id && known.get(note.id) === key) mine.push({ key, note }); stray[key] = list.filter((note) => !mine.some((one) => one.note === note)); if (!stray[key].length) delete stray[key]; }
  if (mine.length) write(STRAY, Object.keys(stray).length ? JSON.stringify(stray) : null);
  return mine;
}

/** Puts the copy away. With keep, what was not sent waits for the same account. */
export function putAway(keep: boolean) {
  if (keep) putAside();
  for (const key of kept()) write(key, null);
  write(OWNER, null);
}

/** Makes the copy in this browser that of the account who is signed in. Says
 * whether anything had to be exchanged, for a page that has already read it. */
export function settleOwner(id = read(MEMBER) || ''): boolean {
  if (!account.test(id)) return false;
  const owner = read(OWNER), before = read(MEMBER), had = kept().length > 0;
  let changed = false;
  write(MEMBER, id);
  if (owner === id) return false;
  // Before accounts were told apart there was one copy without a name: that of
  // whoever is signed in, together with what the public pages had joined to it.
  if (owner === '1' || !owner && before === '1') {
    write(ADOPTED, '1');
    for (const [from, to] of [[VISITOR.items, OWN.items], [VISITOR.notes, OWN.notes]]) if (read(from) && !read(to)) { write(to, read(from)); write(from, null); changed = true; }
  } else if (owner) { putAway(true); changed = had; }
  else if (kept().length) write(ADOPTED, '1');
  write(OWNER, id);
  const held = read(HELD + id);
  if (held) {
    try { for (const [key, value] of Object.entries(JSON.parse(held) as Record<string, string>)) if (!read(key)) write(key, value); } catch { /* It could not be read, and is let go. */ }
    write(HELD + id, null);
    changed = true;
  }
  // Where nothing can be written, nothing was exchanged either.
  return changed && read(OWNER) === id;
}
let who = read(MEMBER) || '', leaving = false;
/** Who this page was opened for: the number of an account, or nothing for a visitor. */
export const pageOwner = () => who;
/** Whether somebody else, or nobody, is signed in now. Then this page neither
 * shows nor writes anything any more: what it holds is not the other one's. */
export const turned = () => { const now = read(MEMBER) || ''; return now !== who && !(who === '1' && account.test(now)); };
/** This page knows now who is signed in; it is not a change of the account. */
export const knowMember = () => { who = read(MEMBER) || ''; };
/** While this page signs out by itself, or once it has: then it need not be told. */
export const isLeaving = (now: boolean) => { leaving = now; };
/** Calls back once when another account, or none, is signed in than when the page
 * was opened: in another tab, or while the page was put aside. */
export function onAccountChange(changed: () => void) {
  let done = false;
  const look = () => {
    const now = read(MEMBER) || '';
    if (done || leaving || now === who) return;
    // From before accounts had numbers here: it is the same one, named now.
    if (who === '1' && now) { who = now; return; }
    done = true; changed();
  };
  addEventListener('storage', (event) => { if (event.key === MEMBER || event.key === null) look(); });
  addEventListener('pageshow', (event) => { if (event.persisted) look(); });
  addEventListener('focus', look);
  document.addEventListener('visibilitychange', look);
  addEventListener('asher:account', look);
}
export const isMember = () => /^(1|[0-9a-f]{32})$/.test(read(MEMBER) || '');
/** Settles a copy from before with what the server says of the account. Only the
 * administrators of that time shared the common record; a reader's was never sent
 * and is their own; for every other account the copy is somebody else's. */
export function confirmOwner(user: { id: string; role: string; elder: boolean }): boolean {
  const changed = settleOwner(user.id);
  if (read(ADOPTED) === null) return changed;
  write(ADOPTED, null);
  if (user.elder || user.role === 'reader') return changed;
  const had = kept().length > 0;
  putAway(false); write(OWNER, user.id);
  return had && read(OWNER) === user.id;
}
/** The session is over; the copy stays with its owner's name on it. */
export const signedOut = (byHand = false) => { leaving ||= byHand; write(MEMBER, null); if (!byHand) dispatchEvent(new CustomEvent('asher:account')); };

settleOwner();
takeOutStray();
