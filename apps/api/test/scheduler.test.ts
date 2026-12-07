import {afterEach,describe,it,expect,vi} from 'vitest';
import {randomUUID} from 'node:crypto';
import {integrationFixture,remoteMessage} from './integration-fixture.js';
import {seedUser} from './fixture.js';
import {loadConfig} from '../src/config.js';
import {SyncScheduler,type SchedulerSummary} from '../src/integration/scheduler.js';
import {type ManagedAccount} from '../src/integration/model.js';
import {buildApp} from '../src/app.js';
import {openDatabase,type Connection} from '../src/persistence/database.js';
import {FakeGateway} from './fake-gateway.js';

afterEach(()=>{vi.useRealTimers();});

function schedulerFor(f:Awaited<ReturnType<typeof integrationFixture>>){
  const logs:SchedulerSummary[]=[];
  const scheduler=new SyncScheduler(f.service,{enabled:true,intervalSeconds:300},summary=>logs.push(summary));
  scheduler.start();return {scheduler,logs};
}

describe('local sync scheduler',()=>{
  it('validates strict flags, interval boundaries and disabled defaults without reading an env file',()=>{
    const config=(overrides:Record<string,string>={})=>loadConfig({NODE_ENV:'test',WAHA_ENABLED:'false',WAHA_PROVISIONING_ENABLED:'false',SYNC_SCHEDULER_ENABLED:undefined,SYNC_SCHEDULER_INTERVAL_SECONDS:undefined,...overrides},false);
    expect(config().scheduler).toEqual({enabled:false,intervalSeconds:300});
    expect(config({SYNC_SCHEDULER_ENABLED:'false'}).scheduler.enabled).toBe(false);
    expect(config({SYNC_SCHEDULER_ENABLED:'true',SYNC_SCHEDULER_INTERVAL_SECONDS:'60'}).scheduler).toEqual({enabled:true,intervalSeconds:60});
    expect(config({SYNC_SCHEDULER_INTERVAL_SECONDS:'3600'}).scheduler.intervalSeconds).toBe(3600);
    for(const value of ['59','3601','1.5','secret-invalid'])expect(()=>config({SYNC_SCHEDULER_INTERVAL_SECONDS:value})).toThrow('SYNC_SCHEDULER_INTERVAL_SECONDS');
    expect(()=>config({SYNC_SCHEDULER_ENABLED:'yes'})).toThrow('SYNC_SCHEDULER_ENABLED');
  });

  it('waits a full interval before the first round and deduplicates scheduled/manual work',async()=>{
    const f=await integrationFixture();vi.useFakeTimers();let scheduler:SyncScheduler|undefined;
    try{
      const a=await f.connected();await f.service.tick();const before=f.gateway.calls.length;
      const setup=schedulerFor(f);scheduler=setup.scheduler;scheduler.start();
      await vi.advanceTimersByTimeAsync(299999);expect(f.gateway.calls).toHaveLength(before);
      await vi.advanceTimersByTimeAsync(1);expect(f.gateway.calls.slice(before).map(c=>c.action)).toEqual(['get']);
      const manual=await f.service.requestSync(f.owner,a.id);
      await vi.advanceTimersByTimeAsync(300000);
      const active=await f.connection.db.selectFrom('jobs').selectAll().where('type','=','sync').where('active_slot','=','sync').execute();
      expect(active).toHaveLength(1);expect(active[0].id).toBe(manual.id);expect(setup.logs).toHaveLength(2);
      expect(setup.logs[0]).toMatchObject({checked:1,queued:1,errors:[]});
    }finally{await scheduler?.stop();await f.close();}
  });

  it('never contacts the provider when disabled and permits reads with provisioning disabled',async()=>{
    const f=await integrationFixture();vi.useFakeTimers();const disabled=new SyncScheduler(f.service,{enabled:false,intervalSeconds:60});
    let enabled:SyncScheduler|undefined;
    try{
      const a=await f.connected();await f.service.tick();const before=f.gateway.calls.length;
      disabled.start();await vi.advanceTimersByTimeAsync(120000);expect(await disabled.runOnce()).toBe(false);expect(f.gateway.calls).toHaveLength(before);
      f.config.integration.enabled=false;enabled=schedulerFor(f).scheduler;await vi.advanceTimersByTimeAsync(300000);expect(f.gateway.calls).toHaveLength(before);
      f.config.integration.enabled=true;f.config.integration.provisioning=false;enabled.start();await vi.advanceTimersByTimeAsync(300000);
      expect(f.gateway.calls.slice(before).map(c=>c.action)).toEqual(['get']);
      expect((await f.service.requestSync(f.owner,a.id)).status).toBe('pending');
      f.config.integration.enabled=false;await vi.advanceTimersByTimeAsync(300000);expect(f.gateway.calls).toHaveLength(before+1);
    }finally{await disabled.stop();await enabled?.stop();await f.close();}
  });

  it('selects only eligible accounts and rechecks eligibility before any provider call',async()=>{
    const f=await integrationFixture();const setup=schedulerFor(f);
    try{
      const a=await f.connected();await f.service.tick();
      async function reserve(patch:Partial<ManagedAccount>){
        const owner=await seedUser(f.store,randomUUID()+'@example.test');
        const copy:ManagedAccount={...a,id:randomUUID(),ownerUserId:owner,externalSessionId:'myzap_'+randomUUID(),currentOperationId:null,creationOperationId:randomUUID(),...patch};
        await f.integrationStore.reserve(copy);return copy;
      }
      for(const patch of [{managementMode:'external' as const},{providerId:'other-provider'},{status:'reserved' as const},{status:'provisioning' as const},{status:'reconciliation_required' as const},{status:'error' as const},{lastError:'SESSION_CONFLICT'}])await reserve(patch);
      const busy=await reserve({status:'provisioning',remoteStatus:'STARTING'});await f.integrationStore.createOperation({id:randomUUID(),accountId:busy.id,kind:'resume',status:'pending',activeSlot:'connection',lastError:null,createdAt:f.clock().toISOString(),updatedAt:f.clock().toISOString()});
      expect((await f.integrationStore.schedulerAccounts('test')).map(item=>item.id)).toEqual([a.id]);
      const before=f.gateway.calls.length;await setup.scheduler.runOnce();expect(f.gateway.calls.slice(before).map(c=>c.session)).toEqual([a.externalSessionId]);
      // An account selected earlier may become ineligible before its turn.
      await f.integrationStore.patchAccount(a.id,{status:'error'});
      expect(await f.service.reconcileForSync(a.id,()=>true)).toBe(false);expect(f.gateway.calls).toHaveLength(before+1);
    }finally{await setup.scheduler.stop();await f.close();}
  });

  it('does not enqueue sync from stale cached status, a missing session or failed correlation',async()=>{
    const f=await integrationFixture();const setup=schedulerFor(f);
    try{
      const a=await f.connected();await f.service.tick();const count=await f.connection.db.selectFrom('jobs').selectAll().where('type','=','sync').execute();
      f.gateway.unavailable=true;await setup.scheduler.runOnce();
      expect((await f.integrationStore.account(a.id))?.status).toBe('connected');expect(setup.logs[0].queued).toBe(0);
      expect(setup.logs[0].errors).toEqual([{accountId:a.id,code:'PROVIDER_UNAVAILABLE'}]);
      f.gateway.unavailable=false;const remote=f.gateway.sessions.get(a.externalSessionId)!;f.gateway.sessions.delete(a.externalSessionId);await setup.scheduler.runOnce();
      expect(setup.logs[1].queued).toBe(0);f.gateway.sessions.set(a.externalSessionId,{...remote,metadata:{}});await setup.scheduler.runOnce();
      expect((await f.integrationStore.account(a.id))?.lastError).toBe('SESSION_CONFLICT');
      const before=f.gateway.calls.length;await setup.scheduler.runOnce();expect(f.gateway.calls).toHaveLength(before);
      expect(await f.connection.db.selectFrom('jobs').selectAll().where('type','=','sync').execute()).toHaveLength(count.length);
    }finally{await setup.scheduler.stop();await f.close();}
  });

  it('isolates a failed account and observes the next one before queueing its own sync',async()=>{
    const f=await integrationFixture();const setup=schedulerFor(f);
    try{
      const a=await f.connected();await f.service.tick();
      const owner=await seedUser(f.store,'second@example.test'),second=await f.service.connect(owner);await f.service.tick();
      const b=(await f.integrationStore.account(second.account.id))!;
      f.gateway.sessions.get(b.externalSessionId)!.status='WORKING';
      const accounts=await f.integrationStore.schedulerAccounts('test');const failing=accounts[0],successful=accounts[1];
      const get=f.gateway.getSession.bind(f.gateway);f.gateway.getSession=async ref=>{
        if(ref.id===failing.id)throw new Error('sensitive provider body must never be logged');return get(ref);
      };
      const before=f.gateway.calls.length;await setup.scheduler.runOnce();
      expect(setup.logs[0]).toMatchObject({checked:2,queued:1});
      expect(JSON.stringify(setup.logs)).not.toContain('sensitive');
      expect((await f.integrationStore.account(successful.id))?.status).toBe('connected');
      const jobs=await f.connection.db.selectFrom('jobs').selectAll().where('type','=','sync').where('active_slot','=','sync').execute();
      expect(jobs.every(job=>job.account_id===successful.id)).toBe(true);expect(jobs).toHaveLength(1);
      expect(f.gateway.calls.slice(before).map(c=>c.action)).toEqual(['get']);expect(a.ownerUserId).not.toBe(b.ownerUserId);
    }finally{await setup.scheduler.stop();await f.close();}
  });

  it('never restarts relink sessions and only syncs after a fresh WORKING observation',async()=>{
    const f=await integrationFixture();const setup=schedulerFor(f);
    try{
      const a=await f.connected();await f.service.tick();const before=f.gateway.calls.length;
      f.gateway.sessions.get(a.externalSessionId)!.status='FAILED';await setup.scheduler.runOnce();
      expect((await f.integrationStore.account(a.id))?.status).toBe('relink_required');expect(setup.logs[0].queued).toBe(0);
      f.gateway.sessions.get(a.externalSessionId)!.status='SCAN_QR_CODE';await setup.scheduler.runOnce();expect(setup.logs[1].queued).toBe(0);
      f.gateway.sessions.get(a.externalSessionId)!.status='WORKING';await setup.scheduler.runOnce();expect(setup.logs[2].queued).toBe(1);
      expect(f.gateway.calls.slice(before).map(c=>c.action)).toEqual(['get','get','get']);
    }finally{await setup.scheduler.stop();await f.close();}
  });

  it('continues observing STARTING after an established session temporarily restarts',async()=>{
    const f=await integrationFixture();const setup=schedulerFor(f);
    try{
      const a=await f.connected();await f.service.tick();const before=f.gateway.calls.length;
      f.gateway.sessions.get(a.externalSessionId)!.status='STARTING';await setup.scheduler.runOnce();
      expect((await f.integrationStore.account(a.id))?.status).toBe('provisioning');
      expect(setup.logs[0].queued).toBe(0);expect((await f.integrationStore.schedulerAccounts('test')).map(item=>item.id)).toEqual([a.id]);
      await setup.scheduler.runOnce();expect(setup.logs[1].queued).toBe(0);
      f.gateway.sessions.get(a.externalSessionId)!.status='WORKING';await setup.scheduler.runOnce();
      expect((await f.integrationStore.account(a.id))?.status).toBe('connected');expect(setup.logs[2].queued).toBe(1);
      expect(f.gateway.calls.slice(before).map(call=>call.action)).toEqual(['get','get','get']);
      expect(await f.connection.db.selectFrom('jobs').selectAll().where('active_slot','=','sync').execute()).toHaveLength(1);
    }finally{await setup.scheduler.stop();await f.close();}
  });

  it('observes a newly created session that is still STARTING after its control job finishes',async()=>{
    const f=await integrationFixture();const setup=schedulerFor(f);
    try{
      const start=f.gateway.startManagedSession.bind(f.gateway);
      f.gateway.startManagedSession=async a=>{await start(a);f.gateway.sessions.get(a.externalSessionId)!.status='STARTING';};
      const a=await f.connect();expect(a.status).toBe('provisioning');expect(await f.integrationStore.activeOperation(a.id)).toBeUndefined();
      const before=f.gateway.calls.length;f.gateway.sessions.get(a.externalSessionId)!.status='WORKING';await setup.scheduler.runOnce();
      expect((await f.integrationStore.account(a.id))?.status).toBe('connected');
      expect(f.gateway.calls.slice(before).map(call=>call.action)).toEqual(['get']);
      expect(await f.connection.db.selectFrom('jobs').selectAll().where('active_slot','=','sync').execute()).toHaveLength(1);
    }finally{await setup.scheduler.stop();await f.close();}
  });

  it.each(['pending','running'])('preserves checkpoint and diagnostics when reusing a %s sync',async status=>{
    const f=await integrationFixture();const setup=schedulerFor(f);
    try{
      const a=await f.connected();await f.service.tick();const job=await f.service.requestSync(f.owner,a.id);
      if(status==='running')expect((await f.integrationStore.claim(f.clock().toISOString(),true))?.id).toBe(job.id);
      const progress=JSON.stringify({conversations:7});
      await f.connection.db.updateTable('jobs').set({payload:JSON.stringify({chatOffset:0,messageOffset:0,chatIndex:7,chats:[],partial:true}),attempts:2,last_error:'PROVIDER_TIMEOUT',available_at:new Date(f.clock().getTime()+3600000).toISOString()}).where('id','=',job.id).execute();
      await f.integrationStore.putSync({accountId:a.id,status,coverage:'partial',progress,lastSuccessAt:f.clock().toISOString(),lastError:'PROVIDER_TIMEOUT'});
      const prior=await f.integrationStore.sync(a.id),priorJob=await f.connection.db.selectFrom('jobs').selectAll().where('id','=',job.id).executeTakeFirstOrThrow();
      await setup.scheduler.runOnce();expect((await f.service.requestSync(f.owner,a.id)).id).toBe(job.id);
      expect(await f.integrationStore.sync(a.id)).toEqual(prior);
      expect(await f.connection.db.selectFrom('jobs').selectAll().where('id','=',job.id).executeTakeFirstOrThrow()).toEqual(priorJob);
      expect(await f.connection.db.selectFrom('jobs').selectAll().where('active_slot','=','sync').execute()).toHaveLength(1);
      // A genuinely new job still initializes its own progress and clears prior errors.
      await f.integrationStore.saveJob({...job,status:'done',activeSlot:null,leaseToken:null,leaseExpiresAt:null});
      const next=await f.service.requestSync(f.owner,a.id);expect(next.id).not.toBe(job.id);
      expect(await f.integrationStore.sync(a.id)).toMatchObject({status:'pending',progress:JSON.stringify({conversations:0}),lastError:null,lastSuccessAt:prior?.lastSuccessAt});
    }finally{await setup.scheduler.stop();await f.close();}
  });

  it('skips overlapping rounds and stops acquisition and queueing after shutdown',async()=>{
    const f=await integrationFixture();vi.useFakeTimers();const setup=schedulerFor(f);
    let release!:()=>void;
    try{
      const a=await f.connected();await f.service.tick();const get=f.gateway.getSession.bind(f.gateway);
      const gate=new Promise<void>(resolve=>{release=resolve;});let entered!:()=>void;const enteredGate=new Promise<void>(resolve=>{entered=resolve;});
      f.gateway.getSession=async ref=>{entered();await gate;return get(ref);};
      const running=setup.scheduler.runOnce();await enteredGate;
      expect(await setup.scheduler.runOnce()).toBe(false);await vi.advanceTimersByTimeAsync(600000);
      const stopping=setup.scheduler.stop();release();await running;await stopping;
      expect(await setup.scheduler.runOnce()).toBe(false);expect(setup.logs).toHaveLength(0);
      expect(await f.connection.db.selectFrom('jobs').selectAll().where('active_slot','=','sync').execute()).toHaveLength(0);
      expect((await f.integrationStore.account(a.id))?.status).toBe('connected');
    }finally{release?.();await setup.scheduler.stop();await f.close();}
  });

  it('reopens SQLite and restarts API, worker and timer without losing queued work or accumulating rounds',async()=>{
    const f=await integrationFixture();vi.useFakeTimers();f.config.scheduler.enabled=true;
    const first=buildApp(f.config,f.connection,{gateway:f.gateway,clock:f.clock,logger:false,serveStatic:false});
    let reopened:Connection|undefined,next:ReturnType<typeof buildApp>|undefined;
    try{
      const a=await f.connected();await f.service.tick();await first.app.ready();
      const queued=await first.integration.service.requestSync(f.owner,a.id);
      await first.app.close();await f.service.stop();await f.connection.close();
      expect(f.connection.native.open).toBe(false);f.advance(1);await vi.advanceTimersByTimeAsync(3600000);
      reopened=openDatabase(f.path);const gateway=new FakeGateway();
      const remote=f.gateway.sessions.get(a.externalSessionId)!;gateway.sessions.set(remote.name,{...remote,metadata:{...remote.metadata}});
      gateway.conversations=[{externalId:'test@lid',kind:'direct',name:null,activityAt:f.clock().toISOString()}];gateway.messages.set('test@lid',[remoteMessage()]);
      next=buildApp(f.config,reopened,{gateway,clock:f.clock,logger:false,serveStatic:false});await next.app.ready();
      const persisted=await reopened.db.selectFrom('jobs').selectAll().where('id','=',queued.id).executeTakeFirstOrThrow();
      expect(persisted.status).toBe('pending');expect(persisted.active_slot).toBe('sync');expect(persisted.attempts).toBe(0);
      expect((await next.integration.service.store.account(a.id))?.creationOperationId).toBe(a.creationOperationId);
      await vi.advanceTimersByTimeAsync(299999);
      expect(gateway.calls.filter(call=>call.action==='get')).toHaveLength(0);
      expect((await reopened.db.selectFrom('jobs').select('status').where('id','=',queued.id).executeTakeFirstOrThrow()).status).toBe('done');
      expect((await next.integration.service.store.sync(a.id))?.status).toBe('done');
      expect(await reopened.db.selectFrom('messages').selectAll().execute()).toHaveLength(1);
      await vi.advanceTimersByTimeAsync(1);expect(gateway.calls.filter(call=>call.action==='get')).toHaveLength(1);
      expect(gateway.calls.every(call=>['get','chats','messages'].includes(call.action))).toBe(true);
    }finally{await first.app.close();await next?.app.close();await reopened?.close();await f.close();}
  });

  it('bounds shutdown while a provider request is stuck and ignores its eventual response',async()=>{
    const f=await integrationFixture();vi.useFakeTimers();const setup=schedulerFor(f);let release!:()=>void;
    try{
      const a=await f.connected();await f.service.tick();const get=f.gateway.getSession.bind(f.gateway);
      const gate=new Promise<void>(resolve=>{release=resolve;});let entered!:()=>void;const waiting=new Promise<void>(resolve=>{entered=resolve;});
      f.gateway.getSession=async ref=>{entered();await gate;return get(ref);};
      const running=setup.scheduler.runOnce();await waiting;
      let stopped=false;const stop=setup.scheduler.stop().then(()=>{stopped=true;});
      await vi.advanceTimersByTimeAsync(9999);expect(stopped).toBe(false);
      await vi.advanceTimersByTimeAsync(1);await stop;expect(stopped).toBe(true);
      release();await running;
      expect((await f.integrationStore.account(a.id))?.status).toBe('connected');
      expect(await f.connection.db.selectFrom('jobs').selectAll().where('active_slot','=','sync').execute()).toHaveLength(0);
    }finally{release?.();await setup.scheduler.stop();await f.close();}
  });

  it('starts and stops with the Fastify lifecycle using an injected provider only',async()=>{
    const f=await integrationFixture();vi.useFakeTimers();f.config.scheduler.enabled=true;
    const {app}=buildApp(f.config,f.connection,{gateway:f.gateway,clock:f.clock,logger:false,serveStatic:false});
    try{
      await f.connected();await f.service.tick();await app.ready();const before=f.gateway.calls.length;
      await vi.advanceTimersByTimeAsync(300000);
      expect(f.gateway.calls.slice(before).some(call=>call.action==='get')).toBe(true);
      await app.close();const after=f.gateway.calls.length;await vi.advanceTimersByTimeAsync(300000);expect(f.gateway.calls).toHaveLength(after);
    }finally{await app.close();await f.close();}
  });

  it('keeps a newer observation when the scheduler GET returns a stale snapshot',async()=>{
    const f=await integrationFixture();const setup=schedulerFor(f);
    try{
      const a=await f.connected();await f.service.tick();const get=f.gateway.getSession.bind(f.gateway);
      f.gateway.getSession=async ref=>{const snapshot=await get(ref);f.advance(0.001);await f.integrationStore.run(tx=>f.service.observe(tx,a,'FAILED',f.clock().toISOString()));return snapshot;};
      await setup.scheduler.runOnce();expect((await f.integrationStore.account(a.id))?.status).toBe('relink_required');expect(setup.logs[0].queued).toBe(0);
      expect(await f.connection.db.selectFrom('jobs').selectAll().where('active_slot','=','sync').execute()).toHaveLength(0);
      expect(f.gateway.calls.every(call=>!['read','played','send','restart'].includes(call.action))).toBe(true);
    }finally{await setup.scheduler.stop();await f.close();}
  });
});
