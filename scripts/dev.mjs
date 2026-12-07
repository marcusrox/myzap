import { spawn } from 'node:child_process';
const child = spawn(process.platform === 'win32' ? 'pnpm.cmd' : 'pnpm', ['exec', 'concurrently', '--kill-others', 'pnpm --filter @myzap/api dev', 'pnpm --filter @myzap/web dev'], { stdio: 'inherit', shell: process.platform === 'win32' });
child.on('exit', code => { process.exitCode = code ?? 1; });
