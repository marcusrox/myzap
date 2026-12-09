import type {Connection} from '../persistence/database.js';
import {integrationStore} from './store.js';
import {normalizeMessage} from './normalize.js';
import {record,requireManaged} from './model.js';

/** Reclassify existing local messages only. Caller holds the exclusive DB lock. */
export async function repairMessageKinds(connection:Connection){
  const store=integrationStore(connection.db),result={examined:0,reactions:0,comments:0,albums:0,linked:0};
  const events=await connection.db.selectFrom('incoming_events').innerJoin('messages','messages.id','incoming_events.message_id')
    .select(['incoming_events.account_id','incoming_events.payload','messages.id'])
    .whereRef('messages.account_id','=','incoming_events.account_id').where('messages.content_state','=','unsupported')
    .where('incoming_events.event_type','in',['message','message.any']).where('incoming_events.payload','is not',null)
    .where('incoming_events.status','=','processed').orderBy('incoming_events.received_at','desc').execute();
  for(const e of events){
    const a=await store.account(e.account_id);if(!a||a.managementMode!=='myzap')continue;requireManaged(a);
    let remote;try{const envelope=record(JSON.parse(e.payload!));if(envelope.session!==a.externalSessionId)continue;remote=normalizeMessage(envelope.payload);}catch{continue;}
    result.examined++;if(!['reaction','comment','album'].includes(remote.type)||remote.unsupported)continue;
    await store.run(async tx=>{
      const m=await tx.messageById(a.id,e.id);if(!m||m.revokedAt||m.contentState!=='unsupported'||m.externalId!==remote.externalId)return;
      const chat=await tx.conversation(a.id,remote.chatId),current=await tx.conversationById(a.id,m.conversationId);if(!chat||chat.id!==current?.id)return;
      const replyTo=m.replyTo??remote.replyTo;
      const body=m.editedAt?m.body:m.body??remote.body;
      await tx.putMessage({...m,type:remote.type,body,replyTo,contentState:remote.contentUnavailable&&body===null?'unavailable':'available'},[]);
      if(remote.type==='reaction')result.reactions++;else if(remote.type==='comment')result.comments++;else result.albums++;
      if(replyTo&&await tx.message(a.id,m.conversationId,replyTo))result.linked++;
    });
  }
  return result;
}
