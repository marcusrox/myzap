import type {Gateway,ManagedAccount,RemoteMessage} from './model.js';
import type {IntegrationStore} from './store.js';

/** Best effort: missing original, key or provider never blocks event ingestion. */
export async function recoverMessage(store:IntegrationStore,gateway:Gateway,a:ManagedAccount,m:RemoteMessage):Promise<RemoteMessage>{
  if(!gateway.recoverMessage||!m.encryptedAddon||!m.replyTo||!m.contentUnavailable)return m;
  const chat=await store.conversation(a.id,m.chatId);
  if(chat){
    const prior=await store.message(a.id,chat.id,m.externalId);
    if(prior?.revokedAt||prior?.editedAt)return m;
    if(prior?.body!==null&&prior?.body!==undefined)return {...m,body:prior.body,contentUnavailable:false,encryptedAddon:undefined};
    if((await store.message(a.id,chat.id,m.replyTo))?.revokedAt)return m;
  }
  try{return await gateway.recoverMessage(a,m);}catch{return m;}
}
