import { randomUUID } from 'node:crypto';
import type { ReceiptRequest } from '@myzap/contracts';
import type { Config } from '../config.js';
import { IntegrationError, requireManaged, type Job, type ManagedAccount } from '../integration/model.js';
import type { ConnectionService } from '../integration/service.js';
import { newJob } from '../integration/store.js';
import type { PwaStore } from './store.js';

export interface ReceiptGateway {send(a:ManagedAccount,chat:string,message:string,participant:string|null,type:'read'|'played'):Promise<void>}
export class WahaReceiptGateway implements ReceiptGateway {
  constructor(private config:Config['integration'],private transport:typeof fetch=fetch){}
  async send(a:ManagedAccount,chat:string,message:string,participant:string|null,type:'read'|'played'){
    requireManaged(a);
    if(!this.config.enabled||!this.config.receiptsEnabled||a.providerId!==this.config.providerId)throw new IntegrationError('CAPABILITY_UNSUPPORTED');
    try {
      const state=await this.transport(this.config.baseUrl+'/api/sessions/'+encodeURIComponent(a.externalSessionId),{headers:{'X-Api-Key':this.config.apiKey},redirect:'error',signal:AbortSignal.timeout(10000)});
      if(!state.ok)throw new IntegrationError('RECEIPT_REJECTED');
      const remote=await state.json();
      if(remote.name!==a.externalSessionId||remote.status!=='WORKING'||remote.config?.metadata?.['myzap.accountId']!==a.id||remote.config?.metadata?.['myzap.creationOperationId']!==a.creationOperationId)throw new IntegrationError('RECEIPT_REJECTED');
      const r=await this.transport(this.config.baseUrl+'/api/sendSeen',{method:'POST',headers:{'X-Api-Key':this.config.apiKey,'Content-Type':'application/json'},
        body:JSON.stringify({session:a.externalSessionId,chatId:chat,messageIds:[message],type,...(participant?{participant}:{})}),redirect:'error',signal:AbortSignal.timeout(10000)});
      if(r.status>=500)throw new IntegrationError('RECEIPT_RESULT_UNKNOWN');
      if(!r.ok)throw new IntegrationError('RECEIPT_REJECTED');
      await r.body?.cancel();
    }catch(e){if(e instanceof IntegrationError)throw e;throw new IntegrationError('RECEIPT_RESULT_UNKNOWN');}
  }
}
export class ReceiptService {
  constructor(private store:PwaStore,private connection:ConnectionService,private gateway:ReceiptGateway,private now=()=>new Date().toISOString()){}
  private async consent(owner:string,input:ReceiptRequest){
    if(!this.connection.config.enabled||!this.connection.config.receiptsEnabled)throw new IntegrationError('CAPABILITY_UNSUPPORTED');
    if(input.reason==='explicit'&&input.type==='read')return;
    const p=await this.store.preferences(owner);
    if(p.revision!==input.preferenceRevision||!(input.reason==='visible'&&input.type==='read'&&p.sendReadReceipts||input.reason==='playback'&&input.type==='played'&&p.sendPlayedReceipts))throw new IntegrationError('RECEIPT_CONSENT_REQUIRED');
  }
  async request(owner:string,account:string,conversation:string,input:ReceiptRequest){
    const a=await this.connection.owned(owner,account);requireManaged(a);
    if(a.status!=='connected')throw new IntegrationError('CONNECTION_NOT_READY');
    await this.consent(owner,input);
    const scoped=await this.connection.store.conversationById(account,conversation);if(!scoped)throw new IntegrationError('RESOURCE_NOT_FOUND');conversation=scoped.id;
    const ids=[...new Set(input.messageIds)].sort();
    for(const id of ids){const m=await this.connection.store.messageById(account,id);if(!m||(await this.connection.store.conversationById(account,m.conversationId))?.id!==conversation||m.direction!=='incoming'||m.contentState!=='available'||m.revokedAt||input.type==='played'&&m.type!=='audio')throw new IntegrationError('RESOURCE_NOT_FOUND');}
    const payload=JSON.stringify({...input,messageIds:ids});
    return this.store.run(async(store,integration)=>{
      const old=await store.commandByKey(account,input.requestKey);
      if(old){if(old.payload!==payload||old.conversationId!==conversation)throw new IntegrationError('EVENT_CONFLICT');return old;}
      const id=randomUUID(),now=this.now(),command={id,accountId:account,conversationId:conversation,payload,status:'pending',lastError:null};
      await store.createCommand(command,input.requestKey,now);await integration.enqueue(newJob(account,'receipt',id,{commandId:id},now));return command;
    });
  }
  async process(job:Job){
    const command=await this.store.command(JSON.parse(job.payload).commandId);
    if(!command||command.accountId!==job.accountId)throw new IntegrationError('RESOURCE_NOT_FOUND');
    const input=JSON.parse(command.payload) as ReceiptRequest;
    let status='done',error:string|null=null;
    try {
      const a=await this.connection.store.account(job.accountId);if(!a)throw new IntegrationError('RESOURCE_NOT_FOUND');requireManaged(a);
      const c=await this.connection.store.conversationById(a.id,command.conversationId);if(!c)throw new IntegrationError('RESOURCE_NOT_FOUND');
      for(const id of input.messageIds){
        for(const type of (input.type==='played'?['read','played']:['read']) as ('read'|'played')[]){
          await this.consent(a.ownerUserId,input);
          const m=await this.connection.store.messageById(a.id,id);if(!m||m.revokedAt||m.contentState!=='available'||(await this.connection.store.conversationById(a.id,m.conversationId))?.id!==c.id)throw new IntegrationError('RESOURCE_NOT_FOUND');
          const participant=c.kind==='group'?m.participant:null;
          if(c.kind==='group'&&!participant)throw new IntegrationError('CAPABILITY_UNSUPPORTED');
          const external=await this.store.alias(a.id,m.id)??`false_${c.externalId}_${m.externalId}${participant?'_'+participant:''}`;
          const send=await this.store.run(async(store,integration)=>{
            if(!await integration.owns(job,this.now()))throw new IntegrationError('LEASE_LOST');
            const prior=await store.attempt(a.id,m.id,type);
            if(prior==='confirmed')return false;
            if(prior==='sending'||prior==='unknown')throw new IntegrationError('RECEIPT_RESULT_UNKNOWN');
            await store.beginAttempt(a.id,m.id,type,command.id);return true;
          });
          if(!send)continue;
          try{await this.gateway.send(a,(await this.connection.store.conversationById(a.id,m.conversationId))?.remoteExternalId??c.externalId,external,participant,type);await this.store.finishAttempt(a.id,m.id,type,'confirmed');}
          catch(e){await this.store.finishAttempt(a.id,m.id,type,e instanceof IntegrationError&&e.code==='RECEIPT_REJECTED'?'failed':'unknown');throw e;}
        }
      }
    }catch(e){error=e instanceof IntegrationError?e.code:'RECEIPT_RESULT_UNKNOWN';status=error==='RECEIPT_CONSENT_REQUIRED'?'cancelled':error==='RECEIPT_RESULT_UNKNOWN'?'unknown':'failed';}
    await this.store.run(async(store,integration)=>{
      if(!await integration.owns(job,this.now()))return;
      await store.finishCommand(command.id,status,error,this.now());
      await integration.saveJob({...job,status:'done',activeSlot:null,leaseToken:null,leaseExpiresAt:null,updatedAt:this.now()});
    });
  }
}
