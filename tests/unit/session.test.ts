import { describe, expect, it } from 'vitest';
import { canEdit, parseSession } from '../../src/lib/session';

describe('parseSession', () => {
  it('accepts a signed-in account with a known role', () => {
    expect(parseSession({ authenticated: true, user: { username: 'asher', role: 'reader' } })).toEqual({ username: 'asher', role: 'reader' });
  });
  it('rejects signed-out, malformed and unknown-role responses', () => {
    for (const value of [null, 'x', { authenticated: false }, { authenticated: true }, { authenticated: true, user: { username: 'a', role: 'root' } }, { authenticated: true, user: { username: 1, role: 'admin' } }]) {
      expect(parseSession(value)).toBeNull();
    }
  });
});

describe('canEdit', () => {
  it('allows only editors and admins', () => {
    expect(canEdit({ username: 'a', role: 'admin' })).toBe(true);
    expect(canEdit({ username: 'a', role: 'editor' })).toBe(true);
    expect(canEdit({ username: 'a', role: 'reader' })).toBe(false);
    expect(canEdit(null)).toBe(false);
  });
});
