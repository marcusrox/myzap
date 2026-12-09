import { randomUUID } from 'node:crypto';
import type { Config } from '../config.js';
import { IntegrationError, record, requireManaged, type ManagedAccount, type Gateway, type Job, type RemoteSession, type Operation } from './model.js';
import { type IntegrationStore, newJob } from './store.js';
import { MessageProjectionService, handledEvents, type Envelope } from './projection.js';
import { sanitize, eventTime } from './normalize.js';
import {normalizeMessage} from './normalize.js';
import {recoverMessage} from './message-recovery.js';
import { bodyHash, verifySignature, webhookKey } from './security.js';

export class ConnectionService {
  readonly projection=new MessageProjectionService();
  private polling=new Map<string,Promise<void>>();private checked=new Map<string,number>();private tickBusy=false;
  private pairingCapabilities=new Map<string,boolean>();
  private loop:ReturnType<typeof setInterval>|null=null;private stopping=false;
  onRevoked:(messageId:string)=>void=()=>{};
  onReceiptJob?: (job:Job)=>Promise<void>;
  onSendJob?: (job:Job)=>Promise<void>;
  constructor(public readonly store:IntegrationStore,public readonly config:Config['integration'],private gateway:Gateway,public readonly clock:()=>Date=()=>new Date(),private jitter:()=>number=Math.random){}
  private now(){return this.clock().toISOString();}
  enabled(control=false){if(!this.config.enabled)throw new IntegrationError('INTEGRATION_DISABLED');if(control&&!this.config.provisioning)throw new IntegrationError('PROVISIONING_DISABLED');}
  async owned(owner:string,id:string){const a=await this.store.account(id);if(!a||a.ownerUserId!==owner)throw new IntegrationError('RESOURCE_NOT_FOUND');return a;}
  private managed(a:ManagedAccount){requireManaged(a);if(a.providerId!==this.config.providerId)throw new IntegrationError('UNMANAGED_ACCOUNT');}
  private operation(a:ManagedAccount,kind:string,now:string,id=randomUUID()):Operation{return {id,accountId:a.id,kind,status:'pending',activeSlot:'connection',lastError:null,createdAt:now,updatedAt:now};}
  async connect(owner:string){
    this.enabled(true);const now=this.now();
    return this.store.run(async tx=>{
      const old=await tx.ownerAccount(owner);if(old){this.managed(old);return {account:old,created:false};}
      const id=randomUUID(),op=randomUUID();
      const account:ManagedAccount={id,ownerUserId:owner,providerId:this.config.providerId,externalSessionId:'myzap_'+randomUUID(),createdAt:now,managementMode:'myzap',status:'reserved',creationOperationId:op,currentOperationId:op,derivationVersion:'v1',remoteStatus:null,lastObservedAt:null,lastError:null,observationVersion:0};
      await tx.reserve(account);await tx.createOperation(this.operation(account,'create',now,op));
      await tx.enqueue(newJob(id,'connection',op,{operationId:op,kind:'create'},now,'connection'));return {account,created:true};
    });
  }
  async resume(owner:string,id:string){
    const a=await this.owned(owner,id);this.managed(a);if(a.status==='connected')return {account:a,created:false};this.enabled(true);
    if(a.lastError==='SESSION_CONFLICT')throw new IntegrationError('SESSION_CONFLICT');
    return this.store.run(async tx=>{
      const current=(await tx.account(id))!;const active=await tx.activeOperation(id);
      if(active)return {account:current,created:false};
      const now=this.now(),op=this.operation(current,'resume',now);
      await tx.createOperation(op);await tx.patchAccount(id,{currentOperationId:op.id,lastError:null});
      await tx.enqueue(newJob(id,'connection',op.id,{operationId:op.id,kind:'resume'},now,'connection'));
      return {account:{...current,currentOperationId:op.id},created:true};
    });
  }
  async status(owner:string,id:string){
    let a=await this.owned(owner,id);
    if(this.config.enabled&&a.managementMode==='myzap'){
      const pending=this.polling.get(id);
      if(pending)await pending;
      else if(this.clock().getTime()-(this.checked.get(id)??0)>=3000){
        this.checked.set(id,this.clock().getTime());
        const version=a.observationVersion;
        const promise=(async()=>{try{this.managed(a);const remote=await this.gateway.getSession(a);if(remote){this.verifyRemote(a,remote);await this.store.run(tx=>this.observe(tx,a,remote.status,this.now(),version));}}
          catch(error){await this.store.patchAccount(id,{lastError:this.error(error).code});}})().finally(()=>this.polling.delete(id));
        this.polling.set(id,promise);await promise;
      }
      a=(await this.store.account(id))!;
    }
    const op=a.currentOperationId?await this.store.operation(a.currentOperationId):null;
    return {accountId:a.id,status:a.status,remoteStatus:a.remoteStatus,lastObservedAt:a.lastObservedAt,lastError:a.lastError,
      operation:op?{id:op.id,kind:op.kind,status:op.status}:null,
      capabilities:{qr:this.config.enabled&&a.status==='awaiting_link',pairingCode:this.config.enabled&&this.config.provisioning&&this.pairingCapabilities.get(a.id)===true&&a.status==='awaiting_link',resume:this.config.enabled&&this.config.provisioning&&a.managementMode==='myzap'&&a.status!=='connected'}};
  }
  async qr(owner:string,id:string){const a=await this.owned(owner,id);this.managed(a);this.enabled();if(a.status!=='awaiting_link')throw new IntegrationError('CHALLENGE_NOT_READY');return this.gateway.getQr(a);}
  async code(owner:string,id:string,phone:string){const a=await this.owned(owner,id);this.managed(a);this.enabled(true);if(a.status!=='awaiting_link')throw new IntegrationError('CHALLENGE_NOT_READY');const remote=await this.gateway.getSession(a);if(!remote)throw new IntegrationError('CONNECTION_NOT_READY');this.verifyRemote(a,remote);if(!remote.pairingCode)throw new IntegrationError('CAPABILITY_UNSUPPORTED');return this.gateway.requestPairingCode(a,phone);}
  verifyRemote(a:ManagedAccount,r:RemoteSession){if(r.name!==a.externalSessionId||r.metadata['myzap.accountId']!==a.id||r.metadata['myzap.creationOperationId']!==a.creationOperationId)throw new IntegrationError('SESSION_CONFLICT');this.pairingCapabilities.set(a.id,r.pairingCode);}
  async verifyOperationalSession(a:ManagedAccount){this.enabled();this.managed(a);const r=await this.gateway.getSession(a);if(!r)throw new IntegrationError('CONNECTION_NOT_READY');this.verifyRemote(a,r);if(r.status!=='WORKING')throw new IntegrationError('CONNECTION_NOT_READY');return r;}
  private localStatus(remote:string):ManagedAccount['status']{
    if(remote==='WORKING')return 'connected';if(remote==='SCAN_QR_CODE')return 'awaiting_link';if(remote==='STOPPED'||remote==='FAILED')return 'relink_required';
    if(remote==='STARTING')return 'provisioning';return 'error';
  }
  async observe(tx:IntegrationStore,a:ManagedAccount,remote:string,at:string,version?:number){
    const current=await tx.account(a.id);if(!current)return;
    if(version!==undefined&&current.observationVersion!==version)return;
    if(current.lastObservedAt&&at<current.lastObservedAt)return;
    if(version===undefined&&current.lastObservedAt===at&&current.remoteStatus!==remote){
      // Events with equal timestamps have no reliable ordering. Reconcile by GET.
      await tx.enqueue(newJob(a.id,'verify-session',randomUUID(),{},this.now(),'verification'));return;
    }
    const status=this.localStatus(remote);
    const changed=await tx.patchAccount(a.id,{remoteStatus:remote,status,lastObservedAt:at,observationVersion:current.observationVersion+1,lastError:status==='error'?'ADDITIONAL_AUTH_REQUIRED':null},current.observationVersion);
    if(changed&&status==='connected'){
      await this.queueSync(tx,a.id,true);
    }
  }
  async requestSync(owner:string,id:string){const a=await this.owned(owner,id);this.managed(a);this.enabled();if(a.status!=='connected')throw new IntegrationError('CONNECTION_NOT_READY');return this.store.run(tx=>this.queueSync(tx,id));}
  async reconcileForSync(id:string,canContinue:()=>boolean):Promise<boolean>{
    if(!canContinue())return false;this.enabled();
    const eligible=(a:ManagedAccount|undefined)=>a&&a.managementMode==='myzap'&&a.providerId===this.config.providerId&&a.lastError!=='SESSION_CONFLICT'&&
      ((a.status!==null&&['connected','awaiting_link','relink_required'].includes(a.status))||(a.status==='provisioning'&&a.remoteStatus==='STARTING'));
    const a=await this.store.account(id);
    if(!eligible(a)||!a||await this.store.activeOperation(id)||!canContinue())return false;
    this.managed(a);
    let remote:RemoteSession;
    try{
      const result=await this.gateway.getSession(a);if(!result)throw new IntegrationError('PROVIDER_UNAVAILABLE',true);
      this.verifyRemote(a,result);remote=result;
    }catch(error){
      const safe=this.error(error);
      if(canContinue())await this.store.patchAccount(id,{lastError:safe.code},a.observationVersion);
      throw safe;
    }
    if(!canContinue())return false;
    return this.store.run(async tx=>{
      const current=await tx.account(id);
      if(!canContinue()||!eligible(current)||await tx.activeOperation(id))return false;
      await this.observe(tx,a,remote.status,this.now(),a.observationVersion);
      const latest=await tx.account(id);
      if(!canContinue()||remote.status!=='WORKING'||latest?.status!=='connected'||latest.lastError==='SESSION_CONFLICT')return false;
      await this.queueSync(tx,id);return true;
    });
  }
  private async queueSync(tx:IntegrationStore,id:string,initial=false){
    const now=this.now();const candidate=newJob(id,'sync',initial?'initial-sync-v1':randomUUID(),{chatOffset:0,messageOffset:0,chatIndex:0,chats:null,partial:false},now,'sync');
    const job=await tx.enqueue(candidate);
    // A reused job owns its existing checkpoint, state and retry diagnostics.
    if(job.id===candidate.id)await tx.putSync({accountId:id,status:'pending',coverage:'partial',progress:JSON.stringify({conversations:0}),lastSuccessAt:(await tx.sync(id))?.lastSuccessAt??null,lastError:null});return job;
  }
  async ingest(provider:string,id:string,bytes:Buffer,algorithm:unknown,digest:unknown){
    this.enabled();const a=await this.store.account(id);if(!a||a.managementMode!=='myzap'||provider!==this.config.providerId||a.providerId!==provider)throw new IntegrationError('RESOURCE_NOT_FOUND');
    if(!verifySignature(bytes,webhookKey(this.config.masterKey,a),algorithm,digest))throw new IntegrationError('INVALID_SIGNATURE');
    let raw:Record<string,unknown>;try{raw=record(JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes)));}catch{throw new IntegrationError('INVALID_EVENT');}
    if(typeof raw.event!=='string'||raw.event.length>128||raw.session!==a.externalSessionId||typeof raw.timestamp!=='number'||!raw.payload||typeof raw.payload!=='object'||Array.isArray(raw.payload)||
      (raw.id!==undefined&&(typeof raw.id!=='string'||!raw.id||raw.id.length>256)))throw new IntegrationError('INVALID_EVENT');
    eventTime(raw.timestamp);const now=this.now(),hash=bodyHash(bytes),eventId=randomUUID();
    await this.store.run(async tx=>{
      const supported=handledEvents.has(raw.event as string);
      const inserted=await tx.insertEvent({id:eventId,accountId:id,eventKey:typeof raw.id==='string'?'id:'+raw.id:'hash:'+hash,bodyHash:hash,eventType:raw.event as string,
        payload:JSON.stringify(sanitize(raw)),status:supported?'pending':'ignored',receivedAt:now});
      if(inserted&&supported)await tx.enqueue(newJob(id,'event',eventId,{eventId},now));
    });
  }
  private error(error:unknown){return error instanceof IntegrationError?error:new IntegrationError('PROVIDER_RESPONSE_INVALID');}
  private async remoteConnection(job:Job,a:ManagedAccount){
    this.enabled(true);this.managed(a);const p=record(JSON.parse(job.payload));
    let remote=await this.gateway.getSession(a);
    if(remote)this.verifyRemote(a,remote);
    else{
      await this.store.run(async tx=>{if(await tx.owns(job,this.now()))await tx.patchAccount(a.id,{status:'provisioning',lastError:null});});
      try{await this.gateway.createReservedSession(a,{name:a.externalSessionId,start:false,config:{metadata:{'myzap.accountId':a.id,'myzap.creationOperationId':a.creationOperationId!},
        webhooks:[{url:`${this.config.webhookBaseUrl}/integrations/waha/${encodeURIComponent(a.providerId)}/${encodeURIComponent(a.id)}/events`,events:['message.any','message.edited','message.revoked','message.ack','session.status'],hmac:{key:webhookKey(this.config.masterKey,a)},retries:{delaySeconds:2,attempts:5,policy:'exponential'}}]}});}
      catch(error){
        if(this.error(error).code==='SESSION_CONFLICT'){
          // A previous POST may have committed between our GET and this POST.
          const concurrent=await this.gateway.getSession(a);if(!concurrent)throw error;this.verifyRemote(a,concurrent);
        }else{if(this.error(error).retryable){await this.store.run(async tx=>{if(await tx.owns(job,this.now()))await tx.patchAccount(a.id,{...(!a.lastObservedAt?{status:'reconciliation_required' as const}:{}),lastError:this.error(error).code},a.observationVersion);});}throw error;}
      }
      remote=await this.gateway.getSession(a);if(!remote)throw new IntegrationError('PROVIDER_UNAVAILABLE',true);this.verifyRemote(a,remote);
    }
    if(!await this.store.owns(job,this.now()))throw new IntegrationError('LEASE_LOST');
    const newer=await this.store.account(a.id);
    if(newer&&newer.observationVersion!==a.observationVersion&&newer.status==='connected'){
      await this.store.run(async tx=>{if(!await tx.owns(job,this.now()))return;await tx.finishOperation(String(p.operationId),'done',null,this.now());await tx.saveJob({...job,status:'done',activeSlot:null,leaseToken:null,leaseExpiresAt:null,updatedAt:this.now()});});return;
    }
    const controlled={...a,remoteStatus:remote.status};
    if(remote.status==='STOPPED')await this.gateway.startManagedSession(controlled);
    else if(remote.status==='FAILED'&&p.kind==='resume')await this.gateway.restartManagedSession(controlled);
    const version=(await this.store.account(a.id))!.observationVersion;
    const latest=await this.gateway.getSession(a);if(!latest)throw new IntegrationError('PROVIDER_UNAVAILABLE',true);this.verifyRemote(a,latest);
    await this.store.run(async tx=>{
      if(!await tx.owns(job,this.now()))return;
      await this.observe(tx,a,latest.status,this.now(),version);
      if(!await tx.owns(job,this.now()))throw new IntegrationError('LEASE_LOST');
      await tx.finishOperation(String(p.operationId),'done',null,this.now());
      await tx.saveJob({...job,status:'done',activeSlot:null,leaseToken:null,leaseExpiresAt:null,updatedAt:this.now()});
    });
  }
  private async eventJob(job:Job,a:ManagedAccount){
    const p=record(JSON.parse(job.payload));let revoked:string|null=null;
    let recovered:Awaited<ReturnType<typeof recoverMessage>>|undefined;
    if(await this.store.owns(job,this.now())){
      const event=await this.store.event(String(p.eventId));
      if(event?.payload&&['message','message.any'].includes(event.eventType)){
        const envelope=JSON.parse(event.payload) as Envelope;
        if(envelope.session===a.externalSessionId)recovered=await recoverMessage(this.store,this.gateway,a,normalizeMessage(envelope.payload));
      }
    }
    await this.store.run(async tx=>{
      if(!await tx.owns(job,this.now()))return;const event=await tx.event(String(p.eventId));if(!event)throw new IntegrationError('INVALID_EVENT');
      let projected:string|undefined;let revokedExternal:string|undefined;
      if(event.payload){const e=JSON.parse(event.payload) as Envelope;
        if(e.event==='session.status')await this.observe(tx,a,String(record(e.payload).status),eventTime(e.timestamp));
        else{const m=await this.projection.event(tx,a.id,e,this.now(),recovered);projected=m?.id;if(m?.revokedAt){revoked=m.id;revokedExternal=m.externalId;}}
      }
      if(!await tx.owns(job,this.now()))throw new IntegrationError('LEASE_LOST');
      await tx.finishEvent(event.id,'processed',projected);if(revokedExternal)await tx.scrubEvents(a.id,[revokedExternal]);await tx.saveJob({...job,status:'done',activeSlot:null,leaseToken:null,leaseExpiresAt:null,updatedAt:this.now()});
    });
    if(revoked)this.onRevoked(revoked);
  }
  private async syncJob(job:Job,a:ManagedAccount){
    this.enabled();this.managed(a);if(a.status!=='connected')throw new IntegrationError('CONNECTION_NOT_READY');
    const p=JSON.parse(job.payload) as {chatOffset:number;messageOffset:number;chatIndex:number;chats:Awaited<ReturnType<Gateway['listConversations']>>|null;partial:boolean};
    let calls=0,recoveries=0;const start=this.clock().getTime();
    if(!p.chats){p.chats=await this.gateway.listConversations(a,p.chatOffset,50);p.partial=p.chats.length===50;calls++;}
    while(p.chatIndex<p.chats.length&&calls<60&&this.clock().getTime()-start<300000){
      if(p.chats[p.chatIndex].kind==='unsupported'){p.chatIndex++;p.partial=true;continue;}
      const c=p.chats[p.chatIndex];const rows=await this.gateway.listMessages(a,c.externalId,0,50);calls++;
      for(let i=0;i<rows.length&&calls<60&&recoveries<8;i++)if(rows[i].encryptedAddon&&this.gateway.recoverMessage){
        const knownChat=await this.store.conversation(a.id,rows[i].chatId),known=knownChat?await this.store.message(a.id,knownChat.id,rows[i].externalId):undefined;
        if(known&&(known.body!==null||known.revokedAt||known.editedAt))continue;
        calls++;recoveries++;rows[i]=await recoverMessage(this.store,this.gateway,a,rows[i]);
      }
      await this.store.run(async tx=>{if(!await tx.owns(job,this.now()))throw new IntegrationError('LEASE_LOST');
        const local=await tx.putConversation({...c,id:randomUUID(),accountId:a.id,createdAt:this.now()});
        if(c.aliases?.length)await tx.bindConversationAliases(a.id,local.id,c.aliases);
        for(const row of rows){if(row.conversationKind==='unsupported')continue;const m=await this.projection.apply(tx,a.id,row,this.now());if(m.revokedAt)await tx.scrubEvents(a.id,[m.externalId]);}
        if(!await tx.owns(job,this.now()))throw new IntegrationError('LEASE_LOST');
        p.partial ||= rows.length===50;p.chatIndex++;
        job.payload=JSON.stringify(p);await tx.saveJob({...job,updatedAt:this.now()});
      });
    }
    if(this.gateway.getConversationInfo&&calls<60){
      const missing=await this.store.pendingConversationNames(a.id,Math.min(8,Math.floor((60-calls)/2)),new Date(this.clock().getTime()-86400000).toISOString());
      for(const c of missing){
        calls+=c.externalId.endsWith('@lid')?2:1;
        try{const details=await this.gateway.getConversationInfo(a,c);
          await this.store.run(async tx=>{if(!await tx.owns(job,this.now()))throw new IntegrationError('LEASE_LOST');
            const local=await tx.putConversation({...c,name:details.name,nameRank:details.nameRank??90});
            const canonical=await tx.bindConversationAliases(a.id,local.id,details.aliases);await tx.markConversationNameChecked(a.id,canonical.id,this.now());
          });
        }catch{/* Optional metadata must not discard imported messages or fail sync. */}
      }
    }
    await this.store.run(async tx=>{if(!await tx.owns(job,this.now()))return;
      const done=p.chatIndex>=p.chats!.length;const now=this.now();
      await tx.putSync({accountId:a.id,status:done?'done':'pending',coverage:p.partial?'partial':'available',progress:JSON.stringify({conversations:p.chatIndex}),lastSuccessAt:done?now:(await tx.sync(a.id))?.lastSuccessAt??null,lastError:null});
      await tx.saveJob({...job,payload:JSON.stringify(p),status:done?'done':'pending',activeSlot:done?null:job.activeSlot,attempts:done?job.attempts:0,leaseToken:null,leaseExpiresAt:null,availableAt:now,updatedAt:now});
    });
  }
  async tick():Promise<boolean>{
    if(this.tickBusy||this.stopping||!this.config.enabled)return false;this.tickBusy=true;let job:Job|undefined;let heartbeat:ReturnType<typeof setInterval>|undefined;
    let observed:ManagedAccount|undefined;
    try{
      job=await this.store.claim(this.now(),this.config.provisioning);if(!job)return false;
      const selected=job;heartbeat=setInterval(()=>{void this.store.renew(selected,this.now()).catch(()=>{});},20000);heartbeat.unref();
      const a=await this.store.account(job.accountId);if(!a)throw new IntegrationError('RESOURCE_NOT_FOUND');this.managed(a);
      observed=a;
      if(job.type==='connection')await this.remoteConnection(job,a);else if(job.type==='event')await this.eventJob(job,a);else if(job.type==='sync')await this.syncJob(job,a);
      else if(job.type==='receipt'&&this.onReceiptJob)await this.onReceiptJob(job);
      else if(job.type==='send-text'&&this.onSendJob)await this.onSendJob(job);
      else if(job.type==='verify-session'){
        const remote=await this.gateway.getSession(a);if(!remote)throw new IntegrationError('PROVIDER_UNAVAILABLE',true);this.verifyRemote(a,remote);
        await this.store.run(async tx=>{
          if(!await tx.owns(job!,this.now()))return;
          await this.observe(tx,a,remote.status,this.now(),a.observationVersion);
          if(!await tx.owns(job!,this.now()))throw new IntegrationError('LEASE_LOST');
          await tx.saveJob({...job!,status:'done',activeSlot:null,leaseToken:null,leaseExpiresAt:null,updatedAt:this.now()});
        });
      }
      else throw new IntegrationError('INVALID_EVENT');return true;
    }catch(error){
      if(job){const e=this.error(error);const failed=!e.retryable||job.attempts>=5;
        await this.store.run(async tx=>{
          if(!await tx.owns(job!,this.now()))return;
          const delay=Math.max(e.retryAfterSeconds??0,Math.min(300,2**job!.attempts)*(0.5+this.jitter()));const now=this.now();
          await tx.saveJob({...job!,status:failed?'failed':'pending',activeSlot:failed?null:job!.activeSlot,lastError:e.code,leaseToken:null,leaseExpiresAt:null,availableAt:new Date(this.clock().getTime()+delay*1000).toISOString(),updatedAt:now});
          if(job!.type==='connection'){
            const p=record(JSON.parse(job!.payload));if(failed)await tx.finishOperation(String(p.operationId),'failed',e.code,now);
            const current=await tx.account(job!.accountId);
            if(current&&observed&&current.currentOperationId===p.operationId){
              const status=failed&&!e.retryable?'error':e.retryable&&!current.lastObservedAt?'reconciliation_required':undefined;
              await tx.patchAccount(job!.accountId,{lastError:e.code,...(status?{status}:{})},observed.observationVersion);
            }
          }
          if(job!.type==='event'&&failed)await tx.finishEvent(String(record(JSON.parse(job!.payload)).eventId),'failed');
          if(job!.type==='sync')await tx.putSync({accountId:job!.accountId,status:failed?'failed':'pending',coverage:'partial',progress:JSON.stringify({conversations:Number(record(JSON.parse(job!.payload)).chatIndex)||0}),lastSuccessAt:(await tx.sync(job!.accountId))?.lastSuccessAt??null,lastError:e.code});
        });
      }return !!job;
    }finally{clearInterval(heartbeat);this.tickBusy=false;}
  }
  start(){if(this.loop)return;this.loop=setInterval(()=>{void this.tick().catch(()=>{});},250);this.loop.unref();}
  async stop(){this.stopping=true;if(this.loop)clearInterval(this.loop);this.gateway.close?.();const until=Date.now()+10000;while(this.tickBusy&&Date.now()<until)await new Promise(r=>setTimeout(r,25));}
}
