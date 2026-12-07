import type {Connection} from '../persistence/database.js';
import type {Config} from '../config.js';
import {integrationStore} from './store.js';
import {WahaGateway} from './gateway.js';
import {normalizeMessage,eventTime} from './normalize.js';
import {record,requireManaged,IntegrationError} from './model.js';

/** Caller holds the exclusive local database lock; remote requests are GET only. */
export async function repairParticipants(connection:Connection,config:Config){
  if(!config.integration.enabled)throw new IntegrationError('INTEGRATION_DISABLED');
  const store=integrationStore(connection.db),gateway=new WahaGateway(config.integration);
  const result={accounts:0,namedEvents:0,participants:0,namesResolved:0,metadataBudgetUsed:0,unavailable:0};
  try{
    for(const a of await store.schedulerAccounts(config.integration.providerId)){
      requireManaged(a);result.accounts++;
      for(const payload of await store.identityInputs(a.id)){
        try{
          const e=record(JSON.parse(payload));if(e.session!==a.externalSessionId)continue;
          const m=normalizeMessage(e.payload);if(m.conversationKind!=='group'||!m.participant||!m.participantName||m.direction!=='incoming')continue;
          const at=m.sentAt??eventTime(e.timestamp);
          await store.run(tx=>tx.putParticipantName(a.id,[m.participant!,...m.participantAliases??[]],m.participantName!,10,at));result.namedEvents++;
        }catch{result.unavailable++;}
      }
      let budget=60;const now=new Date().toISOString();
      for(const id of await store.groupParticipants(a.id)){
        result.participants++;
        if(await store.participantName(a.id,id)){result.namesResolved++;continue;}
        const cost=id.endsWith('@lid')?2:1;if(cost>budget)continue;budget-=cost;result.metadataBudgetUsed+=cost;
        try{
          const info=await gateway.getConversationInfo(a,{id:'participant-lookup',accountId:a.id,externalId:id,kind:'direct',name:null,activityAt:now,createdAt:now});
          if(info.name){await store.run(tx=>tx.putParticipantName(a.id,[id,...info.aliases],info.name!,info.nameRank??10,now));result.namesResolved++;}
        }catch{result.unavailable++;}
      }
    }
    return result;
  }finally{gateway.close();}
}
