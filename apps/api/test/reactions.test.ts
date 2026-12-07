import {describe,it,expect} from 'vitest';
import {randomBytes,randomUUID} from 'node:crypto';
import {integrationFixture,remoteMessage} from './integration-fixture.js';
import {reactionSummaries} from '../src/integration/reactions.js';
import {buildApp} from '../src/app.js';
import {tokenHash} from '../src/auth.js';
import {pwaStore} from '../src/pwa/store.js';

describe('reactions attached to original messages',()=>{
  it('keeps one current reaction per person, with changes, removals, unavailable emoji and verified aliases',async()=>{
    const f=await integrationFixture();try{
      const a=await f.connected(),now=f.clock().toISOString();let n=0;
      const add=(participant:string,body:string|null)=>f.integrationStore.run(tx=>f.service.projection.apply(tx,a.id,remoteMessage({chatId:'group@g.us',externalId:'REACTION'+(++n),aliases:['REACTION'+n],type:'reaction',participant,body,contentUnavailable:body===null,replyTo:'ORIGINAL',sentAt:`2026-12-07T12:00:${String(n).padStart(2,'0')}.000Z`}),now));
      const original=await f.integrationStore.run(tx=>f.service.projection.apply(tx,a.id,remoteMessage({chatId:'group@g.us',externalId:'ORIGINAL',aliases:['ORIGINAL']}),now));
      const chat=(await f.integrationStore.conversationById(a.id,original.conversationId))!;
      await f.integrationStore.putConversation({id:randomUUID(),accountId:a.id,externalId:'person@c.us',name:'Saved contact',nameRank:100,kind:'direct',activityAt:now,createdAt:now});
      const contact=(await f.integrationStore.conversation(a.id,'person@c.us'))!;await f.integrationStore.run(tx=>tx.bindConversationAliases(a.id,contact.id,['opaque@lid']));
      await add('person@c.us','👍');await add('opaque@lid','💚');await add('removed@lid','👍');await add('removed@lid','');
      await add('unknown@lid','👍');await add('unknown@lid',null);const revoked=await add('revoked@lid','🙏');
      await f.integrationStore.run(tx=>f.service.projection.apply(tx,a.id,remoteMessage({chatId:'group@g.us',externalId:revoked.externalId,aliases:[revoked.externalId]}),now,'message.revoked'));
      await pwaStore(f.connection.db).markSeen(a.id,[original.id],now);
      const before=await f.connection.db.selectFrom('messages').selectAll().execute();
      const summaries=await reactionSummaries(f.integrationStore,a.id,chat,[original]);
      expect(summaries.get(original.id)?.map(r=>[r.emoji,r.name])).toEqual([['💚','Saved contact'],[null,'Contato · nknown']]);
      expect(await f.connection.db.selectFrom('messages').selectAll().execute()).toEqual(before);
      expect((await f.integrationStore.pageMessages(a.id,chat.id,30)).map(m=>m.id)).toEqual([original.id]);
      expect((await pwaStore(f.connection.db).summary(a.id,chat.id)).unreadCount).toBe(0);
    }finally{await f.close();}
  });
  it('filters linked reactions before pagination and preserves a fallback until the original arrives',async()=>{
    const f=await integrationFixture();try{
      const a=await f.connected(),now=f.clock().toISOString();
      const add=(externalId:string,type:string,replyTo:string|null,sentAt:string)=>f.integrationStore.run(tx=>f.service.projection.apply(tx,a.id,remoteMessage({chatId:'group@g.us',externalId,aliases:[externalId],type,replyTo,body:type==='reaction'?'👍':'Synthetic',participant:'sender@lid',sentAt}),now));
      const original=await add('ORIGINAL','text',null,'2026-12-01T12:00:00.000Z');
      for(let i=0;i<35;i++)await add('R'+i,'reaction','ORIGINAL','2026-12-03T12:00:00.000Z');
      const comment=await add('COMMENT','comment','MISSING-PUBLICATION','2026-12-02T12:00:00.000Z');
      const first=(await f.integrationStore.pageMessages(a.id,original.conversationId,1))[0];expect(first.id).toBe(comment.id);
      const second=await f.integrationStore.pageMessages(a.id,original.conversationId,1,[first.sentAt!,first.id]);expect(second.map(m=>m.id)).toEqual([original.id]);
      const internal=await add('INTERNAL','reaction',original.id,'2026-12-03T13:00:00.000Z');
      const chat=(await f.integrationStore.conversationById(a.id,original.conversationId))!;
      expect((await reactionSummaries(f.integrationStore,a.id,chat,[original])).get(original.id)?.[0].id).toBe(internal.id);
      expect((await f.integrationStore.pageMessages(a.id,original.conversationId,1))[0].id).toBe(comment.id);
      const orphan=await add('ORPHAN','reaction','LATER','2026-12-04T12:00:00.000Z');expect((await f.integrationStore.pageMessages(a.id,original.conversationId,1))[0].id).toBe(orphan.id);
      await add('LATER','text',null,'2026-12-01T13:00:00.000Z');expect((await f.integrationStore.pageMessages(a.id,original.conversationId,30)).some(m=>m.id===orphan.id)).toBe(false);
      expect(await f.connection.db.selectFrom('messages').select('id').execute()).toHaveLength(40);
    }finally{await f.close();}
  });
  it('returns reactions from outside the page through authenticated HTTP without leaking other conversations',async()=>{
    const f=await integrationFixture(),{app}=buildApp(f.config,f.connection,{clock:f.clock,logger:false,gateway:f.gateway,autoWorker:false});
    try{
      const a=await f.connected(),now=f.clock().toISOString();
      const original=await f.integrationStore.run(tx=>f.service.projection.apply(tx,a.id,remoteMessage({chatId:'one@g.us',externalId:'ORIGINAL',aliases:['ORIGINAL']}),now));
      for(const chatId of ['one@g.us','foreign@g.us'])await f.integrationStore.run(tx=>f.service.projection.apply(tx,a.id,remoteMessage({chatId,externalId:'R-'+chatId,aliases:['R-'+chatId],type:'reaction',participant:'sender@lid',participantName:'Synthetic name',replyTo:'ORIGINAL',body:chatId==='one@g.us'?'🙏':'💀',sentAt:now}),now));
      const secret=randomBytes(32).toString('base64url');await f.store.repositories.sessions.create({id:randomUUID(),userId:f.owner,tokenHash:tokenHash(secret),createdAt:now,expiresAt:new Date(f.clock().getTime()+86400000).toISOString()});
      const url=`/api/accounts/${a.id}/conversations/${original.conversationId}/messages?limit=1`;
      expect((await app.inject({url})).statusCode).toBe(401);
      const response=await app.inject({url,headers:{cookie:'myzap_dev_session='+secret}});expect(response.statusCode).toBe(200);
      expect(response.json().items).toHaveLength(1);expect(response.json().items[0]).toMatchObject({id:original.id,reactions:[{emoji:'🙏',name:'Synthetic name'}]});
      expect(JSON.stringify(response.json())).not.toContain('💀');
      expect(await f.connection.db.selectFrom('receipt_commands').selectAll().execute()).toEqual([]);
    }finally{await app.close();await f.close();}
  });
});
