import {describe,it,expect} from 'vitest';
import {randomUUID,randomBytes} from 'node:crypto';
import {integrationFixture,remoteMessage} from './integration-fixture.js';
import {commentSummaries} from '../src/integration/comments.js';
import {buildApp} from '../src/app.js';
import {tokenHash} from '../src/auth.js';

describe('comments grouped under publications',()=>{
  it('keeps multiple comments per author in order, preserving edits, unavailable content and tombstones',async()=>{
    const f=await integrationFixture();try{
      const a=await f.connected(),now=f.clock().toISOString();
      const original=await f.integrationStore.run(tx=>f.service.projection.apply(tx,a.id,remoteMessage({chatId:'group@g.us',externalId:'ORIGINAL',aliases:['ORIGINAL']}),now));
      const add=(id:string,body:string|null)=>f.integrationStore.run(tx=>f.service.projection.apply(tx,a.id,remoteMessage({chatId:'group@g.us',externalId:id,aliases:[id],type:'comment',body,contentUnavailable:body===null,participant:'sender@lid',participantName:'Synthetic author',replyTo:'ORIGINAL',sentAt:`2026-12-07T12:00:0${id}.000Z`}),now));
      const first=await add('1','First comment'),second=await add('2','Old text'),third=await add('3',null);
      await f.integrationStore.run(tx=>f.service.projection.apply(tx,a.id,remoteMessage({chatId:'group@g.us',externalId:'2',aliases:['2'],body:'Edited comment'}),now,'message.edited'));
      await f.integrationStore.run(tx=>f.service.projection.apply(tx,a.id,remoteMessage({chatId:'group@g.us',externalId:'1',aliases:['1']}),now,'message.revoked'));
      const chat=(await f.integrationStore.conversationById(a.id,original.conversationId))!,before=await f.connection.db.selectFrom('messages').selectAll().execute();
      const comments=(await commentSummaries(f.integrationStore,a.id,chat,[original])).get(original.id)!;
      expect(comments.map(c=>c.id)).toEqual([first.id,second.id,third.id]);expect(comments.every(c=>c.name==='Synthetic author')).toBe(true);
      expect(comments[0]).toMatchObject({body:null,contentState:'revoked'});expect(comments[1]).toMatchObject({body:'Edited comment',editedAt:now});expect(comments[2]).toMatchObject({body:null,contentState:'unavailable'});
      expect((await f.integrationStore.pageMessages(a.id,chat.id,30)).map(m=>m.id)).toEqual([original.id]);
      expect(await f.connection.db.selectFrom('messages').selectAll().execute()).toEqual(before);
    }finally{await f.close();}
  });
  it('attaches comments across pages and aliases without hiding orphan comments',async()=>{
    const f=await integrationFixture();try{
      const a=await f.connected(),now=f.clock().toISOString();
      const original=await f.integrationStore.run(tx=>f.service.projection.apply(tx,a.id,remoteMessage({chatId:'one@c.us',externalId:'ORIGINAL',aliases:['ORIGINAL','false_one@c.us_ORIGINAL']}),now));
      const comment=await f.integrationStore.run(tx=>f.service.projection.apply(tx,a.id,remoteMessage({chatId:'opaque@lid',externalId:'COMMENT',aliases:['COMMENT'],type:'comment',body:'Synthetic comment',replyTo:'false_one@c.us_ORIGINAL',sentAt:now}),now));
      await f.integrationStore.run(tx=>tx.bindConversationAliases(a.id,original.conversationId,['opaque@lid']));
      const chat=(await f.integrationStore.conversationById(a.id,original.conversationId))!;
      expect((await f.integrationStore.pageMessages(a.id,chat.id,1))[0].id).toBe(original.id);
      expect((await commentSummaries(f.integrationStore,a.id,chat,[original])).get(original.id)?.[0].id).toBe(comment.id);
      const orphan=await f.integrationStore.run(tx=>f.service.projection.apply(tx,a.id,remoteMessage({chatId:'one@c.us',externalId:'ORPHAN',aliases:['ORPHAN'],type:'comment',replyTo:'MISSING',sentAt:now}),now));
      expect((await f.integrationStore.pageMessages(a.id,chat.id,30)).some(m=>m.id===orphan.id)).toBe(true);
    }finally{await f.close();}
  });
  it('serves only scoped comments and allows local reading without creating receipts',async()=>{
    const f=await integrationFixture(),{app}=buildApp(f.config,f.connection,{clock:f.clock,logger:false,gateway:f.gateway,autoWorker:false});
    try{
      const a=await f.connected(),now=f.clock().toISOString();
      const original=await f.integrationStore.run(tx=>f.service.projection.apply(tx,a.id,remoteMessage({chatId:'one@g.us',externalId:'ORIGINAL',aliases:['ORIGINAL']}),now));
      const comment=await f.integrationStore.run(tx=>f.service.projection.apply(tx,a.id,remoteMessage({chatId:'one@g.us',externalId:'COMMENT',aliases:['COMMENT'],type:'comment',body:'Own conversation comment',replyTo:'ORIGINAL',participant:'sender@lid',participantName:'Synthetic author',sentAt:now}),now));
      await f.integrationStore.run(tx=>f.service.projection.apply(tx,a.id,remoteMessage({chatId:'other@g.us',externalId:'FOREIGN',aliases:['FOREIGN'],type:'comment',body:'Other conversation comment',replyTo:'ORIGINAL',sentAt:now}),now));
      const secret=randomBytes(32).toString('base64url');await f.store.repositories.sessions.create({id:randomUUID(),userId:f.owner,tokenHash:tokenHash(secret),createdAt:now,expiresAt:new Date(f.clock().getTime()+86400000).toISOString()});
      const url=`/api/accounts/${a.id}/conversations/${original.conversationId}/messages?limit=1`,headers={cookie:'myzap_dev_session='+secret};expect((await app.inject({url})).statusCode).toBe(401);
      const response=await app.inject({url,headers});expect(response.statusCode).toBe(200);expect(response.json().items[0]).toMatchObject({id:original.id,comments:[{id:comment.id,name:'Synthetic author',body:'Own conversation comment'}]});expect(JSON.stringify(response.json())).not.toContain('Other conversation comment');
      expect((await app.inject({method:'POST',url:`/api/accounts/${a.id}/conversations/${original.conversationId}/local-read`,headers:{...headers,origin:f.config.origin},payload:{messageIds:[comment.id]}})).statusCode).toBe(204);
      expect((await f.connection.db.selectFrom('local_read_states').selectAll().where('message_id','=',comment.id).execute()).length).toBe(1);expect(await f.connection.db.selectFrom('receipt_commands').selectAll().execute()).toEqual([]);
    }finally{await app.close();await f.close();}
  });
});
