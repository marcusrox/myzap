import type {Kysely,Selectable} from 'kysely';
import type {SendCommand,SendStatus} from '@myzap/contracts';
import type {Database} from '../persistence/database.js';
import {integrationStore,type IntegrationStore} from '../integration/store.js';
import {conversationMembers} from '../integration/identity-store.js';

export interface StoredSend extends SendCommand {accountId:string;sessionHash:string;remoteId:string|null;requestFingerprint:string}
const map=(r:Selectable<Database['outbound_commands']>):StoredSend=>({id:r.id,accountId:r.account_id,conversationId:r.conversation_id,requestKey:r.request_key,sessionHash:r.session_hash,text:r.text,requestFingerprint:r.request_fingerprint,replyTo:r.reply_to,status:r.status as SendStatus,remoteId:r.remote_id,messageId:r.message_id,lastError:r.last_error,createdAt:r.created_at});
export const publicSend=(c:StoredSend):SendCommand=>({id:c.id,conversationId:c.conversationId,requestKey:c.requestKey,text:c.text,replyTo:c.replyTo,status:c.status,messageId:c.messageId,lastError:c.lastError,createdAt:c.createdAt});
export interface OutboundStore {
  run<T>(fn:(s:OutboundStore,i:IntegrationStore)=>Promise<T>):Promise<T>;
  get(account:string,id:string):Promise<StoredSend|undefined>;
  byKey(account:string,key:string):Promise<StoredSend|undefined>;
  list(account:string,conversation:string):Promise<StoredSend[]>;
  create(c:StoredSend):Promise<void>;
  patch(account:string,id:string,status:SendStatus,error:string|null,now:string,fields?:{remoteId?:string;messageId?:string}):Promise<void>;
  validSession(hash:string,owner:string,now:string):Promise<boolean>;
  alias(account:string,message:string):Promise<string|undefined>;
  cancelSession(hash:string,now:string):Promise<void>;
  earlierQueued(c:StoredSend):Promise<boolean>;
}
export function outboundStore(db:Kysely<Database>):OutboundStore{
  return {
    run:fn=>db.transaction().execute(tx=>fn(outboundStore(tx),integrationStore(tx))),
    async get(a,id){const r=await db.selectFrom('outbound_commands').selectAll().where('account_id','=',a).where('id','=',id).executeTakeFirst();return r&&map(r);},
    async byKey(a,key){const r=await db.selectFrom('outbound_commands').selectAll().where('account_id','=',a).where('request_key','=',key).executeTakeFirst();return r&&map(r);},
    async list(a,c){return (await db.selectFrom('outbound_commands').selectAll().where('account_id','=',a).where('conversation_id','in',conversationMembers(db,a,c)).orderBy('sequence','desc').limit(100).execute()).map(map);},
    async create(c){await db.insertInto('outbound_commands').values({id:c.id,account_id:c.accountId,conversation_id:c.conversationId,request_key:c.requestKey,session_hash:c.sessionHash,text:c.text,request_fingerprint:c.requestFingerprint,reply_to:c.replyTo,status:c.status,remote_id:null,message_id:null,last_error:null,created_at:c.createdAt,updated_at:c.createdAt}).execute();},
    async patch(a,id,status,error,now,f={}){await db.updateTable('outbound_commands').set({status,last_error:error,updated_at:now,...(f.remoteId?{remote_id:f.remoteId}:{}),...(f.messageId?{message_id:f.messageId}:{})}).where('account_id','=',a).where('id','=',id).execute();},
    async validSession(hash,owner,now){return !!await db.selectFrom('auth_sessions').select('id').where('token_hash','=',hash).where('user_id','=',owner).where('expires_at','>',now).executeTakeFirst();},
    async alias(a,id){const rows=await db.selectFrom('message_aliases').select('alias').where('account_id','=',a).where('message_id','=',id).execute();return rows.find(r=>/^(true|false)_/.test(r.alias))?.alias;},
    async cancelSession(hash,now){await db.updateTable('outbound_commands').set({status:'cancelled',last_error:'AUTH_REQUIRED',updated_at:now}).where('session_hash','=',hash).where('status','=','queued').execute();},
    async earlierQueued(c){return !!await db.selectFrom('outbound_commands').select('id').where('account_id','=',c.accountId).where('conversation_id','in',conversationMembers(db,c.accountId,c.conversationId)).where('status','=','queued').where('sequence','<',eb=>eb.selectFrom('outbound_commands').select('sequence').where('id','=',c.id)).executeTakeFirst();},
  };
}
