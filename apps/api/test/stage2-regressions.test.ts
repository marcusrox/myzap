import {it,expect} from 'vitest';
import {mkdir,writeFile,readdir,readFile} from 'node:fs/promises';
import {utimes} from 'node:fs/promises';
import {join} from 'node:path';
import {randomBytes,randomUUID} from 'node:crypto';
import {integrationFixture,remoteMessage} from './integration-fixture.js';
import {MediaService} from '../src/integration/media.js';
import {IntegrationError} from '../src/integration/model.js';
import {buildApp} from '../src/app.js';
import {tokenHash} from '../src/auth.js';

it('preserves a concurrent connection observation after the final creation timeout',async()=>{
  const f=await integrationFixture();try{
    const {account:a}=await f.service.connect(f.owner);
    await f.connection.db.updateTable('jobs').set({attempts:4}).execute();
    f.gateway.onCreate=async()=>{
      await f.integrationStore.run(tx=>f.service.observe(tx,a,'WORKING',f.clock().toISOString()));
      throw new IntegrationError('PROVIDER_TIMEOUT',true);
    };
    await f.service.tick();const result=await f.integrationStore.account(a.id);
    expect(result?.remoteStatus).toBe('WORKING');expect(result?.status).toBe('connected');expect(result?.lastError).toBeNull();
    const job=await f.connection.db.selectFrom('jobs').selectAll().where('type','=','connection').executeTakeFirstOrThrow();
    expect(job.status).toBe('failed');expect(job.active_slot).toBeNull();
    expect((await f.integrationStore.operation(a.creationOperationId!))?.status).toBe('failed');
    expect(f.gateway.configurations).toHaveLength(1);
  }finally{await f.close();}
});

it('keeps an ambiguous creation in reconciliation after exhausting transient retries',async()=>{
  const f=await integrationFixture();try{
    const {account:a}=await f.service.connect(f.owner);f.gateway.timeoutAfterCreate=true;
    await f.connection.db.updateTable('jobs').set({attempts:4}).execute();await f.service.tick();
    expect((await f.integrationStore.account(a.id))?.status).toBe('reconciliation_required');
    await f.service.resume(f.owner,a.id);await f.service.tick();
    expect(f.gateway.configurations).toHaveLength(1);expect((await f.integrationStore.account(a.id))?.status).toBe('awaiting_link');
  }finally{await f.close();}
});

it('retains the last observed session state when a resume exhausts its timeout budget',async()=>{
  const f=await integrationFixture();try{
    const a=await f.connect();await f.service.resume(f.owner,a.id);
    await f.connection.db.updateTable('jobs').set({attempts:4}).where('status','=','pending').where('type','=','connection').execute();
    f.gateway.getSession=async()=>{throw new IntegrationError('PROVIDER_TIMEOUT',true);};
    await f.service.tick();const result=await f.integrationStore.account(a.id);
    expect(result?.status).toBe('awaiting_link');expect(result?.remoteStatus).toBe('SCAN_QR_CODE');
    expect(result?.lastObservedAt).toBe(a.lastObservedAt);expect(result?.lastError).toBe('PROVIDER_TIMEOUT');
  }finally{await f.close();}
});

it('deduplicates contradictory equal-time events and reconciles with a bounded read-only job',async()=>{
  const f=await integrationFixture();try{
    const a=await f.connected(),at=f.clock().toISOString();
    const event=f.signed(a,'session.status',{status:'STOPPED'},'contradiction');
    await f.service.ingest('test',a.id,event.bytes,'sha512',event.signature);await f.service.tick();
    await f.integrationStore.run(tx=>f.service.observe(tx,a,'FAILED',at));
    expect((await f.integrationStore.account(a.id))?.status).toBe('connected');
    expect(await f.connection.db.selectFrom('jobs').selectAll().where('type','=','verify-session').execute()).toHaveLength(1);
    const before=f.gateway.calls.length;f.config.integration.provisioning=false;
    f.gateway.unavailable=true;await f.service.tick();
    const pending=await f.connection.db.selectFrom('jobs').selectAll().where('type','=','verify-session').executeTakeFirstOrThrow();
    expect(pending.status).toBe('pending');expect(pending.attempts).toBe(1);
    f.gateway.unavailable=false;f.gateway.sessions.get(a.externalSessionId)!.status='STOPPED';f.advance(0.01);await f.service.tick();
    expect((await f.integrationStore.account(a.id))?.status).toBe('relink_required');
    expect(f.gateway.calls.slice(before).map(c=>c.action)).toEqual(['get']);
    expect((await f.connection.db.selectFrom('jobs').selectAll().where('type','=','verify-session').executeTakeFirstOrThrow()).status).toBe('done');
  }finally{await f.close();}
});

it('does not apply a verification snapshot over a newer connection observation',async()=>{
  const f=await integrationFixture();try{
    const a=await f.connected();await f.integrationStore.run(tx=>f.service.observe(tx,a,'STOPPED',f.clock().toISOString()));
    const get=f.gateway.getSession.bind(f.gateway);
    f.gateway.getSession=async ref=>{
      const snapshot=await get(ref);f.advance(0.001);
      await f.integrationStore.run(tx=>f.service.observe(tx,a,'SCAN_QR_CODE',f.clock().toISOString()));
      return snapshot;
    };
    await f.service.tick();expect((await f.integrationStore.account(a.id))?.status).toBe('awaiting_link');
  }finally{await f.close();}
});

it('reclaims crash remnants after a safety period and preserves referenced files and unrelated entries',async()=>{
  const f=await integrationFixture();try{
    const a=await f.connect(),cfg={...f.config.integration,mediaMaxBytes:1024,cacheMaxBytes:1024};
    await mkdir(cfg.mediaDirectory,{recursive:true});
    const orphan=randomUUID(),other='keep.txt';await writeFile(join(cfg.mediaDirectory,orphan),Buffer.alloc(2048));
    await writeFile(join(cfg.mediaDirectory,other),'unrelated');
    const directory=randomUUID();await mkdir(join(cfg.mediaDirectory,directory));
    const media=new MediaService(f.integrationStore,f.gateway,cfg,f.clock);
    const m=await f.integrationStore.run(tx=>f.service.projection.apply(tx,a.id,remoteMessage({mimeType:'audio/ogg'}),f.clock().toISOString()));
    const asset=(await f.integrationStore.messageMedia(a.id,m.id))!;
    const file=await media.get(f.owner,a.id,asset.id);
    expect(await readFile(file.path)).toEqual(f.gateway.bytes);
    expect(await readdir(cfg.mediaDirectory)).toContain(orphan);
    const lateOrphan=randomUUID();await writeFile(join(cfg.mediaDirectory,lateOrphan),Buffer.from('abandoned temporary file'));
    await utimes(join(cfg.mediaDirectory,orphan),f.clock(),f.clock());
    await utimes(join(cfg.mediaDirectory,lateOrphan),f.clock(),f.clock());
    await media.cleanup();
    expect(await readdir(cfg.mediaDirectory)).toContain(lateOrphan);
    f.advance(25);await media.cleanup();
    expect(await readdir(cfg.mediaDirectory)).not.toContain(orphan);
    expect(await readdir(cfg.mediaDirectory)).toEqual(expect.arrayContaining([other,directory]));
    expect(await readdir(cfg.mediaDirectory)).not.toContain(lateOrphan);
    expect(await readFile(file.path)).toEqual(f.gateway.bytes);
    f.advance(169);await media.cleanup();expect((await f.integrationStore.media(a.id,asset.id))?.cacheKey).not.toBeNull();
  }finally{await f.close();}
});

it('does not remove a file between rename and cache publication during concurrent maintenance',async()=>{
  const f=await integrationFixture();try{
    const a=await f.connect(),media=new MediaService(f.integrationStore,f.gateway,f.config.integration,f.clock);
    const m=await f.integrationStore.run(tx=>f.service.projection.apply(tx,a.id,remoteMessage({mimeType:'audio/ogg'}),f.clock().toISOString()));
    const asset=(await f.integrationStore.messageMedia(a.id,m.id))!;
    const run=f.integrationStore.run;let entered!:()=>void,release!:()=>void;
    const publishing=new Promise<void>(resolve=>{entered=resolve;}),resume=new Promise<void>(resolve=>{release=resolve;});
    f.integrationStore.run=async fn=>{entered();await resume;return run(fn);};
    const download=media.get(f.owner,a.id,asset.id);await publishing;
    const cleanup=media.cleanup();release();const file=await download;await cleanup;
    expect(await readFile(file.path)).toEqual(f.gateway.bytes);
    expect(await readdir(f.config.integration.mediaDirectory)).toHaveLength(1);
  }finally{await f.close();}
});

it('returns INVALID_REQUEST for integration schema errors while preserving authentication errors',async()=>{
  const f=await integrationFixture();const {app}=buildApp(f.config,f.connection,{gateway:f.gateway,clock:f.clock,autoWorker:false,logger:false});
  try{
    const a=await f.connect(),secret=randomBytes(32).toString('base64url');
    await f.store.repositories.sessions.create({id:randomUUID(),userId:f.owner,tokenHash:tokenHash(secret),createdAt:f.clock().toISOString(),expiresAt:new Date(f.clock().getTime()+86400000).toISOString()});
    const headers={origin:f.config.origin,cookie:'myzap_dev_session='+secret};
    for(const url of ['/api/accounts/connect',`/api/accounts/${a.id}/connection/resume`,`/api/accounts/${a.id}/sync`,`/api/accounts/${a.id}/connection/pairing-code`]){
      const response=await app.inject({method:'POST',url,headers,payload:{sessionId:'forbidden'}});
      expect(response.statusCode).toBe(400);expect(response.json()).toEqual({error:'Dados inválidos.',code:'INVALID_REQUEST'});
    }
    const response=await app.inject({method:'POST',url:'/api/auth/login',headers,payload:{unexpected:true}});
    expect(response.statusCode).toBe(400);expect(response.json()).toEqual({error:'Dados inválidos.'});
  }finally{await app.close();await f.close();}
});
