import { describe, expect, it } from 'vitest';
import { readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { createServer, type Server } from 'node:net';
import setup from '../../../tests/e2e/server.js';

const temporaryDirectories = async () => (await readdir(tmpdir())).filter(name => name.startsWith('myzap-e2e-')).sort();
function listen(server: Server): Promise<void> {
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(4179, '127.0.0.1', () => { server.off('error', reject); resolve(); });
  });
}
function close(server: Server): Promise<void> {
  return new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
}

describe('E2E server lifecycle', () => {
  it('releases the port and temporary SQLite files, including repeated teardown', async () => {
    const before = await temporaryDirectories();
    const shutdown = await setup();
    try {
      expect((await temporaryDirectories()).filter(name => !before.includes(name))).toHaveLength(1);
    } finally { await shutdown(); }
    await shutdown();
    expect(await temporaryDirectories()).toEqual(before);
    const server = createServer();
    await listen(server);
    await close(server);
  });

  it('cleans its temporary database when startup fails on an occupied port', async () => {
    const before = await temporaryDirectories();
    const server = createServer();
    await listen(server);
    try {
      await expect(setup()).rejects.toMatchObject({ code: 'EADDRINUSE' });
      expect(await temporaryDirectories()).toEqual(before);
      expect(server.listening).toBe(true);
    } finally { await close(server); }
  });
});
