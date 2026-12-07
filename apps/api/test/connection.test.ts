import { describe,it,expect } from 'vitest';
import { integrationFixture,remoteMessage } from './integration-fixture.js';
import { seedUser } from './fixture.js';
import { webhookKey } from '../src/integration/security.js';
import {newJob} from '../src/integration/store.js';
import {IntegrationError} from '../src/integration/model.js';
describe('exclusive sessions',()=>{
  it('reserves once concurrently and creates a fully configured stopped session before start',async()=>{
    const f=await integrationFixture();try{
      const results=await Promise.all([f.service.connect(f.owner),f.service.connect(f.owner)]);
      expect(results[0].account.id).toBe(results[1].account.id);expect(results.filter(r=>r.created)).toHaveLength(1);
      await f.service.tick();const a=(await f.integrationStore.account(results[0].account.id))!;
      expect(a.status).toBe('awaiting_link');expect(f.gateway.configurations).toHaveLength(1);
      const c=f.gateway.configurations[0];expect(c.start).toBe(false);expect(c.name).toMatch(/^myzap_/);
      expect(c.config.webhooks[0].url).toBe(`https://myzap.test/integrations/waha/test/${a.id}/events`);
      expect(c.config.webhooks[0].hmac.key).toBe(webhookKey(f.config.integration.masterKey,a));
      expect(c.config.metadata['myzap.creationOperationId']).toBe(a.creationOperationId);
      expect(f.gateway.calls.map(c=>c.action).filter(x=>['create','start'].includes(x))).toEqual(['create','start']);
      const other=await seedUser(f.store,'other@example.test');await expect(f.service.qr(other,a.id)).rejects.toThrow('RESOURCE_NOT_FOUND');
      expect((await f.service.qr(f.owner,a.id)).qr.mimeType).toBe('image/png');
      const response=await f.service.code(f.owner,a.id,'+12345678901');expect(response.code).toBe('TEST-CODE');
      expect(JSON.stringify(await f.connection.db.selectFrom('jobs').selectAll().execute())).not.toContain('12345678901');
    }finally{await f.close();}
  });
  it('reconciles timeout after successful creation without creating another name/session',async()=>{
    const f=await integrationFixture();try{
      const {account}=await f.service.connect(f.owner);f.gateway.timeoutAfterCreate=true;await f.service.tick();
      expect((await f.integrationStore.account(account.id))?.status).toBe('reconciliation_required');
      f.advance(1);await f.service.tick();expect(f.gateway.configurations).toHaveLength(1);
      expect((await f.integrationStore.account(account.id))?.status).toBe('awaiting_link');
    }finally{await f.close();}
  });
  it('rejects a collision, external records and disabled provisioning without remote changes',async()=>{
    const f=await integrationFixture();try{
      const {account}=await f.service.connect(f.owner);f.gateway.sessions.set(account.externalSessionId,{name:account.externalSessionId,status:'WORKING',metadata:{},pairingCode:false});await f.service.tick();
      expect((await f.integrationStore.account(account.id))?.lastError).toBe('SESSION_CONFLICT');expect(f.gateway.configurations).toHaveLength(0);
      await expect(f.service.resume(f.owner,account.id)).rejects.toThrow('SESSION_CONFLICT');
      const other=await seedUser(f.store,'legacy@example.test');await f.store.repositories.accounts.create({id:'legacy',ownerUserId:other,providerId:'test',externalSessionId:'not-owned',createdAt:f.clock().toISOString()});
      await expect(f.service.connect(other)).rejects.toThrow('UNMANAGED_ACCOUNT');
      f.config.integration.provisioning=false;await expect(f.service.connect(f.owner)).rejects.toThrow('PROVISIONING_DISABLED');
      expect(f.gateway.calls.every(c=>c.session!== 'not-owned')).toBe(true);
    }finally{await f.close();}
  });
  it('accepts early signed events and never regresses a connected state on late create response',async()=>{
    const f=await integrationFixture();try{
      f.gateway.onCreate=async(a)=>{
        const e=f.signed(a,'session.status',{status:'WORKING'},'early');await f.service.ingest('test',a.id,e.bytes,'sha512',e.signature);
        await f.service.store.run(tx=>f.service.observe(tx,a,'WORKING',f.clock().toISOString()));
      };
      const {account}=await f.service.connect(f.owner);await f.service.tick();
      expect((await f.integrationStore.account(account.id))?.status).toBe('connected');
      expect(await f.connection.db.selectFrom('incoming_events').selectAll().execute()).toHaveLength(1);
    }finally{await f.close();}
  });
  it('resumes FAILED only explicitly and permits repeated sync after releasing its slot',async()=>{
    const f=await integrationFixture();try{
      let a=await f.connect();f.gateway.sessions.get(a.externalSessionId)!.status='FAILED';await f.service.status(f.owner,a.id);
      expect(f.gateway.calls.filter(c=>c.action==='restart')).toHaveLength(0);
      await f.service.resume(f.owner,a.id);await f.service.tick();expect(f.gateway.calls.filter(c=>c.action==='restart')).toHaveLength(1);
      a=(await f.integrationStore.account(a.id))!;expect(a.creationOperationId).not.toBe(a.currentOperationId);
      f.gateway.sessions.get(a.externalSessionId)!.status='WORKING';f.advance(1);await f.service.status(f.owner,a.id);
      f.gateway.conversations=[{externalId:'test@lid',name:'fixture',kind:'direct',activityAt:f.clock().toISOString()}];f.gateway.messages.set('test@lid',[remoteMessage()]);
      await f.service.tick();const initial=await f.service.requestSync(f.owner,a.id);await f.service.tick();const again=await f.service.requestSync(f.owner,a.id);
      expect(again.id).not.toBe(initial.id);await f.service.tick();
      expect(await f.connection.db.selectFrom('messages').selectAll().execute()).toHaveLength(1);
      const count=f.gateway.calls.filter(c=>c.action==='restart').length;await f.service.resume(f.owner,a.id);expect(f.gateway.calls.filter(c=>c.action==='restart')).toHaveLength(count);
    }finally{await f.close();}
  });
  it('checkpoints more than five healthy sync slices without spending the retry budget',async()=>{
    const f=await integrationFixture();try{
      const a=await f.connected();f.gateway.conversations=Array.from({length:7},(_,i)=>({externalId:`chat-${i}@lid`,name:null,kind:'direct',activityAt:f.clock().toISOString()}));
      f.gateway.onListMessages=async()=>{
        const row=await f.connection.db.selectFrom('jobs').selectAll().where('status','=','running').where('type','=','sync').executeTakeFirstOrThrow();
        const lease={...newJob(a.id,'sync','synthetic',{},f.clock().toISOString()),id:row.id,leaseToken:row.lease_token};
        // Simulate six minutes of I/O with normal 20-second heartbeat renewals, no sleeps.
        for(let n=0;n<18;n++){f.advance(20/3600);expect(await f.integrationStore.renew(lease,f.clock().toISOString())).toBe(true);}
      };
      for(let n=0;n<7;n++)expect(await f.service.tick()).toBe(true);
      expect((await f.integrationStore.sync(a.id))?.status).toBe('done');
      const jobs=await f.connection.db.selectFrom('jobs').selectAll().where('type','=','sync').execute();expect(jobs).toHaveLength(1);expect(jobs[0].status).toBe('done');expect(jobs[0].active_slot).toBeNull();
    }finally{await f.close();}
  });
  it('limits transient failures and leaves queued control work untouched when provisioning is disabled',async()=>{
    const f=await integrationFixture();try{
      const {account}=await f.service.connect(f.owner);f.config.integration.provisioning=false;expect(await f.service.tick()).toBe(false);
      expect((await f.connection.db.selectFrom('jobs').select('attempts').executeTakeFirstOrThrow()).attempts).toBe(0);
      f.config.integration.provisioning=true;f.gateway.unavailable=true;
      for(let i=0;i<5;i++){await f.service.tick();f.advance(1);}
      expect((await f.connection.db.selectFrom('jobs').select('status').executeTakeFirstOrThrow()).status).toBe('failed');
      expect((await f.integrationStore.account(account.id))?.lastError).toBe('PROVIDER_UNAVAILABLE');
      f.gateway.unavailable=false;await f.service.resume(f.owner,account.id);await f.service.tick();expect(f.gateway.configurations).toHaveLength(1);
      expect(f.gateway.configurations[0].name).toBe(account.externalSessionId);
    }finally{await f.close();}
  });
  it('reconciles create conflict only when the immutable correlation belongs to this reservation',async()=>{
    const f=await integrationFixture();try{
      f.gateway.onCreate=async()=>{throw new IntegrationError('SESSION_CONFLICT');};
      const {account}=await f.service.connect(f.owner);await f.service.tick();
      expect((await f.integrationStore.account(account.id))?.status).toBe('awaiting_link');expect(f.gateway.configurations).toHaveLength(1);
    }finally{await f.close();}
  });
});
