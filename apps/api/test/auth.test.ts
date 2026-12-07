import { describe, it, expect } from 'vitest';
import { fixture } from './fixture.js';
import { AuthService } from '../src/auth.js';
import { persistence } from '../src/persistence/repositories.js';
import { openDatabase } from '../src/persistence/database.js';
describe('authentication lifecycle', () => {
  it('registers once under concurrent attempts and stores hashes, not tokens or passwords', async () => {
    const f = await fixture();
    try {
      const secret = await f.auth.invite(' Test@Example.Test ');
      const results = await Promise.allSettled([1, 2].map(() => f.auth.register(secret, 'a long test password')));
      expect(results.filter(r => r.status === 'fulfilled')).toHaveLength(1);
      const user = await f.store.repositories.users.findByEmail('test@example.test');
      expect(user?.passwordHash).toMatch(/^\$argon2id\$/);
      const login = await f.auth.login('TEST@example.test ', 'a long test password');
      const rows = await f.connection.db.selectFrom('auth_sessions').selectAll().execute();
      expect(rows[0].token_hash).not.toBe(login.secret);
      const invite = await f.connection.db.selectFrom('invitations').selectAll().executeTakeFirstOrThrow();
      expect(invite.token_hash).not.toBe(secret);
      expect(await f.auth.identify(login.secret)).toEqual(login.user);
      expect(await f.auth.identify('garbage')).toBeUndefined();
      await f.auth.logout(login.secret);
      expect(await f.auth.identify(login.secret)).toBeUndefined();
    } finally { await f.close(); }
  });
  it('invalidates replaced and expired invitations and does not consume them on invalid passwords', async () => {
    const f = await fixture();
    try {
      const old = await f.auth.invite('a@example.test');
      const current = await f.auth.invite('a@example.test');
      await expect(f.auth.register(old, 'password long enough')).rejects.toThrow('INVALID_INVITE');
      await expect(f.auth.register(current, 'short')).rejects.toThrow();
      await f.auth.register(current, 'password long enough');
      const expiring = await f.auth.invite('b@example.test'); f.advance(24);
      await expect(f.auth.register(expiring, 'password long enough')).rejects.toThrow('INVALID_INVITE');
    } finally { await f.close(); }
  });
  it('expires without cleanup, persists across restart, and resets password while revoking all sessions', async () => {
    const f = await fixture();
    try {
      await f.auth.register(await f.auth.invite('a@example.test'), ' password with spaces ');
      await expect(f.auth.login('a@example.test', 'password with spaces')).rejects.toThrow('INVALID_CREDENTIALS');
      const session = await f.auth.login('a@example.test', ' password with spaces ');
      await f.connection.close();
      const reopened = openDatabase(f.path);
      try {
        const auth = new AuthService(persistence(reopened.db), f.clock);
        expect(await auth.identify(session.secret)).toEqual(session.user);
        f.advance(168);
        expect(await auth.identify(session.secret)).toBeUndefined();
        const first = await auth.login('a@example.test', ' password with spaces ');
        const second = await auth.login('a@example.test', ' password with spaces ');
        await auth.resetPassword('a@example.test', 'replacement password');
        expect(await auth.identify(first.secret)).toBeUndefined(); expect(await auth.identify(second.secret)).toBeUndefined();
        await expect(auth.login('a@example.test', ' password with spaces ')).rejects.toThrow('INVALID_CREDENTIALS');
        expect((await auth.login('a@example.test', 'replacement password')).user).toEqual(session.user);
      } finally { await reopened.close(); }
    } finally { await f.close(); }
  });
});
