import { describe,it,expect,vi } from 'vitest';
import { randomBytes,randomUUID } from 'node:crypto';
import { integrationFixture,remoteMessage } from './integration-fixture.js';
import { fakePng } from './fake-gateway.js';
import { seedUser } from './fixture.js';
import { tokenHash } from '../src/auth.js';
import { buildApp } from '../src/app.js';
import { AvatarService } from '../src/integration/avatars.js';
import { WahaGateway,validateAvatarUrl } from '../src/integration/gateway.js';
import { IntegrationError } from '../src/integration/model.js';

const bytes=Buffer.from(fakePng,'base64');
const photo={bytes,mimeType:'image/png'};

describe('private contact and group avatars',()=>{
  it('persists photos, deduplicates requests and refreshes after 24 hours; caches absence and failures',async()=>{
    const f=await integrationFixture();
    try{
      const a=await f.connected();
      await f.integrationStore.run(tx=>f.service.projection.apply(tx,a.id,remoteMessage(),f.clock().toISOString()));
      const c=(await f.integrationStore.pageConversations(a.id,1))[0];
      const fetch=vi.fn(async():Promise<typeof photo|null>=>photo),gateway=Object.assign(f.gateway,{getConversationAvatar:fetch});
      const cache=new AvatarService(f.connection.db,gateway,true,f.clock);
      const results=await Promise.all([cache.get(a,c),cache.get(a,c)]);expect(results).toEqual([photo,photo]);expect(fetch).toHaveBeenCalledTimes(1);
      // A new service instance reads the persisted bytes without the provider.
      expect(await new AvatarService(f.connection.db,gateway,false,f.clock).get(a,c)).toEqual(photo);
      f.advance(25);fetch.mockResolvedValue(null);
      expect(await cache.get(a,c)).toBeNull();expect(await cache.get(a,c)).toBeNull();expect(fetch).toHaveBeenCalledTimes(2);
      f.advance(1.1);fetch.mockRejectedValue(new IntegrationError('PROVIDER_TIMEOUT',true));
      expect(await cache.get(a,c)).toBeNull();expect(await cache.get(a,c)).toBeNull();expect(fetch).toHaveBeenCalledTimes(3);
      f.advance(0.1);fetch.mockResolvedValue(photo);expect(await cache.get(a,c)).toEqual(photo);expect(fetch).toHaveBeenCalledTimes(4);
      await cache.stop();
    }finally{await f.close();}
  });

  it('authorizes before reading cached bytes and serves images without exposing provider URLs',async()=>{
    const f=await integrationFixture();const fetch=vi.fn(async():Promise<typeof photo|null>=>photo),gateway=Object.assign(f.gateway,{getConversationAvatar:fetch});
    const {app}=buildApp(f.config,f.connection,{gateway,clock:f.clock,autoWorker:false,logger:false,serveStatic:false});
    try{
      const a=await f.connected();await f.integrationStore.run(tx=>f.service.projection.apply(tx,a.id,remoteMessage(),f.clock().toISOString()));
      const c=(await f.integrationStore.pageConversations(a.id,1))[0],url=`/api/accounts/${a.id}/conversations/${c.id}/avatar`;
      async function cookie(userId:string){const secret=randomBytes(32).toString('base64url');await f.store.repositories.sessions.create({id:randomUUID(),userId,tokenHash:tokenHash(secret),createdAt:f.clock().toISOString(),expiresAt:new Date(f.clock().getTime()+86400000).toISOString()});return 'myzap_dev_session='+secret;}
      const own=await cookie(f.owner),foreign=await cookie(await seedUser(f.store,'avatar-other@example.test'));
      const response=await app.inject({url,headers:{cookie:own}});expect(response.statusCode).toBe(200);expect(response.rawPayload).toEqual(bytes);
      expect(response.headers['content-type']).toBe('image/png');expect(response.headers['cache-control']).toBe('no-store');expect(response.headers.location).toBeUndefined();
      expect((await app.inject({url,headers:{cookie:foreign}})).statusCode).toBe(404);
      expect((await app.inject({url})).statusCode).toBe(401);
      expect((await app.inject({url:url.replace(c.id,randomUUID()),headers:{cookie:own}})).statusCode).toBe(404);
      expect(fetch).toHaveBeenCalledTimes(1);
      f.advance(25);fetch.mockResolvedValueOnce(null);
      expect((await app.inject({url,headers:{cookie:await cookie(f.owner)}})).statusCode).toBe(404);
    }finally{await app.close();await f.close();}
  });

  it('bounds the persistent cache and rejects invalid image bodies',async()=>{
    const f=await integrationFixture();
    try{
      const a=await f.connected(),fetch=vi.fn(async()=>photo),gateway=Object.assign(f.gateway,{getConversationAvatar:fetch});
      const cache=new AvatarService(f.connection.db,gateway,true,f.clock);
      for(let i=0;i<130;i++){
        const c={id:randomUUID(),accountId:a.id,externalId:`${i}@c.us`,name:null,kind:'direct',activityAt:f.clock().toISOString(),createdAt:f.clock().toISOString()};
        await f.integrationStore.putConversation(c);await cache.get(a,c);f.advance(0.001);
      }
      expect(await f.connection.db.selectFrom('avatar_cache').selectAll().execute()).toHaveLength(128);
      const c=(await f.integrationStore.conversation(a.id,'129@c.us'))!;f.advance(25);
      fetch.mockResolvedValue({bytes:Buffer.from('<html>not a picture</html>'),mimeType:'image/png'});
      expect(await cache.get(a,c)).toBeNull();
      fetch.mockResolvedValue({bytes:Buffer.alloc(524289),mimeType:'image/png'});f.advance(1);
      expect(await cache.get(a,c)).toBeNull();await cache.stop();
    }finally{await f.close();}
  });

  it('uses contact/group endpoints and downloads only allowed images without leaking credentials',async()=>{
    const f=await integrationFixture();
    try{
      const a=await f.connected(),calls:{url:string;init:RequestInit}[]=[];
      let imageUrl='https://pps.whatsapp.net/avatar.jpg?token=synthetic';
      const gateway=new WahaGateway(f.config.integration,async(url,init)=>{
        calls.push({url,init});
        if(new URL(url).hostname==='pps.whatsapp.net')return new Response(bytes);
        return Response.json(url.includes('/groups/')?{url:imageUrl}:{profilePictureURL:imageUrl});
      });
      const c={id:randomUUID(),accountId:a.id,externalId:'123@c.us',name:null,kind:'direct',activityAt:f.clock().toISOString(),createdAt:f.clock().toISOString()};
      expect(await gateway.getConversationAvatar(a,c)).toEqual(photo);
      expect(calls[0].url).toContain('/api/contacts/profile-picture?');expect(calls[0].init.headers).toHaveProperty('X-Api-Key');
      expect(calls[1].init.headers).not.toHaveProperty('X-Api-Key');expect(calls[1].init.redirect).toBe('error');expect(calls[1].init.credentials).toBe('omit');
      expect(await gateway.getConversationAvatar(a,{...c,kind:'group',externalId:'123@g.us'})).toEqual(photo);
      expect(calls[2].url).toContain('/groups/123%40g.us/picture?refresh=false');
      imageUrl='https://localhost/private';await expect(gateway.getConversationAvatar(a,c)).rejects.toThrow('PROVIDER_RESPONSE_INVALID');expect(calls).toHaveLength(5);
      for(const url of ['http://pps.whatsapp.net/x','https://user:key@pps.whatsapp.net/x','https://pps.whatsapp.net.evil.test/x','https://127.0.0.1/x','https://pps.whatsapp.net:123/x','https://provider.test/admin'])expect(()=>validateAvatarUrl(f.config.integration.baseUrl,url)).toThrow();
      const missing=new WahaGateway(f.config.integration,async()=>Response.json({profilePictureURL:null}));expect(await missing.getConversationAvatar(a,c)).toBeNull();
      const oversized=new WahaGateway(f.config.integration,async url=>url.includes('/api/contacts/')?Response.json({profilePictureURL:'https://pps.whatsapp.net/x'}):new Response(Buffer.alloc(524289)));
      await expect(oversized.getConversationAvatar(a,c)).rejects.toThrow('MEDIA_TOO_LARGE');
    }finally{await f.close();}
  });
});
