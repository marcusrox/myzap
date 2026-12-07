import {describe,it,expect} from 'vitest';
import {integrationFixture,remoteMessage} from './integration-fixture.js';

describe('visible conversations and message activity',()=>{
  it('hides status-only placeholders, retains events and reuses the message when content arrives',async()=>{
    const f=await integrationFixture();try{
      const a=await f.connected(),now=f.clock().toISOString();
      const ack=f.signed(a,'message.ack',{id:'true_provisional@lid_ACK1',from:'provisional@lid',fromMe:true,ack:2},'status-only');
      await f.service.ingest('test',a.id,ack.bytes,'sha512',ack.signature);
      for(let i=0;i<5;i++)if(!await f.service.tick())break;
      const c=(await f.integrationStore.conversation(a.id,'provisional@lid'))!;
      const placeholder=(await f.integrationStore.message(a.id,c.id,'ACK1'))!;
      expect(placeholder.contentState).toBe('pending');expect(placeholder.ack).toBe(2);
      expect(await f.integrationStore.pageConversations(a.id,10)).toEqual([]);
      const eventBefore=await f.connection.db.selectFrom('incoming_events').selectAll().where('account_id','=',a.id).execute();
      const message=await f.integrationStore.run(tx=>f.service.projection.apply(tx,a.id,remoteMessage({externalId:'ACK1',aliases:['ACK1'],chatId:'provisional@lid',direction:'outgoing',sentAt:now}),now));
      expect(message.id).toBe(placeholder.id);expect(message.ack).toBe(2);
      expect((await f.integrationStore.pageConversations(a.id,10)).map(c=>c.id)).toEqual([c.id]);
      expect(await f.connection.db.selectFrom('incoming_events').selectAll().where('account_id','=',a.id).execute()).toEqual(eventBefore);
    }finally{await f.close();}
  });
  it('orders by actual messages across aliases, with stable cursors despite status and metadata updates',async()=>{
    const f=await integrationFixture();try{
      const a=await f.connected(),now=f.clock().toISOString();
      const add=(chatId:string,id:string,sentAt:string)=>f.integrationStore.run(tx=>f.service.projection.apply(tx,a.id,remoteMessage({chatId,externalId:id,aliases:[id],sentAt}),now));
      const old=await add('old@c.us','OLD','2026-12-01T12:00:00.000Z');
      await add('new@c.us','NEW','2026-12-02T12:00:00.000Z');
      await add('tie@c.us','TIE','2026-12-02T12:00:00.000Z');
      const before=await f.integrationStore.pageConversations(a.id,10);
      await f.integrationStore.run(tx=>f.service.projection.apply(tx,a.id,remoteMessage({chatId:'old@c.us',externalId:'OLD',aliases:['OLD'],sentAt:null,ack:3}),now,'message.ack'));
      expect((await f.integrationStore.conversation(a.id,'old@c.us'))?.activityAt).toBe('2026-12-01T12:00:00.000Z');
      const c=(await f.integrationStore.conversation(a.id,'old@c.us'))!;await f.integrationStore.putConversation({...c,activityAt:'2099-01-01T00:00:00.000Z'});
      const after=await f.integrationStore.pageConversations(a.id,10);expect(after.map(c=>[c.id,c.activityAt])).toEqual(before.map(c=>[c.id,c.activityAt]));
      const first=(await f.integrationStore.pageConversations(a.id,1))[0];
      const rest=await f.integrationStore.pageConversations(a.id,10,[first.activityAt,first.id]);expect([first.id,...rest.map(c=>c.id)]).toEqual(before.map(c=>c.id));
      await add('alias@lid','ALIAS','2026-12-03T12:00:00.000Z');
      await f.integrationStore.run(tx=>tx.bindConversationAliases(a.id,old.conversationId,['alias@lid']));
      const merged=await f.integrationStore.pageConversations(a.id,10);expect(merged[0].id).toBe(old.conversationId);expect(merged[0].activityAt).toBe('2026-12-03T12:00:00.000Z');expect(merged).toHaveLength(3);
      await f.integrationStore.run(tx=>f.service.projection.apply(tx,a.id,remoteMessage({chatId:'old@c.us',externalId:'ALIAS',aliases:['ALIAS']}),now,'message.revoked'));
      expect((await f.integrationStore.pageConversations(a.id,10))[0].id).toBe(old.conversationId);
    }finally{await f.close();}
  });
});
