import { parseArgs } from 'node:util';
import { resolve } from 'node:path';
import { loadConfig } from './config.js';
import { acquireLock, backupDatabase, restoreDatabase, openDatabase, migrate, isReady } from './persistence/database.js';
import { persistence } from './persistence/repositories.js';
import { AuthService } from './auth.js';
import { passwordSchema } from '@myzap/contracts';
import { repairConversations } from './integration/repair.js';
import { repairParticipants } from './integration/repair-participants.js';
import { repairMessageKinds } from './integration/repair-message-kinds.js';
import { repairAddonContent } from './integration/repair-addon-content.js';
import {backupMediaArchive} from './integration/archive-backup.js';
import {migrateMediaFiles} from './integration/media-files.js';
import {integrationStore} from './integration/store.js';

async function hiddenPassword(prompt: string): Promise<string> {
  if (!process.stdin.isTTY) throw new Error('Redefinição de senha exige terminal interativo.');
  process.stdout.write(prompt);
  const input = process.stdin; const wasRaw = input.isRaw;
  return new Promise((accept, reject) => {
    let password = '';
    const cleanup = () => { input.off('data', onData); input.setRawMode(wasRaw); input.pause(); process.stdout.write('\n'); };
    const onData = (data: Buffer) => {
      for (const char of data.toString('utf8')) {
        if (char === '\u0003') { cleanup(); reject(new Error('Cancelado.')); return; }
        if (char === '\r' || char === '\n') { cleanup(); accept(password); return; }
        if (char === '\u007f' || char === '\b') password = password.slice(0, -1);
        else if (char >= ' ' && password.length < 129) password += char;
      }
    };
    input.setRawMode(true); input.resume(); input.on('data', onData);
  });
}
async function main() {
  const { positionals, values } = parseArgs({ allowPositionals: true, options: {
    db: { type: 'string' }, source: { type: 'string' }, destination: { type: 'string' }, email: { type: 'string' },
  } });
  const command = positionals[0];
  if (positionals.length !== 1 || !['migrate', 'backup','backup-all','migrate-media', 'restore', 'invite', 'reset-password','repair-conversations','repair-participants','repair-message-kinds','repair-addon-content'].includes(command ?? '')) throw new Error('Comando inválido. Consulte o README.');
  if (command === 'restore') {
    if (!values.source || !values.destination) throw new Error('Informe --source e --destination.');
    await restoreDatabase(resolve(values.source), resolve(values.destination));
    console.log('Restauração verificada. Configure DATABASE_PATH para o novo arquivo.'); return;
  }
  if (!values.db) throw new Error('Informe --db explicitamente.');
  const path = resolve(values.db);
  if (command === 'backup') {
    if (!values.destination) throw new Error('Informe --destination.');
    await backupDatabase(path, resolve(values.destination)); console.log('Backup concluído.'); return;
  }
  const config = loadConfig({}, process.env.NODE_ENV !== 'test'); const release = acquireLock(path);
  let connection: ReturnType<typeof openDatabase> | undefined;
  try {
    connection = openDatabase(path);
    if(command==='backup-all'){
      if(!values.destination)throw new Error('Informe --destination.');
      console.log(JSON.stringify(await backupMediaArchive(connection,path,config.integration.mediaDirectory,values.destination)));return;
    }
    if (command === 'migrate') { await migrate(connection); console.log('Migrations atualizadas.'); return; }
    if (!await isReady(connection)) throw new Error('Execute db:migrate antes do comando administrativo.');
    if(command==='migrate-media'){console.log(JSON.stringify(await migrateMediaFiles(integrationStore(connection.db),config.integration.mediaDirectory)));return;}
    if(command==='repair-conversations'){console.log(JSON.stringify(await repairConversations(connection,config)));return;}
    if(command==='repair-participants'){console.log(JSON.stringify(await repairParticipants(connection,config)));return;}
    if(command==='repair-message-kinds'){console.log(JSON.stringify(await repairMessageKinds(connection)));return;}
    if(command==='repair-addon-content'){console.log(JSON.stringify(await repairAddonContent(connection,config)));return;}
    if (!values.email) throw new Error('Informe --email.');
    const auth = new AuthService(persistence(connection.db), () => new Date(), config.sessionHours, config.inviteHours);
    if (command === 'invite') {
      const secret = await auth.invite(values.email);
      console.log(`${config.origin}/#invite=${secret}`);
    } else {
      const password = await hiddenPassword('Nova senha (oculta): ');
      passwordSchema.parse(password);
      if (password !== await hiddenPassword('Confirme a senha (oculta): ')) throw new Error('As senhas não coincidem.');
      await auth.resetPassword(values.email, password); console.log('Senha redefinida; sessões revogadas.');
    }
  } finally { await connection?.close(); release(); }
}
main().catch(() => { console.error('Operação não concluída. Confira comando, argumentos, banco, convite e permissões. Nenhum segredo será exibido.'); process.exitCode = 1; });
