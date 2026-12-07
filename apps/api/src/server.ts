import { loadConfig } from './config.js';
import { openDatabase, acquireLock } from './persistence/database.js';
import { buildApp } from './app.js';

async function main() {
  const config = loadConfig(); const release = acquireLock(config.databasePath);
  let connection: ReturnType<typeof openDatabase> | undefined;
  try {
    connection = openDatabase(config.databasePath);
    const { app } = buildApp(config, connection);
    let shuttingDown = false;
    const shutdown = async () => {
      if (shuttingDown) return; shuttingDown = true;
      await app.close(); await connection?.close(); release();
    };
    process.once('SIGTERM', () => { void shutdown(); });
    process.once('SIGINT', () => { void shutdown(); });
    await app.listen({ host: config.host, port: config.port });
  } catch {
    await connection?.close(); release(); throw new Error('Não foi possível iniciar a API. Confira configuração, permissões e porta.');
  }
}
main().catch((error: unknown) => {
  console.error(error instanceof Error && error.message.startsWith('Configuração inválida:')
    ? error.message : 'Falha ao iniciar a API. Confira configuração, permissões, lock e porta.');
  process.exitCode = 1;
});
