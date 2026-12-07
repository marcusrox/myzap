import {describe,it,expect} from 'vitest';
import { randomUUID } from 'node:crypto';
import {integrationFixture,remoteMessage} from './integration-fixture.js';
import {newJob} from '../src/integration/store.js';
import {eventTime,normalizeMessage} from '../src/integration/normalize.js';

describe('signed inbox and projections',()=>{
  it('persists entry and task atomically, deduplicates concurrent deliveries and validates exact bytes',async()=>{
    const f=await integrationFixture();try{
      const a=await f.connect(),payload={id:'false_test@lid_M1',from:'test@lid',to:'own@c.us',fromMe:false,body:'synthetic',timestamp:f.clock().getTime()/1000};
      const e=f.signed(a,'message.any',payload,'same');await Promise.all([1,2,3].map(()=>f.service.ingest('test',a.id,e.bytes,'sha512',e.signature)));
      expect(await f.connection.db.selectFrom('incoming_events').selectAll().execute()).toHaveLength(1);
      expect(await f.connection.db.selectFrom('jobs').selectAll().where('type','=','event').execute()).toHaveLength(1);
      await expect(f.service.ingest('test',a.id,Buffer.concat([e.bytes,Buffer.from(' ')]),'sha512',e.signature)).rejects.toThrow('INVALID_SIGNATURE');
      const changed=f.signed(a,'message.any',{...payload,body:'different'},'same');await expect(f.service.ingest('test',a.id,changed.bytes,'sha512',changed.signature)).rejects.toThrow('EVENT_CONFLICT');
      await f.service.tick();expect(await f.connection.db.selectFrom('messages').selectAll().execute()).toHaveLength(1);
      const unknown=f.signed(a,'unhandled.event',{challenge:{data:'challenge-secret'},code:'pairing-secret',phoneNumber:'private-value'},'unknown');await f.service.ingest('test',a.id,unknown.bytes,'sha512',unknown.signature);
      const row=await f.connection.db.selectFrom('incoming_events').selectAll().where('event_key','=','id:unknown').executeTakeFirstOrThrow();
      expect(row.status).toBe('ignored');for(const v of ['challenge-secret','pairing-secret','private-value'])expect(row.payload).not.toContain(v);
      // Failure after event insert must roll back the whole ingress transaction.
      f.connection.native.exec("CREATE TRIGGER fail_event_job BEFORE INSERT ON jobs WHEN NEW.type='event' BEGIN SELECT RAISE(ABORT, 'test failure'); END");
      const bad=f.signed(a,'message.any',payload,'rollback');await expect(f.service.ingest('test',a.id,bad.bytes,'sha512',bad.signature)).rejects.toThrow();
      expect(await f.connection.db.selectFrom('incoming_events').select('id').where('event_key','=','id:rollback').executeTakeFirst()).toBeUndefined();
    }finally{await f.close();}
  });
  it('handles edit/revoke before history, aliases, stale receipts and sanitizes revoked content',async()=>{
    const f=await integrationFixture();try{
      const a=await f.connect();
      const edited=f.signed(a,'message.edited',{id:'false_test@lid_EDIT',editedMessageId:'M1',from:'test@lid',body:'new body',fromMe:false},'edit');
      await f.service.ingest('test',a.id,edited.bytes,'sha512',edited.signature);await f.service.tick();
      await f.integrationStore.run(tx=>f.service.projection.apply(tx,a.id,remoteMessage({externalId:'M1',aliases:['false_test@lid_M1','M1'],body:'old body'}),f.clock().toISOString()));
      let m=(await f.connection.db.selectFrom('messages').selectAll().execute())[0];expect(m.body).toBe('new body');expect(m.external_id).toBe('M1');
      const revoked=f.signed(a,'message.revoked',{id:'false_test@lid_REVOKE',revokedMessageId:'false_test@lid_M1',from:'test@lid',fromMe:false},'revoke');
      await f.service.ingest('test',a.id,revoked.bytes,'sha512',revoked.signature);await f.service.tick();
      const old=f.signed(a,'message.any',{id:'false_test@lid_M1',from:'test@lid',fromMe:false,timestamp:f.clock().getTime()/1000,body:'must not reappear'},'late');
      await f.service.ingest('test',a.id,old.bytes,'sha512',old.signature);await f.service.tick();
      m=(await f.connection.db.selectFrom('messages').selectAll().execute())[0];expect(m.body).toBeNull();expect(m.content_state).toBe('revoked');
      const rows=await f.connection.db.selectFrom('incoming_events').select('payload').execute();expect(rows.every(r=>r.payload===null)).toBe(true);
      const c=await f.integrationStore.conversation(a.id,'test@lid');expect(c).toBeDefined();
      expect((await f.integrationStore.message(a.id,c!.id,'false_test@lid_M1'))?.id).toBe(m.id);
      const direct=remoteMessage({externalId:'ACK',aliases:['ACK'],ack:3});await f.integrationStore.run(tx=>f.service.projection.apply(tx,a.id,direct,f.clock().toISOString()));
      await f.integrationStore.run(tx=>f.service.projection.apply(tx,a.id,{...direct,ack:1},f.clock().toISOString(),'message.ack'));
      expect((await f.integrationStore.message(a.id,c!.id,'ACK'))?.ack).toBe(3);
    }finally{await f.close();}
  });
  it('fences expired leases and checkpoints healthy tasks without exhausting the failure budget',async()=>{
    const f=await integrationFixture();try{
      const a=await f.connected();await f.service.tick();
      const j=await f.integrationStore.enqueue(newJob(a.id,'event',randomUUID(),{eventId:'missing'},f.clock().toISOString()));
      const first=await f.integrationStore.claim(f.clock().toISOString(),true);expect(first?.id).toBe(j.id);f.advance(1);
      expect(await f.integrationStore.owns(first!,f.clock().toISOString())).toBe(false);
      const second=await f.integrationStore.claim(f.clock().toISOString(),true);expect(second?.leaseToken).not.toBe(first?.leaseToken);
      expect(await f.integrationStore.renew(first!,f.clock().toISOString())).toBe(false);
      expect(await f.integrationStore.owns(second!,f.clock().toISOString())).toBe(true);
      // Checkpoint writes must preserve a heartbeat-renewed expiry.
      f.advance(0.005);await f.integrationStore.renew(second!,f.clock().toISOString());
      const expiry=(await f.connection.db.selectFrom('jobs').select('lease_expires_at').where('id','=',j.id).executeTakeFirstOrThrow()).lease_expires_at;
      await f.integrationStore.saveJob({...second!,payload:'{"checkpoint":1}'});
      expect((await f.connection.db.selectFrom('jobs').select('lease_expires_at').where('id','=',j.id).executeTakeFirstOrThrow()).lease_expires_at).toBe(expiry);
    }finally{await f.close();}
  });
  it('normalizes timestamp units, groups, unknown media and view-once without leaking raw engine data',()=>{
    const m=normalizeMessage({id:'false_group@g.us_ABC_participant',from:'group@g.us',participant:'member@lid',fromMe:false,timestamp:1700000000,_data:{Info:{ID:'ABC'},Message:{audioMessage:{mimetype:'audio/ogg'}}}});
    expect(m.externalId).toBe('ABC');expect(m.chatId).toBe('group@g.us');expect(m.participant).toBe('member@lid');expect(m.type).toBe('audio');expect(m.sentAt).toBe('2023-11-14T22:13:20.000Z');
    expect(eventTime(1700000000000)).toBe(m.sentAt);
    expect(normalizeMessage({id:'X',from:'a@lid',_data:{IsViewOnce:true,Message:{imageMessage:{mimetype:'image/jpeg'}}}}).unsupported).toBe(true);
    expect(normalizeMessage({id:'Y',from:'a@lid',_data:{Message:{unknownFeature:{}}}}).type).toBe('unsupported');
  });
  it('rolls back projection when its lease expires before final commit and safely reprocesses',async()=>{
    const f=await integrationFixture();try{
      const a=await f.connect(),event=f.signed(a,'message.any',{id:'M1',from:'test@lid',fromMe:false,body:'synthetic',timestamp:f.clock().getTime()/1000},'fenced');
      await f.service.ingest('test',a.id,event.bytes,'sha512',event.signature);
      const original=f.service.projection.event.bind(f.service.projection);
      f.service.projection.event=async(...args)=>{const result=await original(...args);f.advance(1);return result;};
      await f.service.tick();expect(await f.connection.db.selectFrom('messages').selectAll().execute()).toHaveLength(0);
      expect((await f.connection.db.selectFrom('incoming_events').select('status').executeTakeFirstOrThrow()).status).toBe('pending');
      f.service.projection.event=original;await f.service.tick();expect(await f.connection.db.selectFrom('messages').selectAll().execute()).toHaveLength(1);
    }finally{await f.close();}
  });
});
