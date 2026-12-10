import {conversationMembers} from '../integration/identity-store.js';
import type { Kysely } from 'kysely';
import type { Database } from '../persistence/database.js';
import { integrationStore, type IntegrationStore } from '../integration/store.js';
import type { ReceiptCommand, UserPreferences } from '@myzap/contracts';

export interface StoredCommand extends ReceiptCommand {accountId:string;conversationId:string;payload:string}
export interface PwaStore {
  run<T>(fn:(store:PwaStore,integration:IntegrationStore)=>Promise<T>):Promise<T>;
  revision(account:string):Promise<number>;
  preferences(owner:string):Promise<Omit<UserPreferences,'receiptsAvailable'>>;
  setPreferences(owner:string,read:boolean,played:boolean,now:string,downloads?:{downloadDirectMedia?:boolean;downloadGroupMedia?:boolean}):Promise<void>;
  seen(account:string,message:string):Promise<string|null>;
  markSeen(account:string,ids:string[],now:string):Promise<void>;
  summary(account:string,conversation:string):Promise<{unreadCount:number;preview:string|null}>;
  alias(account:string,message:string):Promise<string|undefined>;
  command(id:string):Promise<StoredCommand|undefined>;
  commandByKey(account:string,key:string):Promise<StoredCommand|undefined>;
  createCommand(c:StoredCommand,key:string,now:string):Promise<void>;
  finishCommand(id:string,status:string,error:string|null,now:string):Promise<void>;
  attempt(account:string,message:string,type:string):Promise<string|undefined>;
  beginAttempt(account:string,message:string,type:string,command:string):Promise<void>;
  finishAttempt(account:string,message:string,type:string,status:string):Promise<void>;
}
export function pwaStore(db:Kysely<Database>):PwaStore {
  const map=(c:Database['receipt_commands']):StoredCommand=>({id:c.id,accountId:c.account_id,conversationId:c.conversation_id,payload:c.payload,status:c.status,lastError:c.last_error});
  const store:PwaStore={
    run:fn=>db.transaction().execute(tx=>fn(pwaStore(tx),integrationStore(tx))),
    async revision(account){return (await db.selectFrom('account_ui_state').select('revision').where('account_id','=',account).executeTakeFirst())?.revision??0;},
    async preferences(owner){const p=await db.selectFrom('user_preferences').selectAll().where('user_id','=',owner).executeTakeFirstOrThrow();return {downloadDirectMedia:!!p.download_direct_media,downloadGroupMedia:!!p.download_group_media,sendReadReceipts:!!p.send_read_receipts,sendPlayedReceipts:!!p.send_played_receipts,revision:p.revision};},
    async setPreferences(owner,read,played,now,downloads){await db.updateTable('user_preferences').set(eb=>({send_read_receipts:read?1:0,send_played_receipts:played?1:0,...(downloads?.downloadDirectMedia===undefined?{}:{download_direct_media:downloads.downloadDirectMedia?1:0}),...(downloads?.downloadGroupMedia===undefined?{}:{download_group_media:downloads.downloadGroupMedia?1:0}),revision:eb('revision','+',1),updated_at:now})).where('user_id','=',owner).execute();},
    async seen(account,message){return (await db.selectFrom('local_read_states').select('seen_at').where('account_id','=',account).where('message_id','=',message).executeTakeFirst())?.seen_at??null;},
    async markSeen(account,ids,now){for(const id of ids){const m=await integrationStore(db).messageById(account,id);if(!m)continue;const c=await integrationStore(db).conversationById(account,m.conversationId);if(!c)continue;const copies=await db.selectFrom('messages').select('id').where('account_id','=',account).where('conversation_id','in',conversationMembers(db,account,c.id)).where('external_id','=',m.externalId).execute();for(const copy of copies)await db.insertInto('local_read_states').values({account_id:account,message_id:copy.id,seen_at:now}).onConflict(oc=>oc.doNothing()).execute();}},
    async summary(account,conversation){
      const state=await db.selectFrom('account_ui_state').select('tracking_started_at').where('account_id','=',account).executeTakeFirst();
      const unread=await db.selectFrom('messages as m').leftJoin('local_read_states as r',j=>j.onRef('r.account_id','=','m.account_id').onRef('r.message_id','=','m.id'))
        .select(eb=>eb.fn.count<number>('m.external_id').distinct().as('n')).where('m.account_id','=',account).where('m.conversation_id','in',conversationMembers(db,account,conversation))
        .where('m.direction','=','incoming').where('m.type','!=','reaction').where('m.content_state','=','available').where('m.sent_at','>=',state?.tracking_started_at??'9999').where('r.message_id','is',null).where(eb=>eb.not(eb.exists(eb.selectFrom('messages as revoked').select('revoked.id').where('revoked.account_id','=',account).where('revoked.conversation_id','in',conversationMembers(db,account,conversation)).whereRef('revoked.external_id','=','m.external_id').where('revoked.revoked_at','is not',null)))).executeTakeFirst();
      const last=(await integrationStore(db).pageMessages(account,conversation,1))[0];
      const labels:Record<string,string>={audio:'Áudio',image:'Imagem',document:'Arquivo'};
      return {unreadCount:Number(unread?.n??0),preview:last?(last.contentState==='revoked'?'Mensagem apagada':last.type==='reaction'?last.body===null?'Reação':last.body===''?'Reação removida':`Reação ${last.body.slice(0,32)}`:last.type==='comment'?last.body?`Comentário: ${last.body.slice(0,140)}`:'Comentário':last.body?.slice(0,160)??labels[last.type]??'Mensagem não suportada'):null};
    },
    async alias(account,message){const rows=await db.selectFrom('message_aliases').select('alias').where('account_id','=',account).where('message_id','=',message).execute();return rows.find(r=>r.alias.startsWith('false_'))?.alias;},
    async command(id){const c=await db.selectFrom('receipt_commands').selectAll().where('id','=',id).executeTakeFirst();return c&&map(c);},
    async commandByKey(account,key){const c=await db.selectFrom('receipt_commands').selectAll().where('account_id','=',account).where('request_key','=',key).executeTakeFirst();return c&&map(c);},
    async createCommand(c,key,now){await db.insertInto('receipt_commands').values({id:c.id,account_id:c.accountId,conversation_id:c.conversationId,request_key:key,payload:c.payload,status:c.status,last_error:null,created_at:now,updated_at:now}).execute();},
    async finishCommand(id,status,error,now){await db.updateTable('receipt_commands').set({status,last_error:error,updated_at:now}).where('id','=',id).execute();},
    async attempt(account,message,type){return (await db.selectFrom('receipt_attempts').select('status').where('account_id','=',account).where('message_id','=',message).where('type','=',type).executeTakeFirst())?.status;},
    async beginAttempt(account,message,type,command){await db.insertInto('receipt_attempts').values({account_id:account,message_id:message,type,command_id:command,status:'sending'}).onConflict(oc=>oc.columns(['account_id','message_id','type']).doUpdateSet({command_id:command,status:'sending'})).execute();},
    async finishAttempt(account,message,type,status){await db.updateTable('receipt_attempts').set({status}).where('account_id','=',account).where('message_id','=',message).where('type','=',type).execute();},
  };return store;
}
