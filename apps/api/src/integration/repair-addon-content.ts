import type {Connection} from '../persistence/database.js';
import type {Config} from '../config.js';
import {integrationStore} from './store.js';
import {WahaGateway} from './gateway.js';
import {normalizeMessage} from './normalize.js';
import {record,requireManaged,type Gateway} from './model.js';
import {recoverMessage} from './message-recovery.js';

/** Local repair under exclusive DB lock; only GET requests to the provider. */
export async function repairAddonContent(connection:Connection,config:Config,gateway:Gateway=new WahaGateway(config.integration)){
  const store=integrationStore(connection.db),result={examined:0,reactions:0,comments:0,unavailable:0};
  try{
    const events=await connection.db.selectFrom('incoming_events').innerJoin('messages','messages.id','incoming_events.message_id')
      .select(['incoming_events.account_id','incoming_events.payload','messages.id'])
      .whereRef('messages.account_id','=','incoming_events.account_id').where('messages.content_state','=','unavailable')
      .where('messages.type','in',['reaction','comment']).where('incoming_events.status','=','processed')
      .where('incoming_events.event_type','in',['message','message.any']).where('incoming_events.payload','is not',null)
      .orderBy('incoming_events.received_at','desc').limit(500).execute();
    const visited=new Set<string>(),verified=new Set<string>();
    for(const e of events){
      if(visited.has(e.id))continue;visited.add(e.id);
      const a=await store.account(e.account_id);if(!a||a.managementMode!=='myzap'||a.providerId!==config.integration.providerId)continue;requireManaged(a);
      if(!verified.has(a.id)){
        const remote=await gateway.getSession(a);
        if(!remote||remote.name!==a.externalSessionId||remote.metadata['myzap.accountId']!==a.id||remote.metadata['myzap.creationOperationId']!==a.creationOperationId)throw new Error('Session correlation failed');
        verified.add(a.id);
      }
      let remote;try{const envelope=record(JSON.parse(e.payload!));if(envelope.session!==a.externalSessionId)continue;remote=normalizeMessage(envelope.payload);}catch{continue;}
      const prior=await store.messageById(a.id,e.id),chat=await store.conversation(a.id,remote.chatId),current=prior?await store.conversationById(a.id,prior.conversationId):undefined;
      if(!prior||prior.revokedAt||prior.editedAt||prior.body!==null||prior.externalId!==remote.externalId||!chat||chat.id!==current?.id)continue;
      result.examined++;const decoded=await recoverMessage(store,gateway,a,remote);
      if(decoded.contentUnavailable||decoded.body===null){result.unavailable++;continue;}
      await store.run(async tx=>{
        const latest=await tx.messageById(a.id,e.id);
        if(!latest||latest.revokedAt||latest.editedAt||latest.body!==null||latest.contentState!=='unavailable')return;
        await tx.putMessage({...latest,body:decoded.body,contentState:'available'},[]);
        if(decoded.type==='reaction')result.reactions++;else result.comments++;
      });
    }
    return result;
  }finally{gateway.close?.();}
}
