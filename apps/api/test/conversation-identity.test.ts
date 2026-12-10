import {describe,it,expect} from 'vitest';
import {randomUUID} from 'node:crypto';
import {integrationFixture,remoteMessage} from './integration-fixture.js';
import {normalizeMessage} from '../src/integration/normalize.js';
import {pwaStore} from '../src/pwa/store.js';
import {MediaService} from '../src/integration/media.js';
import {seedUser} from './fixture.js';

describe('conversation identities and names',()=>{
  it('uses business names from incoming GOWS metadata, never from outgoing messages or group participants',()=>{
    const raw={id:'false_peer@c.us_BUSINESS',fromMe:false,body:'synthetic',_data:{Info:{Chat:'peer@c.us',PushName:'',VerifiedName:{Details:{verifiedName:' Synthetic business '},VerifiedLevel:'low'}}}};
    expect(normalizeMessage(raw)).toMatchObject({chatName:'Synthetic business',chatNameRank:80});
    expect(normalizeMessage({...raw,fromMe:true})).toMatchObject({chatName:null,chatNameRank:0});
    expect(normalizeMessage({...raw,chatId:'group@g.us'})).toMatchObject({chatName:null,chatNameRank:0});
    expect(normalizeMessage({...raw,_data:{Info:{Chat:'peer@c.us',PushName:'Profile name',VerifiedName:{Details:{verifiedName:' '}}}}})).toMatchObject({chatName:'Profile name',chatNameRank:10});
    expect(normalizeMessage({...raw,_data:{Info:{Chat:'peer@c.us',VerifiedName:{Details:{verifiedName:123}}}}})).toMatchObject({chatName:null,chatNameRank:0});
  });
  it('persists business names, preserves them over push names, and gives saved contacts precedence',async()=>{
    const f=await integrationFixture();try{
      const a=await f.connected(),now=f.clock().toISOString();
      const business=normalizeMessage({id:'false_peer@c.us_BUSINESS',fromMe:false,body:'synthetic',timestamp:f.clock().getTime()/1000,_data:{Info:{Chat:'peer@c.us',PushName:'Old profile',VerifiedName:{Details:{verifiedName:'Business name'}}}}});
      await f.integrationStore.run(tx=>f.service.projection.apply(tx,a.id,business,now));
      expect(await f.integrationStore.conversation(a.id,'peer@c.us')).toMatchObject({name:'Business name',nameRank:80});
      await f.integrationStore.run(tx=>f.service.projection.apply(tx,a.id,remoteMessage({externalId:'PUSH',aliases:['PUSH'],chatId:'peer@c.us',chatName:'Profile name',chatNameRank:10}),now));
      expect(await f.integrationStore.conversation(a.id,'peer@c.us')).toMatchObject({name:'Business name',nameRank:80});
      const c=(await f.integrationStore.conversation(a.id,'peer@c.us'))!;
      await f.integrationStore.putConversation({...c,name:'Saved name',nameRank:90});
      await f.integrationStore.run(tx=>f.service.projection.apply(tx,a.id,business,now));
      expect(await f.integrationStore.conversation(a.id,'peer@c.us')).toMatchObject({name:'Saved name',nameRank:90});
    }finally{await f.close();}
  });
  it('uses explicit GOWS alternate identities without treating group senders or own identity as chat aliases',()=>{
    const incoming=normalizeMessage({id:'false_opaque@lid_M2',fromMe:false,body:'synthetic',_data:{Info:{Chat:'opaque@lid',SenderAlt:'peer@s.whatsapp.net',PushName:'Profile',IsGroup:false}}});
    expect(incoming.chatId).toBe('peer@c.us');expect(incoming.chatAliases).toContain('opaque@lid');expect(incoming.chatName).toBe('Profile');
    const group=normalizeMessage({id:'false_group@g.us_M2',fromMe:false,body:'synthetic',_data:{Info:{Chat:'group@g.us',SenderAlt:'peer@s.whatsapp.net',PushName:'Participant',IsGroup:true}}});
    expect(group.chatId).toBe('group@g.us');expect(group.chatAliases).not.toContain('peer@c.us');expect(group.chatName).toBeNull();
    const outgoing=normalizeMessage({id:'true_opaque@lid_M2',fromMe:true,body:'synthetic',_data:{Info:{Chat:'opaque@lid',SenderAlt:'own@s.whatsapp.net',PushName:'Own name'}}});
    expect(outgoing.chatId).toBe('opaque@lid');expect(outgoing.chatAliases).not.toContain('own@c.us');expect(outgoing.chatName).toBeNull();
  });
  it('unifies proven PN/LID chats while preserving old identifiers, messages and a saved name',async()=>{
    const f=await integrationFixture();try{
      const a=await f.connected(),now=f.clock().toISOString();
      const first=await f.integrationStore.run(tx=>f.service.projection.apply(tx,a.id,remoteMessage({externalId:'M1',aliases:['M1'],chatId:'peer@c.us'}),now));
      const pn=(await f.integrationStore.conversation(a.id,'peer@c.us'))!;await f.integrationStore.putConversation({...pn,name:'Saved name',nameRank:100});
      const second=await f.integrationStore.run(tx=>f.service.projection.apply(tx,a.id,remoteMessage({externalId:'M2',aliases:['M2'],chatId:'opaque@lid',type:'audio',mimeType:'audio/ogg'}),now));
      const lid=(await f.integrationStore.conversation(a.id,'opaque@lid'))!,asset=(await f.integrationStore.messageMedia(a.id,second.id))!;
      const raw=normalizeMessage({id:'false_opaque@lid_M2',fromMe:false,body:'synthetic',timestamp:f.clock().getTime()/1000,_data:{Info:{Chat:'opaque@lid',SenderAlt:'peer@s.whatsapp.net',PushName:'Profile'}}});
      await f.integrationStore.run(tx=>f.service.projection.apply(tx,a.id,raw,now));
      const page=await f.integrationStore.pageConversations(a.id,30);expect(page).toHaveLength(1);expect(page[0].name).toBe('Saved name');
      expect((await f.integrationStore.conversationById(a.id,lid.id))?.id).toBe(pn.id);
      expect(new Set((await f.integrationStore.pageMessages(a.id,pn.id,30)).map(m=>m.id))).toEqual(new Set([first.id,second.id]));
      expect((await f.integrationStore.messageMedia(a.id,second.id))?.id).toBe(asset.id);
      const state=pwaStore(f.connection.db);expect((await state.summary(a.id,pn.id)).unreadCount).toBe(2);await state.markSeen(a.id,[second.id],now);expect((await state.summary(a.id,pn.id)).unreadCount).toBe(1);
      const other=await seedUser(f.store,'other-identity@example.test'),otherAccount=randomUUID();
      await f.store.repositories.accounts.create({id:otherAccount,ownerUserId:other,providerId:'test',externalSessionId:'other',createdAt:now});
      await f.integrationStore.putConversation({id:randomUUID(),accountId:otherAccount,externalId:'peer@c.us',name:'Foreign name',kind:'direct',activityAt:now,createdAt:now});
      await f.integrationStore.run(tx=>tx.bindConversationAliases(a.id,pn.id,['opaque@lid']));
      expect((await f.integrationStore.conversation(otherAccount,'peer@c.us'))?.name).toBe('Foreign name');
    }finally{await f.close();}
  });
  it('keeps a revocation authoritative when legacy aliases contain the same message twice',async()=>{
    const f=await integrationFixture();const media=new MediaService(f.integrationStore,f.gateway,f.config.integration,f.clock);
    try{
      const a=await f.connected(),now=f.clock().toISOString();
      const available=await f.integrationStore.run(tx=>f.service.projection.apply(tx,a.id,remoteMessage({chatId:'peer@c.us',mimeType:'audio/ogg',type:'audio'}),now));
      const revoked=await f.integrationStore.run(tx=>f.service.projection.apply(tx,a.id,remoteMessage({chatId:'opaque@lid'}),now,'message.revoked'));
      const pn=(await f.integrationStore.conversation(a.id,'peer@c.us'))!,asset=(await f.integrationStore.messageMedia(a.id,available.id))!;
      await f.integrationStore.run(tx=>tx.bindConversationAliases(a.id,pn.id,['opaque@lid']));
      const page=await f.integrationStore.pageMessages(a.id,pn.id,30);expect(page).toHaveLength(1);expect([revoked.id,available.id]).toContain(page[0].id);expect(page[0].revokedAt).not.toBeNull();expect(page[0].body).toBeNull();
      expect((await pwaStore(f.connection.db).summary(a.id,pn.id)).unreadCount).toBe(0);
      await expect(media.get(f.owner,a.id,asset.id)).rejects.toMatchObject({code:'MEDIA_REVOKED'});
    }finally{media.stop();await f.close();}
  });
  it('enriches names by GET metadata and does not merge unrelated contacts with identical display names',async()=>{
    const f=await integrationFixture();try{
      const a=await f.connected();f.gateway.conversations=[{externalId:'one@lid',name:null,kind:'direct',activityAt:f.clock().toISOString()},{externalId:'two@lid',name:null,kind:'direct',activityAt:f.clock().toISOString()},{externalId:'group@g.us',name:null,kind:'group',activityAt:f.clock().toISOString()}];
      Object.assign(f.gateway,{async getConversationInfo(_a:unknown,c:{kind:string}){return {name:c.kind==='group'?'Group title':'Same display name',aliases:[],nameRank:100};}});
      await f.service.tick();const rows=await Promise.all(f.gateway.conversations.map(c=>f.integrationStore.conversation(a.id,c.externalId)));expect(rows).toHaveLength(3);expect(rows.filter(c=>c?.name==='Same display name')).toHaveLength(2);expect(rows.find(c=>c?.kind==='group')?.name).toBe('Group title');
      expect((await f.integrationStore.sync(a.id))?.status).toBe('done');
    }finally{await f.close();}
  });
});
