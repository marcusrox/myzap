import {randomUUID} from 'node:crypto';
import type {Connection} from '../persistence/database.js';
import type {Config} from '../config.js';
import {integrationStore} from './store.js';
import {WahaGateway} from './gateway.js';
import {normalizeMessage} from './normalize.js';
import {record,requireManaged,IntegrationError} from './model.js';

/** Local administrative repair; caller holds the exclusive database lock. */
export async function repairConversations(connection:Connection,config:Config){
  if(!config.integration.enabled)throw new IntegrationError('INTEGRATION_DISABLED');
  const store=integrationStore(connection.db),gateway=new WahaGateway(config.integration);
  const summary={accounts:0,metadataInputs:0,metadataRequests:0,namesResolved:0,unavailable:0};
  try{
    for(const a of await store.schedulerAccounts(config.integration.providerId)){
      requireManaged(a);summary.accounts++;
      for(const payload of await store.identityInputs(a.id)){
        let m;
        try{const envelope=record(JSON.parse(payload));if(envelope.session!==a.externalSessionId)continue;m=normalizeMessage(envelope.payload);}catch{continue;}
        if(m.conversationKind==='unsupported')continue;
        await store.run(async tx=>{
          let prior=await tx.conversation(a.id,m.chatId);
          if(!prior)for(const alias of m.chatAliases??[]){prior=await tx.conversation(a.id,alias);if(prior)break;}
          if(!prior)return;
          const c=await tx.putConversation({id:randomUUID(),accountId:a.id,externalId:m.chatId,name:m.chatName??null,nameRank:m.chatName?(m.chatNameRank??10):0,kind:prior.kind,activityAt:prior.activityAt,createdAt:prior.createdAt});
          await tx.bindConversationAliases(a.id,c.id,m.chatAliases??[]);summary.metadataInputs++;
        });
      }
      let budget=60;
      for(const c of await store.pendingConversationNames(a.id,50,'9999-01-01T00:00:00.000Z')){
        const cost=c.externalId.endsWith('@lid')?2:1;if(cost>budget)break;budget-=cost;summary.metadataRequests+=cost;
        try{
          const info=await gateway.getConversationInfo(a,c);
          await store.run(async tx=>{const current=await tx.putConversation({...c,name:info.name,nameRank:info.nameRank??90});const root=await tx.bindConversationAliases(a.id,current.id,info.aliases);await tx.markConversationNameChecked(a.id,root.id,new Date().toISOString());});
          if(info.name)summary.namesResolved++;
        }catch{summary.unavailable++;}
      }
    }
    return summary;
  }finally{gateway.close();}
}
