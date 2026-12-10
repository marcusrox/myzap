import { describe, expect, it } from 'vitest';
import { join } from 'node:path';
import { writeFile, readFile } from 'node:fs/promises';
import { backupDatabase, restoreDatabase, migrate, isReady, openDatabase, acquireLock } from '../src/persistence/database.js';
import { persistence } from '../src/persistence/repositories.js';
import { fixture, seedUser } from './fixture.js';
import { repositoryContract } from './repository-contract.js';
repositoryContract('SQLite repository contracts', () => fixture());
describe('schema and operations', () => {
  it('requires migration, reapplies safely, and configures each SQLite connection', async () => {
    const f = await fixture(false);
    try {
      expect(await isReady(f.connection)).toBe(false);
      await migrate(f.connection); const id = await seedUser(f.store);
      await migrate(f.connection);
      expect(await isReady(f.connection)).toBe(true);
      expect(await f.store.repositories.users.findById(id)).toBeDefined();
      expect(f.connection.native.pragma('journal_mode', { simple: true })).toBe('wal');
      expect(f.connection.native.pragma('foreign_keys', { simple: true })).toBe(1);
      expect(f.connection.native.pragma('synchronous', { simple: true })).toBe(2);
      expect(f.connection.native.pragma('busy_timeout', { simple: true })).toBe(5000);
      expect((await f.connection.db.selectFrom('kysely_migration').selectAll().execute())).toHaveLength(10);
      const second = await seedUser(f.store, 'check@example.test');
      expect(() => f.connection.native.prepare('INSERT INTO user_preferences(user_id,send_read_receipts,send_played_receipts,updated_at) VALUES (?, 2, 0, ?)').run(second, f.clock().toISOString())).toThrow(/CHECK/);
    } finally { await f.close(); }
  });
  it('persists sessions, accounts and preferences across reopen and backup/restore', async () => {
    const f = await fixture();
    try {
      const secret = await f.auth.invite(' a@example.test ');
      await f.auth.register(secret, 'my local password 123');
      const login = await f.auth.login('A@EXAMPLE.TEST', 'my local password 123');
      await f.store.repositories.accounts.create({ id: 'account-id', ownerUserId: login.user.id, providerId: 'fixture', externalSessionId: 'local', createdAt: f.clock().toISOString() });
      const backup = join(f.directory, 'backup.sqlite'); const restored = join(f.directory, 'restored.sqlite');
      await backupDatabase(f.path, backup);
      await expect(backupDatabase(f.path, backup)).rejects.toThrow();
      await restoreDatabase(backup, restored);
      await expect(restoreDatabase(backup, restored)).rejects.toThrow();
      const reopened = openDatabase(restored);
      try {
        const store = persistence(reopened.db);
        expect(await store.repositories.users.findById(login.user.id)).toEqual(await f.store.repositories.users.findById(login.user.id));
        expect(await store.repositories.preferences.find(login.user.id)).toEqual(await f.store.repositories.preferences.find(login.user.id));
        expect(await store.repositories.accounts.listByOwner(login.user.id)).toHaveLength(1);
        expect(await reopened.db.selectFrom('auth_sessions').selectAll().execute()).toHaveLength(1);
        expect(reopened.native.pragma('integrity_check', { simple: true })).toBe('ok');
        expect(reopened.native.pragma('foreign_key_check')).toEqual([]);
      } finally { await reopened.close(); }
      await f.connection.close();
      const original = openDatabase(f.path);
      try { expect(await original.db.selectFrom('auth_sessions').selectAll().execute()).toHaveLength(1); }
      finally { await original.close(); }
    } finally { await f.close(); }
  });
  it('refuses corrupt backups and target locks without overwriting existing data', async () => {
    const f = await fixture();
    try {
      const invalid = join(f.directory, 'bad.sqlite'); await writeFile(invalid, 'not a database');
      await expect(restoreDatabase(invalid, join(f.directory, 'new.sqlite'))).rejects.toThrow();
      expect(await readFile(invalid, 'utf8')).toBe('not a database');
      const release = acquireLock(f.path);
      try { expect(() => acquireLock(f.path)).toThrow(); }
      finally { release(); }
    } finally { await f.close(); }
  });
});
