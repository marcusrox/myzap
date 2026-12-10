import { randomUUID } from 'node:crypto';
import { type IntegrationStore } from './store.js';
import { record, type Message, type RemoteMessage } from './model.js';
import { normalizeMessage, eventTime } from './normalize.js';

export interface Envelope {id?:string;event:string;session:string;timestamp:number;payload:Record<string,unknown>}
export const handledEvents=new Set(['message','message.any','message.edited','message.revoked','message.ack','session.status']);
export class MessageProjectionService {
  async apply(store:IntegrationStore,accountId:string,m:RemoteMessage,now:string,kind='message',at=now):Promise<Message>{
    if((kind==='message'||kind==='message.any')&&m.participant&&m.participantName&&m.direction==='incoming')await store.putParticipantName(accountId,[m.participant,...m.participantAliases??[]],m.participantName,10,m.sentAt??at);
    const statusOnly=!['message','message.any'].includes(kind),prior=statusOnly?await store.conversation(accountId,m.chatId):undefined;
    let conversation=await store.putConversation({id:randomUUID(),accountId,externalId:m.chatId,kind:m.conversationKind??(m.chatId.endsWith('@g.us')?'group':'direct'),name:m.chatName??null,nameRank:m.chatName?(m.chatNameRank??10):0,activityAt:statusOnly&&prior?prior.activityAt:m.sentAt??now,createdAt:now});
    if(m.chatAliases?.length)conversation=await store.bindConversationAliases(accountId,conversation.id,m.chatAliases);
    let old=await store.message(accountId,conversation.id,m.externalId);
    for(const alias of m.aliases){const other=await store.message(accountId,conversation.id,alias);if(other){if(old&&old.id!==other.id)throw new Error('Message identity conflict');old=other;}}
    const base:Message=old??{id:randomUUID(),accountId,conversationId:conversation.id,externalId:m.externalId,direction:null,participant:null,type:'unsupported',contentState:'pending',body:null,sentAt:null,ingestedAt:now,editedAt:null,revokedAt:null,ack:null,ackError:false,replyTo:null};
    const next={...base};
    if(kind==='message.revoked'){
      next.revokedAt=base.revokedAt&&base.revokedAt>at?base.revokedAt:at;next.body=null;next.contentState='revoked';
    }else if(kind==='message.edited'){
      if(!next.revokedAt&&(!base.editedAt||at>base.editedAt)){next.editedAt=at;next.body=m.body;}
    }else if(kind!=='message.ack'){
      next.direction=base.direction??m.direction;next.participant=base.participant??m.participant;next.sentAt=base.sentAt??m.sentAt;
      next.replyTo=base.replyTo??m.replyTo;
      if(!base.revokedAt){next.type=m.type;next.contentState=m.unsupported?'unsupported':m.contentUnavailable&&base.body===null?'unavailable':'available';if(!base.editedAt)next.body=base.body??m.body;}
    }
    if(m.ack!==null&&!(m.chatId.endsWith('@g.us')&&kind==='message.ack'&&m.participant)){
      if(m.ack<0)next.ackError=(next.ack??0)<1;else{next.ack=Math.max(next.ack??0,m.ack);if(next.ack>=1)next.ackError=false;}
    }
    await store.putMessage(next,m.aliases);
    const asset=await store.messageMedia(accountId,next.id);
    if(next.revokedAt){await store.revokeMedia(accountId,next.id);}
    else if(m.mimeType&&!m.unsupported&&!asset)await store.putMedia({id:randomUUID(),accountId,messageId:next.id,mimeType:m.mimeType,size:null,cacheKey:null,cachedAt:null,expiresAt:null,status:'missing'});
    return next;
  }
  async event(store:IntegrationStore,accountId:string,e:Envelope,now:string,recovered?:RemoteMessage):Promise<Message|null>{
    if(e.event==='session.status')return null;
    const p=record(e.payload);
    const target=e.event==='message.edited'?p.editedMessageId:e.event==='message.revoked'?(p.revokedMessageId??p.messageId):undefined;
    const remote=recovered??normalizeMessage(p,typeof target==='string'?target:undefined);
    if(remote.conversationKind==='unsupported')return null;
    return this.apply(store,accountId,remote,now,e.event,eventTime(e.timestamp));
  }
}
