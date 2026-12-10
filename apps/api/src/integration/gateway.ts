import type { Config } from '../config.js';
import { IntegrationError, record, requireManaged, type Gateway, type ManagedAccount, type RemoteSession, type SessionConfiguration, type QrChallenge } from './model.js';
import { normalizeConversation, normalizeMessage,canonicalChatId } from './normalize.js';
import type { Conversation } from './model.js';
import type {RemoteMessage} from './model.js';
import {recoverAddon} from './addon-crypto.js';
export type HttpTransport=(url:string,init:RequestInit)=>Promise<Response>;
const enc=encodeURIComponent;
export function validateAvatarUrl(base:string,value:string):URL {
  let u:URL;try{u=new URL(value);}catch{throw new IntegrationError('PROVIDER_RESPONSE_INVALID');}
  if(u.origin===base)return validateMediaUrl(base,value);
  if(u.protocol!=='https:'||u.port||u.username||u.password||u.hash||
    !['whatsapp.net','fbcdn.net'].some(domain=>u.hostname.endsWith('.'+domain)))throw new IntegrationError('PROVIDER_RESPONSE_INVALID');
  return u;
}
export function avatarMime(bytes:Buffer):string {
  if(bytes.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10])))return 'image/png';
  if(bytes[0]===255&&bytes[1]===216&&bytes[2]===255)return 'image/jpeg';
  if(bytes.toString('ascii',0,4)==='RIFF'&&bytes.toString('ascii',8,12)==='WEBP')return 'image/webp';
  throw new IntegrationError('MEDIA_UNSUPPORTED');
}
export function validateMediaUrl(base:string,value:string):URL {
  let u:URL;try{u=new URL(value);}catch{throw new IntegrationError('PROVIDER_RESPONSE_INVALID');}
  let decoded:string;try{decoded=decodeURIComponent(u.pathname);}catch{throw new IntegrationError('PROVIDER_RESPONSE_INVALID');}
  if(u.origin!==base||u.protocol!=='https:'||u.username||u.password||u.search||u.hash||
    !/^\/api\/files\/[A-Za-z0-9_.@%/-]+$/.test(u.pathname)||/%2f|%5c|%2e|\\|\.\./i.test(u.pathname)||/[\\%]/.test(decoded)||decoded.includes('..'))throw new IntegrationError('PROVIDER_RESPONSE_INVALID');
  return u;
}
export async function boundedBody(response:Response,max:number,signal?:AbortSignal):Promise<Buffer> {
  const length=response.headers.get('content-length');if(length&&(!/^\d+$/.test(length)||Number(length)>max))throw new IntegrationError('MEDIA_TOO_LARGE');
  const reader=response.body?.getReader();if(!reader)throw new IntegrationError('PROVIDER_RESPONSE_INVALID');
  const chunks:Buffer[]=[];let total=0;
  try{while(true){if(signal?.aborted)throw new IntegrationError('PROVIDER_TIMEOUT',true);
    let timer:ReturnType<typeof setTimeout>|undefined;
    const part=await Promise.race([reader.read(),new Promise<never>((_,reject)=>{timer=setTimeout(()=>reject(new IntegrationError('PROVIDER_TIMEOUT',true)),10000);})]).finally(()=>clearTimeout(timer));
    if(part.done)break;total+=part.value.length;if(total>max)throw new IntegrationError('MEDIA_TOO_LARGE');chunks.push(Buffer.from(part.value));
  }}catch(error){await reader.cancel().catch(()=>{});throw error;}
  return Buffer.concat(chunks);
}
export class WahaGateway implements Gateway {
  private inflight=0;private waiters:(()=>void)[]=[];
  private abort=new AbortController();
  close(){this.abort.abort();}
  constructor(private config:Config['integration'],private transport:HttpTransport=(url,init)=>fetch(url,init)){}
  private authorize(a:ManagedAccount,control=false){
    requireManaged(a);if(!this.config.enabled)throw new IntegrationError('INTEGRATION_DISABLED');
    if(a.providerId!==this.config.providerId)throw new IntegrationError('UNMANAGED_ACCOUNT');
    if(control&&!this.config.provisioning)throw new IntegrationError('PROVISIONING_DISABLED');
  }
  private async request(path:string,method:'GET'|'POST',body?:unknown,max=1024*1024,signal?:AbortSignal):Promise<Buffer|null>{
    if(!path.startsWith('/api/')||path.includes('://'))throw new IntegrationError('PROVIDER_RESPONSE_INVALID');
    if(this.inflight>=2)await new Promise<void>(resolve=>this.waiters.push(resolve));else this.inflight++;
    try{
      if(!this.config.enabled)throw new IntegrationError('INTEGRATION_DISABLED');
      if(method==='POST'&&!this.config.provisioning)throw new IntegrationError('PROVISIONING_DISABLED');
      const timeout=AbortSignal.timeout(max>1024*1024?60000:10000);
      const combined=AbortSignal.any([timeout,this.abort.signal,...(signal?[signal]:[])]);
      const response=await this.transport(this.config.baseUrl+path,{method,headers:{'X-Api-Key':this.config.apiKey,Accept:'application/json',...(body===undefined?{}:{'Content-Type':'application/json'})},
        body:body===undefined?undefined:JSON.stringify(body),redirect:'error',signal:combined});
      if(response.status===404)return null;
      if(response.status===401||response.status===403)throw new IntegrationError('PROVIDER_UNAUTHORIZED');
      if(response.status===409)throw new IntegrationError('SESSION_CONFLICT');
      if(response.status===429){const raw=response.headers.get('retry-after');const seconds=raw&&/^\d+$/.test(raw)?Math.min(3600,Number(raw)):null;throw new IntegrationError('PROVIDER_UNAVAILABLE',true,seconds);}
      if(!response.ok)throw new IntegrationError(response.status>=500?'PROVIDER_UNAVAILABLE':'PROVIDER_RESPONSE_INVALID',response.status>=500);
      if(response.status===204)return Buffer.from('{}');
      return await boundedBody(response,max,combined);
    }catch(error){
      if(error instanceof IntegrationError)throw error;
      throw new IntegrationError('PROVIDER_TIMEOUT',true);
    }finally{const wake=this.waiters.shift();if(wake)wake();else this.inflight--;}
  }
  private async json(path:string,method:'GET'|'POST',body?:unknown):Promise<unknown>{
    const bytes=await this.request(path,method,body);if(!bytes)return null;
    try{return JSON.parse(bytes.toString('utf8'));}catch{throw new IntegrationError('PROVIDER_RESPONSE_INVALID');}
  }
  async getSession(a:ManagedAccount):Promise<RemoteSession|null>{
    this.authorize(a);const value=await this.json('/api/sessions/'+enc(a.externalSessionId),'GET');if(value===null)return null;
    const p=record(value);if(p.name!==a.externalSessionId||typeof p.status!=='string')throw new IntegrationError('PROVIDER_RESPONSE_INVALID');
    return {name:p.name as string,status:p.status,metadata:record(record(p.config).metadata),pairingCode:this.config.pairingCodeEnabled};
  }
  async createReservedSession(a:ManagedAccount,c:SessionConfiguration){
    this.authorize(a,true);
    if(c.name!==a.externalSessionId||c.start!==false||c.config.metadata['myzap.accountId']!==a.id||c.config.metadata['myzap.creationOperationId']!==a.creationOperationId)throw new IntegrationError('UNMANAGED_ACCOUNT');
    await this.json('/api/sessions','POST',c);
  }
  async startManagedSession(a:ManagedAccount){this.authorize(a,true);if(a.remoteStatus!=='STOPPED')throw new IntegrationError('CONNECTION_NOT_READY');await this.json('/api/sessions/'+enc(a.externalSessionId)+'/start','POST',{});}
  async restartManagedSession(a:ManagedAccount){this.authorize(a,true);if(a.remoteStatus!=='FAILED')throw new IntegrationError('CONNECTION_NOT_READY');await this.json('/api/sessions/'+enc(a.externalSessionId)+'/restart','POST',{});}
  async getQr(a:ManagedAccount):Promise<QrChallenge>{
    this.authorize(a);if(a.status!=='awaiting_link')throw new IntegrationError('CHALLENGE_NOT_READY');
    const p=record(await this.json('/api/'+enc(a.externalSessionId)+'/auth/qr','GET'));
    if(typeof p.data!=='string'||p.mimetype!=='image/png')throw new IntegrationError('CAPABILITY_UNSUPPORTED');
    const bytes=Buffer.from(p.data,'base64');if(bytes.length>256*1024||!bytes.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10])))throw new IntegrationError('PROVIDER_RESPONSE_INVALID');
    return {qr:{mimeType:'image/png',dataBase64:bytes.toString('base64')},expiresAt:null};
  }
  async requestPairingCode(a:ManagedAccount,phoneNumber:string){
    this.authorize(a,true);if(!this.config.pairingCodeEnabled)throw new IntegrationError('CAPABILITY_UNSUPPORTED');if(a.status!=='awaiting_link')throw new IntegrationError('CHALLENGE_NOT_READY');
    if(!/^\+[1-9][0-9]{7,14}$/.test(phoneNumber))throw new IntegrationError('INVALID_REQUEST');
    const p=record(await this.json('/api/'+enc(a.externalSessionId)+'/auth/request-code','POST',{phoneNumber:phoneNumber.slice(1)}));
    if(typeof p.code!=='string'||p.code.length>64)throw new IntegrationError('CAPABILITY_UNSUPPORTED');return {code:p.code,expiresAt:null};
  }
  async listConversations(a:ManagedAccount,offset:number,limit:number){
    this.authorize(a);const value=await this.json(`/api/${enc(a.externalSessionId)}/chats?limit=${limit}&offset=${offset}`,'GET');
    if(!Array.isArray(value))throw new IntegrationError('PROVIDER_RESPONSE_INVALID');return value.map(v=>normalizeConversation(v,new Date().toISOString()));
  }
  async getConversationInfo(a:ManagedAccount,c:Conversation){
    this.authorize(a);if(c.accountId!==a.id||!['group','direct'].includes(c.kind))throw new IntegrationError('RESOURCE_NOT_FOUND');
    let contactId=c.externalId;const aliases:string[]=[];
    if(c.kind==='direct'&&contactId.endsWith('@lid')){
      const mapping=record(await this.json(`/api/${enc(a.externalSessionId)}/lids/${enc(contactId)}`,'GET'));
      if(mapping.lid===contactId&&typeof mapping.pn==='string'&&mapping.pn.endsWith('@c.us')){contactId=mapping.pn;aliases.push(contactId);}
    }
    const p=record(await this.json(c.kind==='group'?`/api/${enc(a.externalSessionId)}/groups/${enc(c.externalId)}`:`/api/contacts?session=${enc(a.externalSessionId)}&contactId=${enc(contactId)}`,'GET'));
    if(c.kind==='group'){
      if(typeof p.JID==='string'&&p.JID!==c.externalId)throw new IntegrationError('PROVIDER_RESPONSE_INVALID');
      return {name:typeof p.Name==='string'&&p.Name.trim()?p.Name.trim():null,aliases:[],nameRank:100};
    }
    const returned=typeof p.id==='string'?canonicalChatId(p.id):contactId;
    const pair=c.externalId.endsWith('@lid')&&returned.endsWith('@c.us')||c.externalId.endsWith('@c.us')&&returned.endsWith('@lid');
    if(returned!==c.externalId&&!pair)throw new IntegrationError('PROVIDER_RESPONSE_INVALID');
    const saved=typeof p.name==='string'&&p.name.trim()?p.name.trim():null;
    return {name:saved??(typeof p.pushname==='string'&&p.pushname.trim()?p.pushname.trim():null),aliases:[...new Set([...aliases,...(pair?[returned]:[])])],nameRank:saved?90:10};
  }
  async listMessages(a:ManagedAccount,chatId:string,offset:number,limit:number){
    this.authorize(a);const value=await this.json(`/api/${enc(a.externalSessionId)}/chats/${enc(chatId)}/messages?limit=${limit}&offset=${offset}&downloadMedia=false`,'GET');
    if(!Array.isArray(value))throw new IntegrationError('PROVIDER_RESPONSE_INVALID');return value.map(v=>normalizeMessage({...record(v),chatId}));
  }
  async getConversationAvatar(a:ManagedAccount,c:Conversation){
    this.authorize(a);if(c.accountId!==a.id||!['group','direct'].includes(c.kind))throw new IntegrationError('RESOURCE_NOT_FOUND');
    let id=c.remoteExternalId??c.externalId;
    if(c.kind==='direct'&&id.endsWith('@lid')){
      const mapping=record(await this.json(`/api/${enc(a.externalSessionId)}/lids/${enc(id)}`,'GET'));
      if(mapping.lid===id&&typeof mapping.pn==='string'&&/^\d+@c\.us$/.test(mapping.pn))id=mapping.pn;
    }
    const metadata=record(await this.json(c.kind==='group'?`/api/${enc(a.externalSessionId)}/groups/${enc(id)}/picture?refresh=false`:
      `/api/contacts/profile-picture?session=${enc(a.externalSessionId)}&contactId=${enc(id)}&refresh=false`,'GET'));
    const value=c.kind==='group'?metadata.url:metadata.profilePictureURL;
    if(value===null||value===undefined||value==='')return null;
    if(typeof value!=='string')throw new IntegrationError('PROVIDER_RESPONSE_INVALID');
    const url=validateAvatarUrl(this.config.baseUrl,value);
    let bytes:Buffer;
    if(url.origin===this.config.baseUrl){
      const downloaded=await this.request(url.pathname,'GET',undefined,512*1024);
      if(!downloaded)return null;bytes=downloaded;
    }else{
      try{
        // CDN requests never receive the WAHA key, cookies, or redirect credentials.
        const signal=AbortSignal.any([AbortSignal.timeout(10000),this.abort.signal]);
        const response=await this.transport(url.href,{method:'GET',headers:{Accept:'image/jpeg,image/png,image/webp'},redirect:'error',signal,credentials:'omit'});
        if(response.status===404)return null;
        if(!response.ok)throw new IntegrationError('MEDIA_UNAVAILABLE',true);
        bytes=await boundedBody(response,512*1024,signal);
      }catch(error){if(error instanceof IntegrationError)throw error;throw new IntegrationError('PROVIDER_TIMEOUT',true);}
    }
    return {bytes,mimeType:avatarMime(bytes)};
  }
  async recoverMessage(a:ManagedAccount,m:RemoteMessage):Promise<RemoteMessage>{
    this.authorize(a);if(!m.encryptedAddon||!m.replyTo||!m.contentUnavailable)return m;
    const original=await this.json(`/api/${enc(a.externalSessionId)}/chats/${enc(m.chatId)}/messages/${enc(m.replyTo)}?downloadMedia=false`,'GET');
    if(!original)return m;
    const normalized=normalizeMessage(original);
    if(normalized.externalId!==m.replyTo||![m.chatId,...m.chatAliases??[]].includes(normalized.chatId)||normalized.unsupported)return m;
    return recoverAddon(m,original);
  }
  async getMessageMedia(a:ManagedAccount,chatId:string,messageId:string){
    this.authorize(a);const p=record(await this.json(`/api/${enc(a.externalSessionId)}/chats/${enc(chatId)}/messages/${enc(messageId)}?downloadMedia=true`,'GET'));const m=record(p.media);
    if(typeof m.url!=='string'||typeof m.mimetype!=='string')throw new IntegrationError('MEDIA_UNSUPPORTED');
    validateMediaUrl(this.config.baseUrl,m.url);return {url:m.url,mimeType:m.mimetype};
  }
  async downloadMedia(a:ManagedAccount,url:string,maxBytes:number,signal?:AbortSignal){
    this.authorize(a);const u=validateMediaUrl(this.config.baseUrl,url);
    const bytes=await this.request(u.pathname,'GET',undefined,maxBytes,signal);if(!bytes)throw new IntegrationError('MEDIA_UNAVAILABLE');return bytes;
  }
}
