import {randomUUID,createHash} from 'node:crypto';
import type {SendTextRequest,SendStatus} from '@myzap/contracts';
import {IntegrationError,requireManaged,type Job,type ManagedAccount} from '../integration/model.js';
import type {ConnectionService} from '../integration/service.js';
import {canonicalId,canonicalChatId} from '../integration/normalize.js';
import {newJob,type IntegrationStore} from '../integration/store.js';
import type {OutboundStore,StoredSend} from './store.js';
import type {TextGateway} from './gateway.js';

export class OutboundService {
  constructor(readonly store:OutboundStore,private connection:ConnectionService,private gateway:TextGateway,private now=()=>new Date().toISOString()){}
  private enabled(){if(!this.connection.config.enabled||!this.connection.config.sendEnabled)throw new IntegrationError('CAPABILITY_UNSUPPORTED');}
  private managed(a:ManagedAccount){requireManaged(a);if(a.providerId!==this.connection.config.providerId)throw new IntegrationError('UNMANAGED_ACCOUNT');}
  private async ready(a:ManagedAccount){this.enabled();this.managed(a);if(a.status!=='connected')throw new IntegrationError('CONNECTION_NOT_READY');}
  private async quote(i:IntegrationStore,a:string,c:string,id:string|null){
    if(!id)return null;const m=await i.messageById(a,id);
    if(!m||m.revokedAt||m.contentState!=='available'||(await i.conversationById(a,m.conversationId))?.id!==c||['unsupported','reaction','comment'].includes(m.type))throw new IntegrationError('QUOTE_UNAVAILABLE');
    return m;
  }
  async request(owner:string,account:string,conversation:string,input:SendTextRequest,sessionHash:string){
    const a=await this.connection.owned(owner,account);
    const fingerprint=createHash('sha256').update(JSON.stringify([input.text,input.replyTo])).digest('hex');
    return this.store.run(async(s,i)=>{
      const c=await i.conversationById(account,conversation);if(!c||!['direct','group'].includes(c.kind))throw new IntegrationError('RESOURCE_NOT_FOUND');
      const old=await s.byKey(account,input.requestKey);
      if(old){if((await i.conversationById(account,old.conversationId))?.id!==c.id||old.requestFingerprint!==fingerprint)throw new IntegrationError('SEND_KEY_CONFLICT');return old;}
      await this.ready(a);if(!await s.validSession(sessionHash,owner,this.now()))throw new IntegrationError('AUTH_REQUIRED');
      await this.quote(i,account,c.id,input.replyTo);
      const now=this.now(),id=randomUUID(),command:StoredSend={id,accountId:account,conversationId:c.id,requestKey:input.requestKey,sessionHash,text:input.text,requestFingerprint:fingerprint,replyTo:input.replyTo,status:'queued',lastError:null,remoteId:null,messageId:null,createdAt:now};
      await s.create(command);await i.enqueue(newJob(account,'send-text',id,{commandId:id},now));return command;
    });
  }
  async newConversation(owner:string,account:string,phone:string){
    const a=await this.connection.owned(owner,account);await this.ready(a);
    const remote=await this.connectionGatewaySession(a);if(remote.status!=='WORKING')throw new IntegrationError('CONNECTION_NOT_READY');
    const result=await this.gateway.resolvePhone(a,phone);if(!result)throw new IntegrationError('PHONE_NOT_REGISTERED');
    return this.store.run(async(s,i)=>{
      const current=await i.account(account);if(!current)throw new IntegrationError('RESOURCE_NOT_FOUND');await this.ready(current);
      let c=await i.conversation(account,result.chatId);
      if(!c){for(const alias of result.aliases){c=await i.conversation(account,alias);if(c)break;}}
      const now=this.now();c??=await i.putConversation({id:randomUUID(),accountId:account,externalId:result.chatId,kind:'direct',name:null,activityAt:now,createdAt:now});
      c=await i.bindConversationAliases(account,c.id,result.aliases);
      await i.openConversation(account,c.id);
      return {id:c.id,kind:c.kind,name:c.name,displayName:c.name??phone,activityAt:c.activityAt,unreadCount:0,preview:null};
    });
  }
  // Exposed by ConnectionService to reuse its read-only, ownership-verified session observation.
  private async connectionGatewaySession(a:ManagedAccount){return this.connection.verifyOperationalSession(a);}
  async cancel(owner:string,account:string,id:string){
    await this.connection.owned(owner,account);
    return this.store.run(async(s)=>{const c=await s.get(account,id);if(!c)throw new IntegrationError('RESOURCE_NOT_FOUND');
      if(c.status==='queued'){await s.patch(account,id,'cancelled',null,this.now());return {...c,status:'cancelled' as const};}
      if(c.status==='cancelled')return c;throw new IntegrationError('SEND_ALREADY_STARTED');});
  }
  async reconcile(owner:string,account:string,id:string){
    await this.connection.owned(owner,account);const c=await this.store.get(account,id);if(!c)throw new IntegrationError('RESOURCE_NOT_FOUND');
    if(c.remoteId){await this.store.run(async(s,i)=>{const m=await i.message(account,c.conversationId,canonicalId(c.remoteId!));if(m?.direction==='outgoing')await s.patch(account,id,'sent',null,this.now(),{messageId:m.id});});}
    // Unknown with no external ID cannot be proven by matching text or timestamps.
    return (await this.store.get(account,id))!;
  }
  async process(job:Job){
    const id=JSON.parse(job.payload).commandId as string;
    const initial=await this.store.get(job.accountId,id);if(!initial)throw new IntegrationError('RESOURCE_NOT_FOUND');
    let started=initial.status==='sending',remoteId=initial.remoteId;
    try{
      if(initial.status!=='queued'){
        if(started)await this.store.run(async(s,i)=>{const current=await s.get(job.accountId,id);if(current?.status==='sending'&&await i.owns(job,this.now()))await s.patch(job.accountId,id,'unknown','SEND_RESULT_UNKNOWN',this.now());});
        await this.finishJob(job);return;
      }
      if(await this.store.earlierQueued(initial)){
        await this.store.run(async(_s,i)=>{if(await i.owns(job,this.now()))await i.saveJob({...job,status:'pending',leaseToken:null,leaseExpiresAt:null,availableAt:new Date(Date.parse(this.now())+250).toISOString(),updatedAt:this.now()});});return;
      }
      const a=await this.connection.store.account(job.accountId);if(!a)throw new IntegrationError('RESOURCE_NOT_FOUND');
      await this.ready(a);await this.connectionGatewaySession(a);
      const outgoing=await this.store.run(async(s,i)=>{
        if(!await i.owns(job,this.now()))throw new IntegrationError('LEASE_LOST');
        const c=await s.get(a.id,id);if(!c||c.status!=='queued')return null;
        if(!await s.validSession(c.sessionHash,a.ownerUserId,this.now())){await s.patch(a.id,id,'cancelled','AUTH_REQUIRED',this.now());return null;}
        const current=await i.account(a.id);if(!current)throw new IntegrationError('RESOURCE_NOT_FOUND');await this.ready(current);
        const chat=await i.conversationById(a.id,c.conversationId);if(!chat||!['direct','group'].includes(chat.kind))throw new IntegrationError('RESOURCE_NOT_FOUND');
        const q=await this.quote(i,a.id,chat.id,c.replyTo),quote=q?await s.alias(a.id,q.id)??`${q.direction==='outgoing'?'true':'false'}_${chat.remoteExternalId??chat.externalId}_${q.externalId}${q.participant?'_'+q.participant:''}`:null;
        await s.patch(a.id,id,'sending',null,this.now());return {c,chat:chat.remoteExternalId??chat.externalId,quote,replyTo:q?.externalId??null};
      });
      if(!outgoing){await this.finishJob(job);return;}
      started=true;
      const response=await this.gateway.sendText(a,outgoing.chat,outgoing.c.text,outgoing.quote);remoteId=response.id;
      await this.store.run(async(s,i)=>{
        // Saving a confirmed result remains valid even if the worker lease expires after the call.
        // A reclaimed attempt never sends again; it can only label it unknown until this confirmation.
        const c=await s.get(a.id,id);if(!c||c.status==='sent')return;
        const serialized=/^true_([^_]+@[^_]+)_/.exec(response.id);
        if(serialized&&(await i.conversation(a.id,canonicalChatId(serialized[1])))?.id!==(await i.conversationById(a.id,outgoing.c.conversationId))?.id)throw new IntegrationError('SEND_RESULT_UNKNOWN');
        const existing=await i.message(a.id,outgoing.c.conversationId,canonicalId(response.id));
        if(existing&&existing.direction!=='outgoing')throw new IntegrationError('SEND_RESULT_UNKNOWN');
        const m=await this.connection.projection.apply(i,a.id,{externalId:canonicalId(response.id),aliases:[response.id,canonicalId(response.id)],chatId:outgoing.chat,direction:'outgoing',participant:null,type:'text',body:outgoing.c.text,sentAt:this.now(),replyTo:outgoing.replyTo,mimeType:null,ack:1,unsupported:false},this.now());
        await s.patch(a.id,id,'sent',null,this.now(),{remoteId:response.id,messageId:m.id});
        if(await i.owns(job,this.now()))await i.saveJob({...job,status:'done',activeSlot:null,leaseToken:null,leaseExpiresAt:null,updatedAt:this.now()});
      });
    }catch(e){
      const code=e instanceof IntegrationError?e.code:'SEND_RESULT_UNKNOWN';
      if(code==='LEASE_LOST')return;
      const status:SendStatus=started&&code!=='SEND_REJECTED'?'unknown':code==='AUTH_REQUIRED'?'cancelled':'failed';
      await this.store.run(async(s,i)=>{
        const c=await s.get(job.accountId,id);if(!c||['sent','cancelled'].includes(c.status))return;
        await s.patch(job.accountId,id,status,code,this.now(),remoteId?{remoteId}:{});
        if(await i.owns(job,this.now()))await i.saveJob({...job,status:'done',activeSlot:null,leaseToken:null,leaseExpiresAt:null,updatedAt:this.now()});
      });
    }
  }
  private async finishJob(job:Job){await this.store.run(async(_s,i)=>{if(await i.owns(job,this.now()))await i.saveJob({...job,status:'done',activeSlot:null,leaseToken:null,leaseExpiresAt:null,updatedAt:this.now()});});}
}
