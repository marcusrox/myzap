import {describe,it,expect} from 'vitest';
import type {MessageItem} from '@myzap/contracts';
import {randomBytes} from 'node:crypto';
import {integrationFixture,remoteMessage} from './integration-fixture.js';
import {buildApp} from '../src/app.js';
import {tokenHash} from '../src/auth.js';
import {seedUser} from './fixture.js';
import {encodeCursor} from '../src/integration/security.js';
describe('integration HTTP boundaries',()=>{
  it('separates raw webhook parser and authentication while preserving browser protections',async()=>{
    const f=await integrationFixture();const {app}=buildApp(f.config,f.connection,{gateway:f.gateway,clock:f.clock,autoWorker:false,logger:false,serveStatic:false});
    try{
      const a=await f.connect();const event=f.signed(a,'unhandled.event',{large:'x'.repeat(20000)},'large');
      const url=`/integrations/waha/test/${a.id}/events`,headers={'content-type':'application/json','x-webhook-hmac-algorithm':'sha512','x-webhook-hmac':event.signature};
      expect((await app.inject({method:'POST',url,headers,payload:event.bytes})).statusCode).toBe(200);
      expect((await app.inject({method:'POST',url,headers:{...headers,'x-webhook-hmac':'0'.repeat(128)},payload:event.bytes})).statusCode).toBe(401);
      expect((await app.inject({method:'POST',url,headers:{...headers,'content-encoding':'gzip'},payload:event.bytes})).statusCode).toBe(415);
      expect((await app.inject({method:'POST',url,headers,payload:Buffer.alloc(1024*1024+1)})).statusCode).toBe(413);
      expect((await app.inject({method:'POST',url:'/api/auth/login',headers:{origin:f.config.origin},payload:{email:'a@example.test',password:'x'.repeat(20000)}})).statusCode).toBe(413);
      expect((await app.inject({method:'POST',url:'/api/accounts/connect',payload:{}})).statusCode).toBe(403);
      expect((await app.inject({method:'POST',url:'/api/accounts/connect',headers:{origin:f.config.origin},payload:{}})).statusCode).toBe(401);
    }finally{await app.close();await f.close();}
  });
  it('authorizes local pages/media, validates cursor scope and forbids custom session configuration',async()=>{
    const f=await integrationFixture();const {app}=buildApp(f.config,f.connection,{gateway:f.gateway,clock:f.clock,autoWorker:false,logger:false,serveStatic:false});
    try{
      const a=await f.connect(),other=await seedUser(f.store,'other@example.test');
      async function cookie(userId:string){const secret=randomBytes(32).toString('base64url');await f.store.repositories.sessions.create({id:randomBytes(16).toString('hex'),userId,tokenHash:tokenHash(secret),createdAt:f.clock().toISOString(),expiresAt:new Date(f.clock().getTime()+86400000).toISOString()});return 'myzap_dev_session='+secret;}
      const own=await cookie(f.owner),foreign=await cookie(other);
      const forged=await app.inject({method:'POST',url:'/api/accounts/connect',headers:{origin:f.config.origin,cookie:own},payload:{sessionId:'old-session'}});expect(forged.statusCode).toBe(400);
      for(let i=0;i<3;i++)await f.integrationStore.run(tx=>f.service.projection.apply(tx,a.id,remoteMessage({externalId:'M'+i,aliases:['M'+i],mimeType:i===0?'audio/ogg':null,type:i===0?'audio':'text'}),f.clock().toISOString()));
      const c=(await f.integrationStore.pageConversations(a.id,10))[0];const base=`/api/accounts/${a.id}/conversations/${c.id}/messages`;
      const first=await app.inject({url:base+'?limit=2',headers:{cookie:own}});expect(first.statusCode).toBe(200);expect(first.json().items).toHaveLength(2);expect(first.headers['cache-control']).toBe('no-store');
      const second=await app.inject({url:base+'?limit=2&cursor='+first.json().nextCursor,headers:{cookie:own}});expect(second.json().items).toHaveLength(1);
      expect(new Set([...first.json().items,...second.json().items].map(m=>m.id)).size).toBe(3);
      const invalid=encodeCursor('different','messages:'+c.id,[f.clock().toISOString(),'x']);expect((await app.inject({url:base+'?cursor='+invalid,headers:{cookie:own}})).statusCode).toBe(400);
      expect((await app.inject({url:base,headers:{cookie:foreign}})).statusCode).toBe(404);
      const message=await f.integrationStore.message(a.id,c.id,'M0'),asset=await f.integrationStore.messageMedia(a.id,message!.id);const media=`/api/accounts/${a.id}/media/${asset!.id}`;
      expect((await app.inject({method:'HEAD',url:media,headers:{cookie:own}})).statusCode).toBe(409);
      expect((await app.inject({url:media,headers:{cookie:foreign}})).statusCode).toBe(404);
      const bytes=await app.inject({url:media,headers:{cookie:own}});expect(bytes.statusCode).toBe(200);expect(bytes.rawPayload).toEqual(f.gateway.bytes);
      expect(bytes.headers['content-disposition']).toMatch(/^inline; filename="[0-9a-f-]+\.ogg"$/);
      expect(bytes.headers['content-disposition']).toMatch(/^inline; filename="[0-9a-f-]+\.ogg"$/);
      const range=await app.inject({url:media,headers:{cookie:own,range:'bytes=1-3'}});expect(range.statusCode).toBe(206);expect(range.rawPayload).toEqual(f.gateway.bytes.subarray(1,4));
      expect((await app.inject({url:media,headers:{cookie:own,range:'bytes=999-1000'}})).statusCode).toBe(416);
      const head=await app.inject({method:'HEAD',url:media,headers:{cookie:own}});expect(head.statusCode).toBe(200);expect(head.body).toBe('');
      await f.integrationStore.run(tx=>f.service.projection.apply(tx,a.id,remoteMessage({externalId:'M0',aliases:['M0']}),f.clock().toISOString(),'message.revoked'));
      expect((await app.inject({url:media,headers:{cookie:own}})).statusCode).toBe(200);
      expect((await app.inject({url:media,headers:{cookie:foreign}})).statusCode).toBe(404);
      const preserved=(await app.inject({url:base+'?limit=100',headers:{cookie:own}})).json<{items:MessageItem[]}>().items.find(m=>m.mediaId===asset!.id);
      expect(preserved).toMatchObject({contentState:'revoked',mediaArchived:true,body:null});
    }finally{await app.close();await f.close();}
  });
});
