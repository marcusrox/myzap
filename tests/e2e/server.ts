import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { resolve, join, dirname, basename } from 'node:path';
import { buildApp } from '../../apps/api/src/app.js';
import { loadConfig } from '../../apps/api/src/config.js';
import { migrate, openDatabase } from '../../apps/api/src/persistence/database.js';
import { FakeGateway } from '../../apps/api/test/fake-gateway.js';
import { FakeTextGateway } from '../../apps/api/test/fake-text-gateway.js';
import { remoteMessage } from '../../apps/api/test/integration-fixture.js';
import { spawnSync } from 'node:child_process';
// Own the server in Playwright's setup/teardown process. Windows webServer
// teardown force-kills shell descendants and cannot run our SQLite/temp cleanup.
export default async function setup() {
  const directory = await mkdtemp(join(tmpdir(), 'myzap-e2e-'));
  let connection: ReturnType<typeof openDatabase> | undefined;
  let app: ReturnType<typeof buildApp>['app'] | undefined;
  let closing: Promise<void> | undefined;
  function shutdown(): Promise<void> {
    return closing ??= (async () => {
      try { await app?.close(); }
      finally {
        try { await connection?.close(); }
        finally {
          if (dirname(resolve(directory)) !== resolve(tmpdir()) || !basename(directory).startsWith('myzap-e2e-')) throw new Error('Unsafe test cleanup path');
          await rm(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
        }
      }
    })();
  }
  try {
    const path = join(directory, 'browser.sqlite'); connection = openDatabase(path);
    await migrate(connection);
    const config = loadConfig({ NODE_ENV: 'test', DATABASE_PATH: path, MEDIA_DIRECTORY:join(directory,'media'), PUBLIC_ORIGIN: 'http://127.0.0.1:4179', PORT: '4179',AUTH_RATE_LIMIT:'100',
      WAHA_ENABLED:'true',WAHA_PROVISIONING_ENABLED:'true',WAHA_RECEIPTS_ENABLED:'true',WAHA_SEND_ENABLED:'true',WAHA_BASE_URL:'https://provider.test',WAHA_API_KEY:'synthetic-only',WAHA_WEBHOOK_HMAC_MASTER_KEY:'ab'.repeat(32),WAHA_WEBHOOK_PUBLIC_BASE_URL:'https://myzap.test',SYNC_SCHEDULER_ENABLED:'false' }, false);
    const gateway=new FakeGateway();const shown=new Set<string>();
    gateway.onQr=a=>{if(!shown.has(a.id)){shown.add(a.id);gateway.sessions.get(a.externalSessionId)!.status='FAILED';}};
    const originalCode=gateway.requestPairingCode.bind(gateway);
    gateway.requestPairingCode=async(a,phone)=>{const response=await originalCode(a,phone);gateway.sessions.get(a.externalSessionId)!.status='WORKING';return response;};
    const textGateway=new FakeTextGateway();
    const built = buildApp(config, connection, { logger: false,gateway,textGateway,receiptGateway:{async send(){ /* Synthetic receipts only. */ }} });
    app = built.app;
    app.get('/__e2e/sends',async()=>({items:textGateway.sends}));
    const { auth } = built;
    const token = await auth.invite('browser@example.test');
    const connectToken=await auth.invite('connection@example.test');
    await auth.register(await auth.invite('inbox@example.test'),'synthetic inbox password');
    const inboxLogin=await auth.login('inbox@example.test','synthetic inbox password');
    const service=built.integration.service;
    const {account}=await service.connect(inboxLogin.user.id);await service.tick();
    gateway.sessions.get(account.externalSessionId)!.status='WORKING';await service.status(inboxLogin.user.id,account.id);
    for(let i=0;i<45;i++){
      await service.store.run(tx=>service.projection.apply(tx,account.id,remoteMessage({externalId:'E2E-'+i,aliases:['E2E-'+i],body:'Mensagem sintética '+i,sentAt:new Date(Date.now()-60000+i*100).toISOString()}),new Date().toISOString()));
    }
    const audio=spawnSync('ffmpeg',['-v','error','-f','lavfi','-i','sine=frequency=440:duration=1','-c:a','libopus','-f','ogg','pipe:1']);
    if(audio.status!==0)throw new Error('FFmpeg is required for E2E audio');gateway.bytes=audio.stdout;
    const image=spawnSync('ffmpeg',['-v','error','-f','lavfi','-i','testsrc=size=1600x1000','-frames:v','1','-f','image2pipe','-vcodec','png','pipe:1']);
    if(image.status!==0)throw new Error('FFmpeg is required for E2E images');
    const originalMedia=gateway.getMessageMedia.bind(gateway),originalDownload=gateway.downloadMedia.bind(gateway);
    gateway.getMessageMedia=async(a,chat,message)=>{const result=await originalMedia(a,chat,message);return ['E2E-IMAGE','E2E-QUOTED-IMAGE'].includes(message)?{mimeType:'image/png',url:'https://provider.test/api/files/synthetic-image.png'}:result;};
    gateway.downloadMedia=async(a,url,max,signal)=>{const bytes=await originalDownload(a,url,max,signal);return url.endsWith('synthetic-image.png')?image.stdout:bytes;};
    await service.store.run(tx=>service.projection.apply(tx,account.id,remoteMessage({externalId:'E2E-AUDIO',aliases:['E2E-AUDIO'],type:'audio',body:null,mimeType:'audio/ogg; codecs=opus',sentAt:new Date().toISOString()}),new Date().toISOString()));
    await service.store.run(tx=>service.projection.apply(tx,account.id,remoteMessage({externalId:'E2E-IMAGE',aliases:['E2E-IMAGE'],type:'image',body:'Imagem de teste',mimeType:'image/png',sentAt:new Date().toISOString()}),new Date().toISOString()));
    await service.store.run(tx=>service.projection.apply(tx,account.id,remoteMessage({externalId:'E2E-QUOTED-IMAGE',aliases:['E2E-QUOTED-IMAGE'],type:'image',body:null,mimeType:'image/png',sentAt:'2026-12-01T12:00:00.000Z'}),new Date().toISOString()));
    await service.store.run(tx=>service.projection.apply(tx,account.id,remoteMessage({externalId:'E2E-QUOTE',aliases:['E2E-QUOTE'],body:'Comentário sobre foto anterior',replyTo:'E2E-QUOTED-IMAGE',sentAt:new Date().toISOString()}),new Date().toISOString()));
    await service.store.run(tx=>service.projection.apply(tx,account.id,remoteMessage({externalId:'E2E-ALBUM',aliases:['E2E-ALBUM'],type:'album',body:'Álbum · 2 fotos',sentAt:new Date().toISOString()}),new Date().toISOString()));
    const chat=(await service.store.pageConversations(account.id,1))[0];await service.store.putConversation({...chat,name:'Conversa sintética'});
    await service.store.run(tx=>service.projection.apply(tx,account.id,remoteMessage({externalId:'STATUS-ONLY',aliases:['STATUS-ONLY'],chatId:'fixture-provisional@lid',sentAt:null,ack:2}),new Date().toISOString(),'message.ack'));
    const provisional=(await service.store.conversation(account.id,'fixture-provisional@lid'))!;await service.store.putConversation({...provisional,name:'Conversa provisória'});
    await service.store.run(tx=>service.projection.apply(tx,account.id,remoteMessage({externalId:'GROUP-NAME',aliases:['GROUP-NAME'],chatId:'fixture-group@g.us',participant:'fixture-sender@lid',participantName:'Participante sintético',participantAliases:['fixture-sender@c.us'],body:'Texto sintético no grupo',sentAt:new Date().toISOString()}),new Date().toISOString()));
    const group=(await service.store.conversation(account.id,'fixture-group@g.us'))!;await service.store.putConversation({...group,name:'Grupo sintético'});
    for(const type of ['reaction','comment'])await service.store.run(tx=>service.projection.apply(tx,account.id,remoteMessage({externalId:'GROUP-'+type,aliases:['GROUP-'+type],chatId:'fixture-group@g.us',participant:'fixture-sender@lid',type,body:null,contentUnavailable:true,replyTo:'GROUP-NAME',sentAt:new Date().toISOString()}),new Date().toISOString()));
    for(const [type,body] of [['reaction','👍'],['comment','Comentário recuperado sintético']])await service.store.run(tx=>service.projection.apply(tx,account.id,remoteMessage({externalId:'GROUP-DECODED-'+type,aliases:['GROUP-DECODED-'+type],chatId:'fixture-group@g.us',participant:'fixture-sender@lid',type,body,replyTo:'GROUP-NAME',sentAt:new Date(Date.now()+1000).toISOString()}),new Date().toISOString()));
    await service.store.run(tx=>service.projection.apply(tx,account.id,remoteMessage({externalId:'GROUP-SECOND-REACTION',aliases:['GROUP-SECOND-REACTION'],chatId:'fixture-group@g.us',participant:'fixture-other@lid',participantName:'Outra pessoa sintética',type:'reaction',body:'🙏',replyTo:'GROUP-NAME',sentAt:new Date(Date.now()+1000).toISOString()}),new Date().toISOString()));
    app.post('/__e2e/reactions',async()=>{for(const [participant,body] of [['fixture-sender@lid','💚'],['fixture-other@lid','']])await service.store.run(tx=>service.projection.apply(tx,account.id,remoteMessage({externalId:'GROUP-UPDATE-'+participant,aliases:['GROUP-UPDATE-'+participant],chatId:'fixture-group@g.us',participant,type:'reaction',body,replyTo:'GROUP-NAME',sentAt:new Date(Date.now()+5000).toISOString()}),new Date().toISOString()));return {ok:true};});
    app.post('/__e2e/comments',async()=>{
      await service.store.run(tx=>service.projection.apply(tx,account.id,remoteMessage({externalId:'GROUP-LIVE-COMMENT',aliases:['GROUP-LIVE-COMMENT'],chatId:'fixture-group@g.us',participant:'fixture-other@lid',type:'comment',body:'Novo comentário sintético',replyTo:'GROUP-NAME',sentAt:new Date(Date.now()+6000).toISOString()}),new Date().toISOString()));
      await service.store.run(tx=>service.projection.apply(tx,account.id,remoteMessage({externalId:'GROUP-comment',aliases:['GROUP-comment'],chatId:'fixture-group@g.us'}),new Date().toISOString(),'message.revoked'));return {ok:true};
    });
    for(const [id,body] of [['fixture-peer@c.us','Trecho PN'],['fixture-opaque@lid','Trecho LID']]){
      await service.store.run(tx=>service.projection.apply(tx,account.id,remoteMessage({externalId:'ID-'+body,aliases:['ID-'+body],chatId:id,body,sentAt:new Date().toISOString()}),new Date().toISOString()));
      const c=(await service.store.conversation(account.id,id))!;await service.store.putConversation({...c,name:'Contato de teste',nameRank:100});
    }
    app.post('/__e2e/merge',async()=>{await service.store.run(async tx=>{const c=(await tx.conversation(account.id,'fixture-peer@c.us'))!;const root=await tx.bindConversationAliases(account.id,c.id,['fixture-opaque@lid']);await tx.putConversation({...root,name:'Contato unificado',nameRank:100});});return {ok:true};});
    // Only this temporary fake server exposes a deterministic event fixture.
    app.post('/__e2e/message',async()=>{await service.store.run(tx=>service.projection.apply(tx,account.id,remoteMessage({externalId:'E2E-LIVE',aliases:['E2E-LIVE'],body:'Nova mensagem sintética',sentAt:new Date().toISOString()}),new Date().toISOString()));return {ok:true};});
    await app.listen({ host: '127.0.0.1', port: 4179 });
    // Test artifact contains only a synthetic token for a temporary database.
    await mkdir(resolve('test-results'), { recursive: true });
    await writeFile(resolve('test-results/e2e-invite.json'), JSON.stringify({ token,connectToken }));
    return shutdown;
  } catch (error) {
    await shutdown();
    throw error;
  }
}
