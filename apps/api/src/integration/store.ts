import { randomUUID } from 'node:crypto';
import { type Kysely, type Selectable } from 'kysely';
import type { Database } from '../persistence/database.js';
import { IntegrationError, type ManagedAccount, type Operation, type Job, type IncomingEvent, type Conversation, type Message, type MediaAsset, type SyncState } from './model.js';

export interface IntegrationStore {
  run<T>(fn:(tx:IntegrationStore)=>Promise<T>):Promise<T>;
  account(id:string):Promise<ManagedAccount|undefined>; ownerAccount(owner:string):Promise<ManagedAccount|undefined>;
  schedulerAccounts(providerId:string):Promise<ManagedAccount[]>;
  reserve(a:ManagedAccount):Promise<void>; patchAccount(id:string,patch:Partial<ManagedAccount>,version?:number):Promise<boolean>;
  operation(id:string):Promise<Operation|undefined>; activeOperation(accountId:string):Promise<Operation|undefined>;
  createOperation(o:Operation):Promise<void>; finishOperation(id:string,status:string,error:string|null,now:string):Promise<void>;
  enqueue(j:Job):Promise<Job>; claim(now:string,controls:boolean):Promise<Job|undefined>;
  owns(j:Job,now:string):Promise<boolean>; renew(j:Job,now:string):Promise<boolean>; saveJob(j:Job):Promise<void>;
  event(id:string):Promise<IncomingEvent|undefined>; insertEvent(e:IncomingEvent):Promise<boolean>;
  finishEvent(id:string,status:string,messageId?:string):Promise<void>; scrubEvents(account:string,aliases:string[]):Promise<void>;
  purgeEvents(before:string):Promise<void>;
  conversation(account:string,external:string):Promise<Conversation|undefined>; conversationById(account:string,id:string):Promise<Conversation|undefined>;
  putConversation(c:Conversation):Promise<Conversation>; pageConversations(account:string,limit:number,after?:[string,string]):Promise<Conversation[]>;
  message(account:string,conversation:string,alias:string):Promise<Message|undefined>; messageById(account:string,id:string):Promise<Message|undefined>;
  putMessage(m:Message,aliases:string[]):Promise<void>; pageMessages(account:string,conversation:string,limit:number,after?:[string,string]):Promise<Message[]>;
  media(account:string,id:string):Promise<MediaAsset|undefined>; messageMedia(account:string,messageId:string):Promise<MediaAsset|undefined>;
  putMedia(m:MediaAsset):Promise<void>; listCachedMedia():Promise<MediaAsset[]>;
  sync(account:string):Promise<SyncState|undefined>; putSync(s:SyncState):Promise<void>;
}
type AccountRow=Selectable<Database['whatsapp_accounts']>;
const account=(r:AccountRow):ManagedAccount=>({id:r.id,ownerUserId:r.owner_user_id,providerId:r.provider_id,externalSessionId:r.external_session_id,createdAt:r.created_at,
  managementMode:r.management_mode as ManagedAccount['managementMode'],status:r.lifecycle_status as ManagedAccount['status'],creationOperationId:r.creation_operation_id,currentOperationId:r.current_operation_id,
  derivationVersion:r.webhook_derivation_version,remoteStatus:r.remote_status,lastObservedAt:r.last_observed_at,lastError:r.last_error,observationVersion:r.observation_version});
function camel<T>(r:unknown):T { return Object.fromEntries(Object.entries(r as Record<string,unknown>).map(([k,v])=>[k.replace(/_([a-z])/g,(_,c:string)=>c.toUpperCase()),v])) as T; }
function snake<T>(r:unknown):T {return Object.fromEntries(Object.entries(r as Record<string,unknown>).map(([k,v])=>[k.replace(/[A-Z]/g,c=>'_'+c.toLowerCase()),v])) as T;}
const message=(r:Selectable<Database['messages']>):Message=>({...camel<Message>(r),ackError:r.ack_error===1});

export function integrationStore(db:Kysely<Database>):IntegrationStore {
  const store:IntegrationStore={
    run: fn=>db.transaction().execute(trx=>fn(integrationStore(trx))),
    async account(id){const r=await db.selectFrom('whatsapp_accounts').selectAll().where('id','=',id).executeTakeFirst();return r&&account(r);},
    async ownerAccount(owner){const r=await db.selectFrom('whatsapp_accounts').selectAll().where('owner_user_id','=',owner).executeTakeFirst();return r&&account(r);},
    async schedulerAccounts(provider){
      const rows=await db.selectFrom('whatsapp_accounts').selectAll()
        .where('management_mode','=','myzap').where('provider_id','=',provider)
        .where(eb=>eb.or([
          eb('lifecycle_status','in',['connected','awaiting_link','relink_required']),
          eb.and([eb('lifecycle_status','=','provisioning'),eb('remote_status','=','STARTING')]),
        ]))
        .where(eb=>eb.or([eb('last_error','is',null),eb('last_error','!=','SESSION_CONFLICT')]))
        .where(eb=>eb.not(eb.exists(eb.selectFrom('provisioning_operations').select('id')
          .whereRef('provisioning_operations.account_id','=','whatsapp_accounts.id').where('active_slot','=','connection'))))
        .orderBy('id').execute();
      return rows.map(account);
    },
    async reserve(a){await db.insertInto('whatsapp_accounts').values({id:a.id,owner_user_id:a.ownerUserId,provider_id:a.providerId,external_session_id:a.externalSessionId,created_at:a.createdAt,
      management_mode:a.managementMode,lifecycle_status:a.status,creation_operation_id:a.creationOperationId,current_operation_id:a.currentOperationId,webhook_derivation_version:a.derivationVersion,
      remote_status:a.remoteStatus,last_observed_at:a.lastObservedAt,last_error:a.lastError,observation_version:a.observationVersion}).execute();},
    async patchAccount(id,p,version){
      const patch:Partial<AccountRow>={};
      if(p.status!==undefined)patch.lifecycle_status=p.status;
      if(p.currentOperationId!==undefined)patch.current_operation_id=p.currentOperationId;
      if(p.remoteStatus!==undefined)patch.remote_status=p.remoteStatus;
      if(p.lastObservedAt!==undefined)patch.last_observed_at=p.lastObservedAt;
      if(p.lastError!==undefined)patch.last_error=p.lastError;
      if(p.observationVersion!==undefined)patch.observation_version=p.observationVersion;
      let q=db.updateTable('whatsapp_accounts').set(patch).where('id','=',id);
      if(version!==undefined)q=q.where('observation_version','=',version);
      return Number((await q.executeTakeFirst()).numUpdatedRows)>0;
    },
    async operation(id){const r=await db.selectFrom('provisioning_operations').selectAll().where('id','=',id).executeTakeFirst();return r&&camel<Operation>(r);},
    async activeOperation(id){const r=await db.selectFrom('provisioning_operations').selectAll().where('account_id','=',id).where('active_slot','=','connection').executeTakeFirst();return r&&camel<Operation>(r);},
    async createOperation(o){await db.insertInto('provisioning_operations').values(snake<Database['provisioning_operations']>(o)).execute();},
    async finishOperation(id,status,error,now){await db.updateTable('provisioning_operations').set({status,last_error:error,active_slot:null,updated_at:now}).where('id','=',id).execute();},
    async enqueue(j){
      await db.insertInto('jobs').values(snake<Database['jobs']>(j)).onConflict(oc=>oc.doNothing()).execute();
      const r=await db.selectFrom('jobs').selectAll().where('account_id','=',j.accountId).where('type','=',j.type)
        .where(eb=>eb.or([eb('dedupe_key','=',j.dedupeKey),...(j.activeSlot?[eb('active_slot','=',j.activeSlot)]:[])])).orderBy('created_at','desc').executeTakeFirstOrThrow();
      return camel<Job>(r);
    },
    async claim(now,controls){return db.transaction().execute(async tx=>{
      let q=tx.selectFrom('jobs').selectAll().where(eb=>eb.or([eb.and([eb('status','=','pending'),eb('available_at','<=',now)]),eb.and([eb('status','=','running'),eb('lease_expires_at','<=',now)])]));
      if(!controls)q=q.where('type','!=','connection');
      const candidate=await q.orderBy(eb=>eb.case().when('type','=','event').then(0).when('type','=','connection').then(1).when('type','=','verify-session').then(2).else(3).end()).orderBy('created_at').orderBy('id').executeTakeFirst();if(!candidate)return;
      const r=await tx.updateTable('jobs').set({status:'running',attempts:candidate.attempts+1,lease_token:randomUUID(),lease_expires_at:new Date(Date.parse(now)+60000).toISOString(),updated_at:now})
        .where('id','=',candidate.id).where(eb=>eb.or([eb('status','=','pending'),eb.and([eb('status','=','running'),eb('lease_expires_at','<=',now)])])).returningAll().executeTakeFirst();
      return r&&camel<Job>(r);
    });},
    async owns(j,now){return !!await db.selectFrom('jobs').select('id').where('id','=',j.id).where('status','=','running').where('lease_token','=',j.leaseToken).where('lease_expires_at','>',now).executeTakeFirst();},
    async renew(j,now){const r=await db.updateTable('jobs').set({lease_expires_at:new Date(Date.parse(now)+60000).toISOString()}).where('id','=',j.id).where('status','=','running').where('lease_token','=',j.leaseToken).where('lease_expires_at','>',now).executeTakeFirst();return Number(r.numUpdatedRows)>0;},
    async saveJob(j){await db.updateTable('jobs').set(j.status==='running'?{payload:j.payload,updated_at:j.updatedAt}:snake<Database['jobs']>(j)).where('id','=',j.id).execute();},
    async event(id){const r=await db.selectFrom('incoming_events').selectAll().where('id','=',id).executeTakeFirst();return r&&camel<IncomingEvent>(r);},
    async insertEvent(e){
      const r=await db.insertInto('incoming_events').values(snake<Database['incoming_events']>(e)).onConflict(oc=>oc.columns(['account_id','event_key']).doNothing()).returning('id').executeTakeFirst();
      if(r)return true;
      const old=await db.selectFrom('incoming_events').select('body_hash').where('account_id','=',e.accountId).where('event_key','=',e.eventKey).executeTakeFirstOrThrow();
      if(old.body_hash!==e.bodyHash)throw new IntegrationError('EVENT_CONFLICT');return false;
    },
    async finishEvent(id,status,messageId){await db.updateTable('incoming_events').set({status,...(messageId?{message_id:messageId}:{})}).where('id','=',id).execute();},
    async scrubEvents(id,aliases){
      if(!aliases.length)return;
      const ids=db.selectFrom('messages').select('id').where('account_id','=',id).where('external_id','in',aliases);
      await db.updateTable('incoming_events').set({payload:null}).where('account_id','=',id).where('message_id','in',ids).where('status','in',['processed','ignored']).execute();
    },
    async purgeEvents(before){await db.updateTable('incoming_events').set({payload:null}).where('received_at','<',before).where('status','in',['processed','ignored']).execute();},
    async conversation(a,e){const r=await db.selectFrom('conversations').selectAll().where('account_id','=',a).where('external_id','=',e).executeTakeFirst();return r&&camel<Conversation>(r);},
    async conversationById(a,id){const r=await db.selectFrom('conversations').selectAll().where('account_id','=',a).where('id','=',id).executeTakeFirst();return r&&camel<Conversation>(r);},
    async putConversation(c){
      const prior=await store.conversation(c.accountId,c.externalId);
      if(prior){await db.updateTable('conversations').set({name:c.name??prior.name,activity_at:c.activityAt>prior.activityAt?c.activityAt:prior.activityAt}).where('id','=',prior.id).execute();return {...prior,name:c.name??prior.name,activityAt:c.activityAt>prior.activityAt?c.activityAt:prior.activityAt};}
      await db.insertInto('conversations').values(snake<Database['conversations']>(c)).execute();return c;
    },
    async pageConversations(a,limit,after){let q=db.selectFrom('conversations').selectAll().where('account_id','=',a);if(after)q=q.where(eb=>eb.or([eb('activity_at','<',after[0]),eb.and([eb('activity_at','=',after[0]),eb('id','<',after[1])])]));return (await q.orderBy('activity_at','desc').orderBy('id','desc').limit(limit).execute()).map(r=>camel<Conversation>(r));},
    async message(a,c,alias){const m=await db.selectFrom('messages').selectAll().where('account_id','=',a).where('conversation_id','=',c).where('external_id','=',alias).executeTakeFirst();if(m)return message(m);
      const found=await db.selectFrom('message_aliases').select('message_id').where('account_id','=',a).where('conversation_id','=',c).where('alias','=',alias).executeTakeFirst();return found?store.messageById(a,found.message_id):undefined;},
    async messageById(a,id){const r=await db.selectFrom('messages').selectAll().where('account_id','=',a).where('id','=',id).executeTakeFirst();return r&&message(r);},
    async putMessage(m,aliases){
      const row={...snake<Database['messages']>(m),ack_error:m.ackError?1:0};
      await db.insertInto('messages').values(row).onConflict(oc=>oc.column('id').doUpdateSet(row)).execute();
      for(const alias of new Set([...aliases,m.externalId])){
        const r=await db.selectFrom('message_aliases').select('message_id').where('account_id','=',m.accountId).where('conversation_id','=',m.conversationId).where('alias','=',alias).executeTakeFirst();
        if(r&&r.message_id!==m.id)throw new IntegrationError('PROVIDER_RESPONSE_INVALID');
        await db.insertInto('message_aliases').values({account_id:m.accountId,conversation_id:m.conversationId,alias,message_id:m.id}).onConflict(oc=>oc.doNothing()).execute();
      }
    },
    async pageMessages(a,c,limit,after){let q=db.selectFrom('messages').selectAll().where('account_id','=',a).where('conversation_id','=',c).where('sent_at','is not',null).where('content_state','!=','pending');if(after)q=q.where(eb=>eb.or([eb('sent_at','<',after[0]),eb.and([eb('sent_at','=',after[0]),eb('id','<',after[1])])]));return (await q.orderBy('sent_at','desc').orderBy('id','desc').limit(limit).execute()).map(message);},
    async media(a,id){const r=await db.selectFrom('media_assets').selectAll().where('account_id','=',a).where('id','=',id).executeTakeFirst();return r&&camel<MediaAsset>(r);},
    async messageMedia(a,id){const r=await db.selectFrom('media_assets').selectAll().where('account_id','=',a).where('message_id','=',id).executeTakeFirst();return r&&camel<MediaAsset>(r);},
    async putMedia(m){const row=snake<Database['media_assets']>(m);await db.insertInto('media_assets').values(row).onConflict(oc=>oc.column('id').doUpdateSet(row)).execute();},
    async listCachedMedia(){return (await db.selectFrom('media_assets').selectAll().where('cache_key','is not',null).execute()).map(r=>camel<MediaAsset>(r));},
    async sync(a){const r=await db.selectFrom('sync_states').selectAll().where('account_id','=',a).executeTakeFirst();return r&&camel<SyncState>(r);},
    async putSync(s){const row=snake<Database['sync_states']>(s);await db.insertInto('sync_states').values(row).onConflict(oc=>oc.column('account_id').doUpdateSet(row)).execute();},
  };return store;
}
export function newJob(accountId:string,type:string,dedupeKey:string,payload:unknown,now:string,activeSlot:string|null=null):Job {
  return {id:randomUUID(),accountId,type,dedupeKey,activeSlot,payload:JSON.stringify(payload),status:'pending',attempts:0,availableAt:now,leaseToken:null,leaseExpiresAt:null,lastError:null,createdAt:now,updatedAt:now};
}
