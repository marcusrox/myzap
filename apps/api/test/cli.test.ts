import { describe, it, expect } from 'vitest';
import { spawn } from 'node:child_process';
import { join } from 'node:path';
import { readFile } from 'node:fs/promises';
import { ROOT } from '../src/config.js';
import { fixture } from './fixture.js';

function cli(args: string[]) {
  return new Promise<{ code: number | null; output: string }>((resolve, reject) => {
    const child = spawn(process.execPath, ['--import', 'tsx', 'apps/api/src/cli.ts', ...args], {
      cwd: ROOT, env: { ...process.env, NODE_ENV: 'test', PUBLIC_ORIGIN: 'http://localhost:5173' },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let output = ''; child.stdout.on('data', data => { output += data; }); child.stderr.on('data', data => { output += data; });
    child.on('error', reject); child.on('exit', code => resolve({ code, output }));
  });
}
describe('local CLI', () => {
  it('requires explicit paths, migrates twice, issues an invite and restores without overwriting', async () => {
    const f = await fixture(false);
    try {
      expect((await cli(['migrate'])).code).not.toBe(0);
      expect((await cli(['migrate', '--db', f.path])).code).toBe(0);
      expect((await cli(['migrate', '--db', f.path])).code).toBe(0);
      const result = await cli(['invite', '--db', f.path, '--email', 'cli@example.test']);
      expect(result.code).toBe(0); expect(result.output.trim()).toMatch(/^http:\/\/localhost:5173\/#invite=[A-Za-z0-9_-]{43}$/);
      const backup = join(f.directory, 'cli-backup.sqlite'); const restored = join(f.directory, 'cli-restored.sqlite');
      expect((await cli(['backup', '--db', f.path, '--destination', backup])).code).toBe(0);
      expect((await cli(['restore', '--source', backup, '--destination', restored])).code).toBe(0);
      const before = await readFile(restored);
      expect((await cli(['restore', '--source', backup, '--destination', restored])).code).not.toBe(0);
      expect(await readFile(restored)).toEqual(before);
      expect((await cli(['reset-password', '--db', f.path, '--email', 'cli@example.test', '--password', 'must-not-print-me'])).output).not.toContain('must-not-print-me');
    } finally { await f.close(); }
  });
});
