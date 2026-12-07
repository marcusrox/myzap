import concurrently from 'concurrently';

const { result } = concurrently([
  { command: 'pnpm --filter @myzap/api dev', name: 'api' },
  { command: 'pnpm --filter @myzap/web dev', name: 'web' },
], { killOthersOn: ['failure', 'success'] });

try { await result; }
catch { process.exitCode = 1; }
