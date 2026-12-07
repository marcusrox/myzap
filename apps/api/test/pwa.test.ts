import { describe,it,expect } from 'vitest';
import { randomUUID,randomBytes } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { Migrator } from 'kysely/migration';
import { integrationFixture,remoteMessage } from './integration-fixture.js';
import { fixture,seedUser } from './fixture.js';
import { migrate,migrations } from '../src/persistence/database.js';
import { pwaStore } from '../src/pwa/store.js';
import { ReceiptService,WahaReceiptGateway,type ReceiptGateway } from '../src/pwa/receipts.js';
import { IntegrationError } from '../src/integration/model.js';
import { buildApp } from '../src/app.js';
import { MediaService } from '../src/integration/media.js';
import { tokenHash } from '../src/auth.js';
import { AccountEvents } from '../src/pwa/sse.js';
import { EventEmitter } from 'node:events';
import type { ServerResponse } from 'node:http';

async function receiptsFixture(){
  const f=await integrationFixture();f.config.integration.receiptsEnabled=true;f.service.config.receiptsEnabled=true;
  await f.store.repositories.preferences.create(f.owner,f.clock().toISOString());
  const a=await f.connected();const store=pwaStore(f.connection.db),calls:string[]=[];
  const gateway:ReceiptGateway={async send(_a,_c,_m,_p,type){calls.push(type);}};
  const receipts=new ReceiptService(store,f.service,gateway,()=>f.clock().toISOString());f.service.onReceiptJob=j=>receipts.process(j);
  const m=await f.integrationStore.run(tx=>f.service.projection.apply(tx,a.id,remoteMessage({type:'audio',mimeType:'audio/ogg; codecs=opus'}),f.clock().toISOString()));
  const input=(overrides={})=>({messageIds:[m.id],requestKey:randomUUID(),type:'read' as 'read'|'played',reason:'explicit' as 'explicit'|'visible'|'playback',preferenceRevision:0,...overrides});
  const drain=async()=>{for(let i=0;i<8;i++)if(!await f.service.tick())break;};
  return {...f,a,m,store,calls,receiptGateway:gateway,receipts,input,drain};
}
describe('PWA state and consent',()=>{
  it('checks remote correlation before sending a narrowly scoped receipt',async()=>{
    const f=await receiptsFixture();try{
      const calls:{url:string;body:unknown}[]=[];let correlated=true;
      const transport:typeof fetch=async(url,init)=>{
        calls.push({url:String(url),body:init?.body?JSON.parse(String(init.body)):null});
        if(String(url).includes('/api/sessions/'))return new Response(JSON.stringify({name:f.a.externalSessionId,status:'WORKING',config:{metadata:{'myzap.accountId':correlated?f.a.id:'foreign','myzap.creationOperationId':f.a.creationOperationId}}}),{status:200});
        return new Response(null,{status:201});
      };
      const gateway=new WahaReceiptGateway(f.config.integration,transport);
      await gateway.send(f.a,'synthetic@lid','false_synthetic@lid_MESSAGE',null,'played');
      expect(calls).toHaveLength(2);expect(calls[1].url).toBe('https://provider.test/api/sendSeen');
      expect(calls[1].body).toMatchObject({session:f.a.externalSessionId,chatId:'synthetic@lid',messageIds:['false_synthetic@lid_MESSAGE'],type:'played'});
      correlated=false;await expect(gateway.send(f.a,'synthetic@lid','MESSAGE',null,'read')).rejects.toMatchObject({code:'RECEIPT_REJECTED'});expect(calls).toHaveLength(3);
    }finally{await f.close();}
  });
  it('protects HTTP reading, preferences and event streams and validates a whole read batch before mutation',async()=>{
    const f=await integrationFixture();const {app}=buildApp(f.config,f.connection,{clock:f.clock,logger:false,gateway:f.gateway,autoWorker:false});
    try{
      const a=await f.connected(),m=await f.integrationStore.run(tx=>f.service.projection.apply(tx,a.id,remoteMessage(),f.clock().toISOString()));
      const other=await seedUser(f.store,'foreign@example.test');
      async function cookie(owner:string){const secret=randomBytes(32).toString('base64url');await f.store.repositories.sessions.create({id:randomUUID(),userId:owner,tokenHash:tokenHash(secret),createdAt:f.clock().toISOString(),expiresAt:new Date(f.clock().getTime()+86400000).toISOString()});return 'myzap_dev_session='+secret;}
      const own=await cookie(f.owner),foreign=await cookie(other),store=pwaStore(f.connection.db);
      const url=`/api/accounts/${a.id}/conversations/${m.conversationId}/local-read`;
      expect((await app.inject({url:`/api/accounts/${a.id}/events`})).statusCode).toBe(401);
      expect((await app.inject({url:`/api/accounts/${a.id}/events`,headers:{cookie:foreign}})).statusCode).toBe(404);
      expect((await app.inject({method:'POST',url,headers:{cookie:own,origin:f.config.origin},payload:{messageIds:[m.id,randomUUID()]}})).statusCode).toBe(404);
      expect(await store.seen(a.id,m.id)).toBeNull();
      expect((await app.inject({method:'POST',url,headers:{cookie:foreign,origin:f.config.origin},payload:{messageIds:[m.id]}})).statusCode).toBe(404);
      expect((await app.inject({method:'POST',url,headers:{cookie:own,origin:f.config.origin},payload:{messageIds:[m.id]}})).statusCode).toBe(204);
      expect(await store.seen(a.id,m.id)).not.toBeNull();
    }finally{await app.close();await f.close();}
  });
  it('streams only revision numbers and closes when authentication is revoked',async()=>{
    const f=await receiptsFixture(),hub=new AccountEvents(f.store);let authorized=true;
    class Response extends EventEmitter {chunks:string[]=[];ended=false;write(s:string){this.chunks.push(s);return true;}end(){this.ended=true;this.emit('close');return this;}}
    const response=new Response();
    try{
      hub.subscribe(f.owner,f.a.id,response as unknown as ServerResponse,async()=>authorized);
      // Wait for the initial asynchronous revision read, then revoke the session.
      for(let i=0;i<20&&!response.chunks.length;i++)await new Promise(r=>setTimeout(r,5));
      expect(response.chunks.join('')).toMatch(/event: invalidate/);expect(response.chunks.join('')).not.toContain('synthetic text');
      authorized=false;await hub.tick();expect(response.ended).toBe(true);expect(response.chunks.join('')).toContain('event: expired');
    }finally{hub.close();await f.close();}
  });
  it('keeps local reading separate from receipts',async()=>{
    const f=await receiptsFixture();const built=buildApp(f.config,f.connection,{logger:false,gateway:f.gateway,autoWorker:false});
    try {
      const p=await f.store.preferences(f.owner);expect(p.sendReadReceipts).toBe(false);expect(p.sendPlayedReceipts).toBe(false);
      expect((await f.store.summary(f.a.id,f.m.conversationId)).unreadCount).toBe(1);
      await f.store.markSeen(f.a.id,[f.m.id],f.clock().toISOString());
      expect((await f.store.summary(f.a.id,f.m.conversationId)).unreadCount).toBe(0);expect(f.calls).toEqual([]);
    }finally{await built.app.close();await f.close();}
  });
  it('publishes revisions only after commit and rolls them back with projection data',async()=>{
    const f=await receiptsFixture();try{
      const before=await f.store.revision(f.a.id);
      await expect(f.integrationStore.run(async tx=>{await f.service.projection.apply(tx,f.a.id,remoteMessage({externalId:'ROLLBACK',aliases:['ROLLBACK']}),f.clock().toISOString());throw Error('rollback');})).rejects.toThrow('rollback');
      expect(await f.store.revision(f.a.id)).toBe(before);
      await f.integrationStore.run(tx=>f.service.projection.apply(tx,f.a.id,remoteMessage({externalId:'COMMIT',aliases:['COMMIT']}),f.clock().toISOString()));
      expect(await f.store.revision(f.a.id)).toBeGreaterThan(before);
    }finally{await f.close();}
  });
  it('deduplicates explicit requests and never treats a playback preference as consent for unrelated messages',async()=>{
    const f=await receiptsFixture();try{
      const input=f.input(),one=await f.receipts.request(f.owner,f.a.id,f.m.conversationId,input),two=await f.receipts.request(f.owner,f.a.id,f.m.conversationId,input);
      expect(one.id).toBe(two.id);await f.drain();expect(f.calls).toEqual(['read']);
      const again=await f.receipts.request(f.owner,f.a.id,f.m.conversationId,f.input());await f.drain();expect((await f.store.command(again.id))?.status).toBe('done');expect(f.calls).toEqual(['read']);
      await expect(f.receipts.request(f.owner,f.a.id,f.m.conversationId,f.input({type:'played',reason:'playback'}))).rejects.toMatchObject({code:'RECEIPT_CONSENT_REQUIRED'});
      await expect(f.receipts.request('other-user',f.a.id,f.m.conversationId,input)).rejects.toMatchObject({code:'RESOURCE_NOT_FOUND'});
    }finally{await f.close();}
  });
  it('sends read before played with playback consent even when automatic reading is off',async()=>{
    const f=await receiptsFixture();try{
      await f.store.setPreferences(f.owner,false,true,f.clock().toISOString());
      const command=await f.receipts.request(f.owner,f.a.id,f.m.conversationId,f.input({type:'played',reason:'playback',preferenceRevision:1}));await f.drain();
      expect(f.calls).toEqual(['read','played']);expect((await f.store.command(command.id))?.status).toBe('done');
    }finally{await f.close();}
  });
  it('cancels queued automatic work when consent changes and does not send for revoked content',async()=>{
    const f=await receiptsFixture();try{
      await f.store.setPreferences(f.owner,true,false,f.clock().toISOString());
      const c=await f.receipts.request(f.owner,f.a.id,f.m.conversationId,f.input({reason:'visible',preferenceRevision:1}));
      await f.store.setPreferences(f.owner,false,false,f.clock().toISOString());await f.drain();expect(f.calls).toEqual([]);expect((await f.store.command(c.id))?.status).toBe('cancelled');
      const explicit=await f.receipts.request(f.owner,f.a.id,f.m.conversationId,f.input());
      await f.integrationStore.run(tx=>f.service.projection.apply(tx,f.a.id,remoteMessage(),f.clock().toISOString(),'message.revoked'));await f.drain();
      expect(f.calls).toEqual([]);expect((await f.store.command(explicit.id))?.status).toBe('failed');
    }finally{await f.close();}
  });
  it('records ambiguous receipt outcomes and blocks blind replay of the target',async()=>{
    const f=await receiptsFixture();try{
      f.receiptGateway.send=async()=>{f.calls.push('read');throw new IntegrationError('RECEIPT_RESULT_UNKNOWN');};
      const c=await f.receipts.request(f.owner,f.a.id,f.m.conversationId,f.input());await f.drain();expect((await f.store.command(c.id))?.status).toBe('unknown');
      const again=await f.receipts.request(f.owner,f.a.id,f.m.conversationId,f.input());await f.drain();expect((await f.store.command(again.id))?.status).toBe('unknown');expect(f.calls).toEqual(['read']);
    }finally{await f.close();}
  });
  it('converts audio privately, reuses the variant, and revokes both representations',async()=>{
    const f=await receiptsFixture();const media=new MediaService(f.integrationStore,f.gateway,f.config.integration,f.clock);
    try{
      const encoded=spawnSync('ffmpeg',['-v','error','-f','lavfi','-i','sine=duration=0.2','-c:a','libopus','-f','ogg','pipe:1']);expect(encoded.status).toBe(0);f.gateway.bytes=encoded.stdout;
      const asset=(await f.integrationStore.messageMedia(f.a.id,f.m.id))!;
      const file=await media.getFormat(f.owner,f.a.id,asset.id,false,'mp3');expect(file.mimeType).toBe('audio/mpeg');
      const probe=spawnSync('ffprobe',['-v','error','-show_entries','stream=codec_name','-of','json','-i','pipe:0'],{input:await readFile(file.path)});expect(JSON.parse(probe.stdout.toString()).streams[0].codec_name).toBe('mp3');
      expect(await media.getFormat(f.owner,f.a.id,asset.id,true,'mp3')).toEqual(file);
      await expect(media.getFormat('other',f.a.id,asset.id,false,'mp3')).rejects.toMatchObject({code:'RESOURCE_NOT_FOUND'});
      await f.integrationStore.run(tx=>f.service.projection.apply(tx,f.a.id,remoteMessage(),f.clock().toISOString(),'message.revoked'));
      await expect(media.getFormat(f.owner,f.a.id,asset.id,false,'mp3')).rejects.toMatchObject({code:'MEDIA_REVOKED'});
      expect((await f.integrationStore.mediaVariant(f.a.id,asset.id))?.status).toBe('revoked');
    }finally{media.stop();await f.close();}
  });
  it('upgrades populated 004 preserving identities and establishes an unread baseline',async()=>{
    const f=await fixture(false);try{
      const old=Object.fromEntries(Object.entries(migrations).slice(0,4));const migrator=new Migrator({db:f.connection.db,provider:{getMigrations:async()=>old}});expect((await migrator.migrateToLatest()).error).toBeUndefined();
      const user=await seedUser(f.store);await f.store.repositories.accounts.create({id:'legacy',ownerUserId:user,providerId:'test',externalSessionId:'legacy',createdAt:f.clock().toISOString()});
      await migrate(f.connection);await migrate(f.connection);
      expect((await f.store.repositories.accounts.listByOwner(user))[0].id).toBe('legacy');
      expect(await pwaStore(f.connection.db).revision('legacy')).toBe(0);expect(f.connection.native.pragma('foreign_key_check')).toEqual([]);
    }finally{await f.close();}
  });
});
