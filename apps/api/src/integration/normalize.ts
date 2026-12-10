import { IntegrationError, record, type RemoteConversation, type RemoteMessage } from './model.js';
import {encryptedAddon} from './addon-crypto.js';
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
export const canonicalChatId=(id:string)=>id.replace(/@s\.whatsapp\.net$/,'@c.us');
export const chatKind=(id:string)=>/@(?:newsletter|broadcast)$/.test(id)?'unsupported':id.endsWith('@g.us')?'group':'direct';
export function normalizeConversation(value:unknown,now:string):RemoteConversation {
  const p=record(value);if(typeof p.id!=='string'||!p.id)throw new IntegrationError('PROVIDER_RESPONSE_INVALID');
  let at=now;
  if(typeof p.conversationTimestamp==='number')at=eventTime(p.conversationTimestamp*1000);
  const id=canonicalChatId(p.id),name=typeof p.name==='string'&&p.name.trim()?p.name.trim():null;
  return {externalId:id,name,nameRank:name?100:0,kind:chatKind(id),activityAt:at,aliases:id===p.id?[]:[p.id]};
}
export function normalizeMessage(value:unknown,target?:string):RemoteMessage {
  const p=record(value),raw=record(p._data),info=record(raw.Info);
  const original=target??(typeof p.id==='string'?p.id:typeof info.ID==='string'?info.ID:'');
  const id=canonicalId(original);if(!id)throw new IntegrationError('PROVIDER_RESPONSE_INVALID');
  const fromMe=typeof p.fromMe==='boolean'?p.fromMe:typeof info.IsFromMe==='boolean'?info.IsFromMe:null;
  const serialized=/^(?:true|false)_([^_]+@[^_]+)_/.exec(original);
  const rawChatId=typeof p.chatId==='string'?p.chatId:typeof info.Chat==='string'?info.Chat:serialized?.[1]??(typeof (fromMe?p.to:p.from)==='string'?(fromMe?p.to:p.from) as string:'');
  let chatId=canonicalChatId(rawChatId);const chatAliases=[rawChatId,chatId];
  const alt=fromMe===true?info.RecipientAlt:fromMe===false?info.SenderAlt:null;
  if(chatKind(chatId)==='direct'&&info.IsGroup!==true&&typeof alt==='string'){
    const alternative=canonicalChatId(alt);
    if(chatId.endsWith('@lid')&&alternative.endsWith('@c.us')||chatId.endsWith('@c.us')&&alternative.endsWith('@lid')){
      chatAliases.push(alternative);if(alternative.endsWith('@c.us'))chatId=alternative;
    }
  }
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
  const hasReaction=!!(message.reactionMessage||message.encReactionMessage),hasComment=!!(message.commentMessage||message.encCommentMessage);
  const album=record(message.albumMessage),hasAlbum=Object.keys(album).length>0;
  const count=(value:unknown)=>typeof value==='number'&&Number.isSafeInteger(value)&&value>0&&value<=1024?value:0;
  const images=count(album.expectedImageCount),videos=count(album.expectedVideoCount);
  const albumBody='Álbum'+(images||videos?' · '+[images?`${images} ${images===1?'foto':'fotos'}`:'',videos?`${videos} ${videos===1?'vídeo':'vídeos'}`:''].filter(Boolean).join(' e '):' de mídia');
  const addon=record(message.reactionMessage??message.encReactionMessage??message.commentMessage??message.encCommentMessage);
  const targetKey=record(addon.targetMessageKey??addon.key),targetId=targetKey.ID??targetKey.id;
  const targetChat=targetKey.remoteJID??targetKey.remoteJid;
  const targetInChat=typeof targetChat!=='string'||[chatId,...chatAliases].includes(canonicalChatId(targetChat));
  const addonTarget=(hasReaction||hasComment)&&targetInChat&&typeof targetId==='string'&&targetId&&canonicalId(targetId)!==id?canonicalId(targetId):null;
  const comment=record(addon.message),commentText=typeof comment.conversation==='string'?comment.conversation:typeof record(comment.extendedTextMessage).text==='string'?record(comment.extendedTextMessage).text as string:null;
  // Ciphertext is never interpreted as an emoji or comment body.
  const addonBody=hasReaction&&message.reactionMessage?typeof addon.text==='string'?addon.text:null:hasComment&&message.commentMessage?text??commentText:null;
  const aliases=[original,id];
  if(!target&&typeof info.ID==='string'&&canonicalId(info.ID)===id)aliases.push(info.ID);
  const participant=typeof p.participant==='string'?canonicalChatId(p.participant):typeof info.Sender==='string'&&chatId.endsWith('@g.us')?canonicalChatId(info.Sender):null;
  const participantAliases:string[]=[];
  // SenderAlt describes the sender, never the group or a mentioned participant.
  if(participant&&typeof info.Sender==='string'&&canonicalChatId(info.Sender)===participant&&typeof info.SenderAlt==='string'){
    const alternate=canonicalChatId(info.SenderAlt);
    if(participant.endsWith('@lid')&&alternate.endsWith('@c.us')||participant.endsWith('@c.us')&&alternate.endsWith('@lid'))participantAliases.push(alternate);
  }
  const participantName=chatId.endsWith('@g.us')&&fromMe===false&&participant&&typeof info.Sender==='string'&&canonicalChatId(info.Sender)===participant&&typeof info.PushName==='string'&&info.PushName.trim()?info.PushName.trim():null;
  // GOWS may provide a business name only on received messages, with an empty PushName.
  const business=record(record(info.VerifiedName).Details).verifiedName;
  const businessName=typeof business==='string'&&business.trim()?business.trim():null;
  const pushName=typeof info.PushName==='string'&&info.PushName.trim()?info.PushName.trim():null;
  const chatName=fromMe===false&&chatKind(chatId)==='direct'?(businessName??pushName):null;
  return {externalId:id,aliases,chatId,chatAliases:[...new Set(chatAliases)],chatName,chatNameRank:chatName?(businessName?80:10):0,conversationKind:p.isGroupStatus===true?'unsupported':chatKind(chatId),direction:fromMe===null?null:fromMe?'outgoing':'incoming',
    participant,participantName,participantAliases,
    type:isViewOnce?'unsupported':hasReaction?'reaction':hasComment?'comment':hasAlbum?'album':mime?.startsWith('audio/')?'audio':mime?.startsWith('image/')?'image':mime?'document':text!==null?'text':'unsupported',
    body:isViewOnce?null:hasReaction||hasComment?addonBody:hasAlbum?albumBody:text,sentAt:messageTime(p,info),replyTo:isViewOnce?null:hasReaction||hasComment?addonTarget:typeof record(p.replyTo).id==='string'?canonicalId(record(p.replyTo).id as string):null,
    mimeType:isViewOnce||hasAlbum?null:mime,ack:typeof p.ack==='number'?p.ack:null,unsupported:isViewOnce||(!hasReaction&&!hasComment&&!hasAlbum&&!mime&&text===null),contentUnavailable:!isViewOnce&&(hasReaction||hasComment)&&addonBody===null,
    encryptedAddon:!isViewOnce&&addonTarget&&(message.encReactionMessage||message.encCommentMessage)?encryptedAddon(addon,info):undefined};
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
