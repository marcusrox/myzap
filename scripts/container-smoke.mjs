// Runs inside the built container; no environment file, network or real account.
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDatabase, migrate, migrations } from '../apps/api/dist/persistence/database.js';
import { loadConfig } from '../apps/api/dist/config.js';
import { buildApp } from '../apps/api/dist/app.js';
import { spawnSync } from 'node:child_process';
const directory = await mkdtemp(join(tmpdir(), 'myzap-container-'));
const path = join(directory, 'smoke.sqlite');
const connection = openDatabase(path);
const config = loadConfig({ NODE_ENV: 'test', DATABASE_PATH: path, PUBLIC_ORIGIN: 'http://localhost:3000',WAHA_ENABLED:'false',WAHA_PROVISIONING_ENABLED:'false',SYNC_SCHEDULER_ENABLED:'false' }, false);
const { app, auth } = buildApp(config, connection, { logger: false, serveStatic: false });
try {
  await migrate(connection);
  await auth.register(await auth.invite('container@example.test'), 'container-only password');
  const session = await auth.login('container@example.test', 'container-only password');
  if (!(await auth.identify(session.secret))) throw new Error('Session validation failed');
  const ready = await app.inject('/health/ready');
  if (ready.statusCode !== 200) throw new Error('Readiness failed');
  if ((await connection.db.selectFrom('kysely_migration').selectAll().execute()).length !== Object.keys(migrations).length) throw new Error('Migrations missing');
  if (spawnSync('ffprobe', ['-version']).status !== 0) throw new Error('FFprobe unavailable');
  console.log('Smoke passed: all migrations, Argon2, session, readiness and FFprobe.');
} finally { await app.close(); await connection.close(); }
