import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { resolve, join, dirname, basename } from 'node:path';
import { buildApp } from '../../apps/api/src/app.js';
import { loadConfig } from '../../apps/api/src/config.js';
import { migrate, openDatabase } from '../../apps/api/src/persistence/database.js';
import { FakeGateway } from '../../apps/api/test/fake-gateway.js';
const directory = await mkdtemp(join(tmpdir(), 'myzap-e2e-'));
const path = join(directory, 'browser.sqlite'); const connection = openDatabase(path);
await migrate(connection);
const config = loadConfig({ NODE_ENV: 'test', DATABASE_PATH: path, MEDIA_DIRECTORY:join(directory,'media'), PUBLIC_ORIGIN: 'http://127.0.0.1:4179', PORT: '4179',
  WAHA_ENABLED:'true',WAHA_PROVISIONING_ENABLED:'true',WAHA_BASE_URL:'https://provider.test',WAHA_API_KEY:'synthetic-only',WAHA_WEBHOOK_HMAC_MASTER_KEY:'ab'.repeat(32),WAHA_WEBHOOK_PUBLIC_BASE_URL:'https://myzap.test',SYNC_SCHEDULER_ENABLED:'false' }, false);
const gateway=new FakeGateway();const shown=new Set<string>();
gateway.onQr=a=>{if(!shown.has(a.id)){shown.add(a.id);gateway.sessions.get(a.externalSessionId)!.status='FAILED';}};
const originalCode=gateway.requestPairingCode.bind(gateway);
gateway.requestPairingCode=async(a,phone)=>{const response=await originalCode(a,phone);gateway.sessions.get(a.externalSessionId)!.status='WORKING';return response;};
const { app, auth } = buildApp(config, connection, { logger: false,gateway });
const token = await auth.invite('browser@example.test');
const connectToken=await auth.invite('connection@example.test');
// Test artifact contains only a synthetic token for a temporary database.
await mkdir(resolve('test-results'), { recursive: true });
await writeFile(resolve('test-results/e2e-invite.json'), JSON.stringify({ token,connectToken }));
await app.listen({ host: '127.0.0.1', port: 4179 });
let stopping = false;
async function shutdown() {
  if (stopping) return; stopping = true; await app.close(); await connection.close();
  if (dirname(resolve(directory)) !== resolve(tmpdir()) || !basename(directory).startsWith('myzap-e2e-')) throw new Error('Unsafe test cleanup path');
  await rm(directory, { recursive: true, force: true });
}
process.once('SIGINT', () => { void shutdown(); }); process.once('SIGTERM', () => { void shutdown(); });
