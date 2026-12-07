import { IntegrationError, record, type RemoteConversation, type RemoteMessage } from './model.js';
export function eventTime(value:unknown):string {
  if(typeof value!=='number'||!Number.isFinite(value)||Math.abs(value)>8640000000000000)throw new IntegrationError('INVALID_EVENT');
  return new Date(value).toISOString();
}
function messageTime(p:Record<string,unknown>,info:Record<string,unknown>):string|null {
  if(typeof p.timestamp==='number')return eventTime(p.timestamp*1000);
  if(typeof info.Timestamp==='string'&&Number.isFinite(Date.parse(info.Timestamp)))return new Date(info.Timestamp).toISOString();
  return null;
}
export function canonicalId(id:string):string {
  const match=/^(?:true|false)_[^_]+@[^_]+_([^_]+)(?:_.*)?$/.exec(id);
  return match?match[1]:id;
}
export function normalizeConversation(value:unknown,now:string):RemoteConversation {
  const p=record(value);if(typeof p.id!=='string'||!p.id)throw new IntegrationError('PROVIDER_RESPONSE_INVALID');
  let at=now;
  if(typeof p.conversationTimestamp==='number')at=eventTime(p.conversationTimestamp*1000);
  return {externalId:p.id,name:typeof p.name==='string'?p.name:null,kind:p.id.endsWith('@g.us')?'group':'direct',activityAt:at};
}
export function normalizeMessage(value:unknown,target?:string):RemoteMessage {
  const p=record(value),raw=record(p._data),info=record(raw.Info);
  const original=target??(typeof p.id==='string'?p.id:typeof info.ID==='string'?info.ID:'');
  const id=canonicalId(original);if(!id)throw new IntegrationError('PROVIDER_RESPONSE_INVALID');
  const fromMe=typeof p.fromMe==='boolean'?p.fromMe:typeof info.IsFromMe==='boolean'?info.IsFromMe:null;
  const serialized=/^(?:true|false)_([^_]+@[^_]+)_/.exec(original);
  const chatId=typeof p.chatId==='string'?p.chatId:typeof info.Chat==='string'?info.Chat:serialized?.[1]??(typeof (fromMe?p.to:p.from)==='string'?(fromMe?p.to:p.from) as string:'');
  if(!chatId)throw new IntegrationError('PROVIDER_RESPONSE_INVALID');
  let message=record(raw.Message);
  for(let i=0;i<3;i++){
    const ephemeral=record(record(message.ephemeralMessage).message);
    if(Object.keys(ephemeral).length)message=ephemeral;else break;
  }
  const media=record(p.media);
  const isViewOnce=!!(raw.IsViewOnce||raw.IsViewOnceV2||message.viewOnceMessage||message.viewOnceMessageV2);
  const mediaKinds=['audioMessage','imageMessage','videoMessage','documentMessage','stickerMessage'];
  const mediaKind=mediaKinds.find(k=>Object.keys(record(message[k])).length>0);
  const mime=typeof media.mimetype==='string'?media.mimetype:typeof record(message[mediaKind??'']).mimetype==='string'?record(message[mediaKind??'']).mimetype as string:null;
  const text=typeof p.body==='string'?p.body:typeof message.conversation==='string'?message.conversation:typeof record(message.extendedTextMessage).text==='string'?record(message.extendedTextMessage).text as string:null;
  const aliases=[original,id];
  if(!target&&typeof info.ID==='string'&&canonicalId(info.ID)===id)aliases.push(info.ID);
  return {externalId:id,aliases,chatId,direction:fromMe===null?null:fromMe?'outgoing':'incoming',
    participant:typeof p.participant==='string'?p.participant:typeof info.Sender==='string'&&chatId.endsWith('@g.us')?info.Sender:null,
    type:isViewOnce?'unsupported':mime?.startsWith('audio/')?'audio':mime?.startsWith('image/')?'image':mime?'document':text!==null?'text':'unsupported',
    body:isViewOnce?null:text,sentAt:messageTime(p,info),replyTo:typeof record(p.replyTo).id==='string'?canonicalId(record(p.replyTo).id as string):null,
    mimeType:isViewOnce?null:mime,ack:typeof p.ack==='number'?p.ack:null,unsupported:isViewOnce||(!mime&&text===null)};
}
// Preserve projection inputs, never persist transient pairing challenges or credentials.
export function sanitize(value:unknown,depth=0):unknown {
  if(depth>25)return null;
  if(Array.isArray(value))return value.map(v=>sanitize(v,depth+1));
  if(value&&typeof value==='object')return Object.fromEntries(Object.entries(record(value))
    .filter(([k])=>!/(?:qr|challenge|pairing|phoneNumber|api[-_]?key|hmac|secret|password|authorization|cookie|^code$)/i.test(k))
    .map(([k,v])=>[k,sanitize(v,depth+1)]));
  return value;
}
