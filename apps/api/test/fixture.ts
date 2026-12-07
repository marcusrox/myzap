import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve, dirname, basename } from 'node:path';
import { randomUUID } from 'node:crypto';
import { migrate, openDatabase } from '../src/persistence/database.js';
import { persistence } from '../src/persistence/repositories.js';
import { loadConfig } from '../src/config.js';
import { AuthService } from '../src/auth.js';
export async function fixture(migrated = true) {
  const directory = await mkdtemp(join(tmpdir(), 'myzap-test-'));
  const path = join(directory, 'test.sqlite');
  const connection = openDatabase(path);
  if (migrated) await migrate(connection);
  const store = persistence(connection.db);
  let date = new Date('2026-12-06T12:00:00.000Z');
  const clock = () => new Date(date);
  const config = loadConfig({ NODE_ENV: 'test', DATABASE_PATH: path, MEDIA_DIRECTORY:join(directory,'media'), PUBLIC_ORIGIN: 'http://localhost:5173', AUTH_RATE_LIMIT: '10',WAHA_ENABLED:'false',WAHA_PROVISIONING_ENABLED:'false',SYNC_SCHEDULER_ENABLED:'false' }, false);
  return { directory, path, connection, store, clock, config,
    auth: new AuthService(store, clock),
    advance(hours: number) { date = new Date(date.getTime() + hours * 3600000); },
    async close() {
      await connection.close();
      if (dirname(resolve(directory)) !== resolve(tmpdir()) || !basename(directory).startsWith('myzap-test-')) throw new Error('Unsafe test cleanup path');
      await rm(directory, { recursive: true, force: true });
    },
  };
}
export async function seedUser(store: ReturnType<typeof persistence>, email = 'a@example.test') {
  const now = '2026-12-06T12:00:00.000Z'; const id = randomUUID();
  await store.repositories.users.create({ id, email, passwordHash: 'fixture-only', createdAt: now, updatedAt: now });
  return id;
}
