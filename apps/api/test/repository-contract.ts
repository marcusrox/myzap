import { describe, it, expect } from 'vitest';
import { randomUUID } from 'node:crypto';
import type { Persistence } from '../src/domain.js';
const now = '2026-12-06T12:00:00.000Z';
export function repositoryContract(name: string, factory: () => Promise<{ store: Persistence; close(): Promise<void> }>) {
  describe(name, () => {
    it('rolls back writes made through different repositories in the same transaction', async () => {
      const f = await factory(); const id = randomUUID();
      try {
        await expect(f.store.unitOfWork.run(async r => {
          await r.users.create({ id, email: 'rollback@example.test', passwordHash: 'hash', createdAt: now, updatedAt: now });
          await r.preferences.create(id, now); throw new Error('rollback');
        })).rejects.toThrow('rollback');
        expect(await f.store.repositories.users.findById(id)).toBeUndefined();
        expect(await f.store.repositories.preferences.find(id)).toBeUndefined();
      } finally { await f.close(); }
    });
    it('enforces ownership, uniqueness, foreign keys and receipt defaults', async () => {
      const f = await factory();
      try {
        const r = f.store.repositories; const a = randomUUID(); const b = randomUUID();
        const user = { passwordHash: 'hash', createdAt: now, updatedAt: now };
        await r.users.create({ ...user, id: a, email: 'a@example.test' });
        await r.users.create({ ...user, id: b, email: 'b@example.test' });
        await expect(r.users.create({ ...user, id: randomUUID(), email: 'a@example.test' })).rejects.toThrow();
        await r.preferences.create(a, now);
        expect(await r.preferences.find(a)).toEqual({ userId: a, sendReadReceipts: false, sendPlayedReceipts: false, updatedAt: now });
        await expect(r.preferences.create(randomUUID(), now)).rejects.toThrow();
        const account = { id: randomUUID(), ownerUserId: a, providerId: 'fixture', externalSessionId: 'fake-session', createdAt: now };
        await r.accounts.create(account);
        expect(await r.accounts.listByOwner(a)).toEqual([account]);
        expect(await r.accounts.listByOwner(b)).toEqual([]);
        expect(await r.accounts.findByOwner(b, account.id)).toBeUndefined();
        expect(await r.accounts.findByOwner(a, account.id)).toEqual(account);
        await expect(r.accounts.create({ ...account, id: randomUUID(), ownerUserId: b })).rejects.toThrow();
        await expect(r.accounts.create({ ...account, id: randomUUID(), externalSessionId: 'second' })).rejects.toThrow();
        await expect(r.sessions.create({ id: randomUUID(), userId: randomUUID(), tokenHash: randomUUID(), expiresAt: now, createdAt: now })).rejects.toThrow();
      } finally { await f.close(); }
    });
    it('consumes an invite once, respects expiry and invalidation, and revokes sessions', async () => {
      const f = await factory();
      try {
        const r = f.store.repositories;
        const invite = { id: randomUUID(), email: 'a@example.test', tokenHash: randomUUID(), expiresAt: '2026-12-07T12:00:00.000Z', consumedAt: null, createdAt: now };
        await r.invites.create(invite);
        const results = await Promise.all([1, 2].map(() => f.store.unitOfWork.run(tx => tx.invites.consume(invite.tokenHash, now))));
        expect(results.filter(Boolean)).toHaveLength(1);
        await r.invites.create({ ...invite, id: randomUUID(), tokenHash: 'expired', expiresAt: now });
        expect(await r.invites.consume('expired', now)).toBeUndefined();
        await r.invites.create({ ...invite, id: randomUUID(), tokenHash: 'invalidated' });
        await r.invites.invalidatePending(invite.email);
        expect(await r.invites.consume('invalidated', now)).toBeUndefined();
        const id = randomUUID();
        await r.users.create({ id, email: invite.email, passwordHash: 'hash', createdAt: now, updatedAt: now });
        await r.sessions.create({ id: randomUUID(), userId: id, tokenHash: 'session', createdAt: now, expiresAt: '2026-12-07T12:00:00.000Z' });
        expect(await r.sessions.findValid('session', now)).toBeDefined();
        expect(await r.sessions.findValid('session', '2026-12-07T12:00:00.000Z')).toBeUndefined();
        await r.sessions.revokeAll(id);
        expect(await r.sessions.findValid('session', now)).toBeUndefined();
      } finally { await f.close(); }
    });
  });
}
