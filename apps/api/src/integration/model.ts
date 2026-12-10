import type { Account } from '../domain.js';
export type Lifecycle = 'reserved'|'provisioning'|'awaiting_link'|'connected'|'relink_required'|'error'|'reconciliation_required';
export interface ManagedAccount extends Account {
  managementMode: 'external'|'myzap'; status: Lifecycle|null; creationOperationId: string|null; currentOperationId: string|null;
  derivationVersion: string|null; remoteStatus: string|null; lastObservedAt: string|null; lastError: string|null; observationVersion: number;
}
export interface Operation { id:string; accountId:string; kind:string; status:string; activeSlot:string|null; lastError:string|null; createdAt:string; updatedAt:string }
export interface Job { id:string; accountId:string; type:string; dedupeKey:string; activeSlot:string|null; payload:string; status:string; attempts:number; availableAt:string; leaseToken:string|null; leaseExpiresAt:string|null; lastError:string|null; createdAt:string; updatedAt:string }
export interface IncomingEvent { id:string; accountId:string; eventKey:string; bodyHash:string; eventType:string; payload:string|null; status:string; receivedAt:string }
export interface Conversation { id:string; accountId:string; externalId:string; kind:string; name:string|null; activityAt:string; createdAt:string;nameRank?:number;mergedInto?:string|null;remoteExternalId?:string }
export interface Message { id:string; accountId:string; conversationId:string; externalId:string; direction:string|null; participant:string|null; type:string; contentState:string; body:string|null; sentAt:string|null; ingestedAt:string; editedAt:string|null; revokedAt:string|null; ack:number|null; ackError:boolean; replyTo:string|null }
export interface MediaAsset { id:string; accountId:string; messageId:string; mimeType:string; size:number|null; cacheKey:string|null; cachedAt:string|null; expiresAt:string|null; status:string;variantOf?:string|null }
export interface SyncState { accountId:string; status:string; coverage:string; progress:string|null; lastSuccessAt:string|null; lastError:string|null }
export interface RemoteSession { name:string; status:string; metadata:Record<string,unknown>; pairingCode:boolean }
export interface EncryptedAddon {payload:Buffer;iv:Buffer;senders:string[];originalSenders:string[]}
export interface RemoteConversation { externalId:string; name:string|null; kind:string; activityAt:string;nameRank?:number;aliases?:string[] }
export interface RemoteMessage { externalId:string; aliases:string[]; chatId:string; direction:string|null; participant:string|null; type:string; body:string|null; sentAt:string|null; replyTo:string|null; mimeType:string|null; ack:number|null; unsupported:boolean;contentUnavailable?:boolean;encryptedAddon?:EncryptedAddon;chatAliases?:string[];chatName?:string|null;chatNameRank?:number;conversationKind?:string;participantName?:string|null;participantAliases?:string[] }
export interface QrChallenge { qr:{mimeType:'image/png';dataBase64:string}; expiresAt:string|null }
export interface CodeChallenge { code:string;expiresAt:string|null }
export interface SessionConfiguration { name:string; start:false; config:{metadata:Record<string,string>;webhooks:{url:string;events:string[];hmac:{key:string};retries:{delaySeconds:number;attempts:number;policy:'exponential'}}[]} }
export interface WhatsAppReadGateway {
  getConversationAvatar?(a:ManagedAccount,c:Conversation):Promise<{bytes:Buffer;mimeType:string}|null>;
  getSession(a:ManagedAccount):Promise<RemoteSession|null>;
  listConversations(a:ManagedAccount,offset:number,limit:number):Promise<RemoteConversation[]>;
  getConversationInfo?(a:ManagedAccount,c:Conversation):Promise<{name:string|null;aliases:string[];nameRank?:number}>;
  recoverMessage?(a:ManagedAccount,m:RemoteMessage):Promise<RemoteMessage>;
  listMessages(a:ManagedAccount,chatId:string,offset:number,limit:number):Promise<RemoteMessage[]>;
  getMessageMedia(a:ManagedAccount,chatId:string,messageId:string):Promise<{mimeType:string;url:string}>;
  downloadMedia(a:ManagedAccount,url:string,maxBytes:number,signal?:AbortSignal):Promise<Buffer>;
}
export interface SessionLifecycleGateway {
  createReservedSession(a:ManagedAccount,config:SessionConfiguration):Promise<void>;
  startManagedSession(a:ManagedAccount):Promise<void>; restartManagedSession(a:ManagedAccount):Promise<void>;
  getQr(a:ManagedAccount):Promise<QrChallenge>; requestPairingCode(a:ManagedAccount,phoneNumber:string):Promise<CodeChallenge>;
  close?():void;
}
export type Gateway = WhatsAppReadGateway & SessionLifecycleGateway;
export class IntegrationError extends Error {
  constructor(public readonly code:string, public readonly retryable=false, public readonly retryAfterSeconds:number|null=null) { super(code); }
}
export const record = (value:unknown):Record<string,unknown> => value && typeof value==='object' && !Array.isArray(value) ? value as Record<string,unknown> : {};
export function requireManaged(a:ManagedAccount):void {
  if(a.managementMode!=='myzap'||!a.creationOperationId||a.derivationVersion!=='v1'||!/^myzap_[0-9a-f-]{36}$/.test(a.externalSessionId)) throw new IntegrationError('UNMANAGED_ACCOUNT');
}
