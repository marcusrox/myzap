import {sql,type Kysely,type Selectable} from 'kysely';
import type {Database} from '../persistence/database.js';
import {IntegrationError,type Conversation} from './model.js';

const conversation=(r:Selectable<Database['conversations']>):Conversation=>({id:r.id,accountId:r.account_id,externalId:r.external_id,kind:r.kind,name:r.name,nameRank:r.name_rank,mergedInto:r.merged_into,activityAt:r.activity_at,createdAt:r.created_at});
export async function resolveConversation(db:Kysely<Database>,account:string,id:string):Promise<Conversation|undefined>{
  let row=await db.selectFrom('conversations').selectAll().where('account_id','=',account).where('id','=',id).executeTakeFirst();
  if(!row)return;const original=row.external_id;
  for(let depth=0;row.merged_into;depth++){
    if(depth>16)throw new IntegrationError('PROVIDER_RESPONSE_INVALID');
    row=await db.selectFrom('conversations').selectAll().where('account_id','=',account).where('id','=',row.merged_into).executeTakeFirstOrThrow();
  }
  return {...conversation(row),...(original!==row.external_id?{remoteExternalId:original}:{})};
}
export function conversationMembers(db:Kysely<Database>,account:string,id:string){
  return db.selectFrom('conversations').select('id').where('account_id','=',account).where(eb=>eb.or([eb('id','=',id),eb('merged_into','=',id)]));
}
export async function findConversation(db:Kysely<Database>,account:string,external:string){
  const alias=await db.selectFrom('conversation_aliases').select('conversation_id').where('account_id','=',account).where('external_id','=',external).executeTakeFirst();
  if(alias)return resolveConversation(db,account,alias.conversation_id);
  const row=await db.selectFrom('conversations').select('id').where('account_id','=',account).where('external_id','=',external).executeTakeFirst();
  return row&&resolveConversation(db,account,row.id);
}
export async function bindConversationAliases(db:Kysely<Database>,account:string,id:string,aliases:string[]){
  const initial=await resolveConversation(db,account,id);if(!initial)throw new IntegrationError('RESOURCE_NOT_FOUND');let target:Conversation=initial;
  let merged=false;
  for(const external of new Set([target.externalId,...aliases])){
    const source=await findConversation(db,account,external);
    if(source&&source.id!==target.id){
      merged=true;
      // Only directly proven aliases may join a direct chat, never two groups.
      if(source.kind!=='direct'||target.kind!=='direct')throw new IntegrationError('PROVIDER_RESPONSE_INVALID');
      const useSource=!!source.name&&(source.nameRank??0)>(target.nameRank??0);
      const name=useSource?source.name:target.name;
      const rank=useSource?source.nameRank??0:target.nameRank??0;
      await db.updateTable('conversations').set({merged_into:target.id}).where('account_id','=',account).where(eb=>eb.or([eb('id','=',source.id),eb('merged_into','=',source.id)])).execute();
      await db.updateTable('conversation_aliases').set({conversation_id:target.id}).where('account_id','=',account).where('conversation_id','=',source.id).execute();
      await db.updateTable('conversations').set({name,name_rank:rank,activity_at:source.activityAt>target.activityAt?source.activityAt:target.activityAt}).where('account_id','=',account).where('id','=',target.id).execute();
      target=(await resolveConversation(db,account,target.id))!;
    }
    await db.insertInto('conversation_aliases').values({account_id:account,external_id:external,conversation_id:target.id}).onConflict(oc=>oc.columns(['account_id','external_id']).doUpdateSet({conversation_id:target.id})).execute();
  }
  if(merged){
    const rows=await db.selectFrom('messages').selectAll().where('account_id','=',account).where('conversation_id','in',conversationMembers(db,account,target.id))
      .orderBy(sql`revoked_at IS NOT NULL`,'desc').orderBy('edited_at','desc').orderBy('ingested_at','desc').orderBy('id','desc').execute();
    const groups=new Map<string,typeof rows>();for(const row of rows){const copies=groups.get(row.external_id)??[];copies.push(row);groups.set(row.external_id,copies);}
    for(const copies of groups.values())if(copies.length>1){
      const winner=copies[0],ids=copies.map(m=>m.id),base=copies.find(m=>m.sent_at!==null);
      await db.updateTable('messages').set({sent_at:winner.sent_at??base?.sent_at??null,direction:winner.direction??base?.direction??null,participant:winner.participant??base?.participant??null}).where('account_id','=',account).where('id','=',winner.id).execute();
      if(winner.revoked_at){
        await db.updateTable('messages').set({body:null,content_state:'revoked',revoked_at:winner.revoked_at}).where('account_id','=',account).where('id','in',ids).execute();
        await db.updateTable('media_assets').set({status:'revoked'}).where('account_id','=',account).where('message_id','in',ids).where('cache_key','is',null).execute();
        await db.updateTable('incoming_events').set({payload:null}).where('account_id','=',account).where('message_id','in',ids).where('status','in',['processed','ignored']).execute();
      }
      const seen=await db.selectFrom('local_read_states').select('seen_at').where('account_id','=',account).where('message_id','in',ids).orderBy('seen_at').executeTakeFirst();
      if(seen)for(const messageId of ids)await db.insertInto('local_read_states').values({account_id:account,message_id:messageId,seen_at:seen.seen_at}).onConflict(oc=>oc.doNothing()).execute();
      for(const type of ['read','played']){
        const attempts=await db.selectFrom('receipt_attempts').selectAll().where('account_id','=',account).where('message_id','in',ids).where('type','=',type).execute();
        const known=attempts.find(x=>x.status==='confirmed')??attempts.find(x=>['sending','unknown'].includes(x.status));
        if(known){const status=known.status==='sending'?'unknown':known.status;for(const messageId of ids)await db.insertInto('receipt_attempts').values({account_id:account,message_id:messageId,type,command_id:known.command_id,status}).onConflict(oc=>oc.columns(['account_id','message_id','type']).doUpdateSet({status,command_id:known.command_id})).execute();}
      }
    }
  }
  return target;
}
export async function findMessageById(db:Kysely<Database>,account:string,id:string){
  const row=await db.selectFrom('messages').selectAll().where('account_id','=',account).where('id','=',id).executeTakeFirst();if(!row)return;
  const c=await resolveConversation(db,account,row.conversation_id);if(!c)return;
  return db.selectFrom('messages').selectAll().where('account_id','=',account).where('conversation_id','in',conversationMembers(db,account,c.id)).where('external_id','=',row.external_id)
    .orderBy(sql`revoked_at IS NOT NULL`,'desc').orderBy('edited_at','desc').orderBy('ingested_at','desc').orderBy('id','desc').executeTakeFirst();
}
export async function conversationMessages(db:Kysely<Database>,account:string,id:string,limit:number,after?:[string,string]){
  const c=await resolveConversation(db,account,id);if(!c)return [];
  let q=db.with('ranked',qb=>qb.selectFrom('messages').selectAll().select(sql<number>`row_number() OVER (PARTITION BY external_id ORDER BY revoked_at IS NOT NULL DESC,edited_at DESC,ingested_at DESC,id DESC)`.as('_rank'))
    .where('account_id','=',account).where('conversation_id','in',conversationMembers(db,account,c.id)))
    .selectFrom('ranked as r').selectAll('r').where('r._rank','=',1).where('r.sent_at','is not',null).where('r.content_state','!=','pending')
    .where(eb=>eb.or([eb('r.type','not in',['reaction','comment']),eb('r.reply_to','is',null),eb.not(eb.exists(
      eb.selectFrom('messages as original').select('original.id').where('original.account_id','=',account)
        .where('original.conversation_id','in',conversationMembers(db,account,c.id)).where('original.type','not in',['reaction','comment'])
        .where('original.sent_at','is not',null).where('original.content_state','!=','pending')
        .where(target=>target.or([target('original.external_id','=',target.ref('r.reply_to')),target('original.id','=',target.ref('r.reply_to')),
          target.exists(target.selectFrom('message_aliases as alias').select('alias.message_id').where('alias.account_id','=',account).whereRef('alias.message_id','=','original.id').whereRef('alias.alias','=','r.reply_to'))]))
    ))]));
  if(after)q=q.where(eb=>eb.or([eb('r.sent_at','<',after[0]),eb.and([eb('r.sent_at','=',after[0]),eb('r.id','<',after[1])])]));
  return q.orderBy('r.sent_at','desc').orderBy('r.id','desc').limit(limit).execute();
}
export async function conversationAddons(db:Kysely<Database>,account:string,id:string,type:'reaction'|'comment'){
  const c=await resolveConversation(db,account,id);if(!c)return [];
  return db.with('ranked_reactions',qb=>qb.selectFrom('messages').selectAll()
    .select(sql<number>`row_number() OVER (PARTITION BY external_id ORDER BY revoked_at IS NOT NULL DESC,edited_at DESC,ingested_at DESC,id DESC)`.as('_rank'))
    .where('account_id','=',account).where('conversation_id','in',conversationMembers(db,account,c.id)).where('type','=',type))
    .selectFrom('ranked_reactions').selectAll().where('_rank','=',1).where('sent_at','is not',null).where('content_state','!=','pending')
    .orderBy('sent_at','asc').orderBy('ingested_at','asc').orderBy('id','asc').execute();
}
