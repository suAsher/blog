/** The signed-in account, read once per page from /auth/session. */
export type Role = 'admin' | 'editor' | 'reader';

export interface SessionUser {
  id: string;
  /** Took part when reading was still kept as one record for the whole space. */
  elder: boolean;
  username: string;
  role: Role;
  /** Requests for an account that wait for an administrator. */
  waiting?: number;
}

const ROLES: readonly Role[] = ['admin', 'editor', 'reader'];

export function parseSession(value: unknown): SessionUser | null {
  if (!value || typeof value !== 'object') return null;
  const { authenticated, user } = value as { authenticated?: unknown; user?: { id?: unknown; elder?: unknown; username?: unknown; role?: unknown; waiting?: unknown } };
  if (authenticated !== true || !user || typeof user.username !== 'string' || !ROLES.includes(user.role as Role)) return null;
  return { id: typeof user.id === 'string' ? user.id : '', elder: user.elder === true, username: user.username, role: user.role as Role, ...(Number(user.waiting) > 0 ? { waiting: Number(user.waiting) } : {}) };
}

/** Writing tools are for editors and admins; readers only read published work. */
export const canEdit = (user: SessionUser | null): boolean => user?.role === 'admin' || user?.role === 'editor';

let pending: Promise<SessionUser | null> | undefined;

/** Resolves to null when signed out or offline; callers then keep the full UI
 *  and let the server, which enforces every permission, have the last word. */
export function currentUser(): Promise<SessionUser | null> {
  pending ??= fetch('/auth/session', { credentials: 'same-origin', cache: 'no-store' })
    .then((response) => (response.ok ? response.json() : null))
    .then(parseSession)
    .catch(() => null);
  return pending;
}

export const ROLE_LABELS: Record<Role, string> = { admin: '管理员', editor: '编辑', reader: '读者' };
