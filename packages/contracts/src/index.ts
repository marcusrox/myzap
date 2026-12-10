import { z } from 'zod';
export const emailSchema = z.string().trim().toLowerCase().email().max(254);
export const passwordSchema = z.string().min(12).max(128);
export const loginSchema = z.object({ email: emailSchema, password: passwordSchema }).strict();
export const registerSchema = z.object({ token: z.string().regex(/^[A-Za-z0-9_-]{43}$/), password: passwordSchema }).strict();
export interface PublicUser { id: string; email: string }
export interface PublicAccount { id: string; providerId: string; createdAt: string }
export const integrationCodes = ['INVALID_REQUEST','INVALID_CURSOR','INVALID_EVENT','EVENT_CONFLICT','INVALID_SIGNATURE','AUTH_REQUIRED','RESOURCE_NOT_FOUND','CONNECTION_NOT_READY','UNMANAGED_ACCOUNT','CHALLENGE_NOT_READY','SESSION_CONFLICT','MEDIA_NOT_READY','MEDIA_REVOKED','CAPABILITY_UNSUPPORTED','ADDITIONAL_AUTH_REQUIRED','MEDIA_UNSUPPORTED','MEDIA_TOO_LARGE','RATE_LIMITED','PROVIDER_UNAVAILABLE','PROVIDER_UNAUTHORIZED','PROVIDER_RESPONSE_INVALID','PROVIDER_TIMEOUT','MEDIA_UNAVAILABLE','MEDIA_CACHE_FULL','MEDIA_STORAGE_FULL','INTEGRATION_DISABLED','PROVISIONING_DISABLED','DATABASE_UNAVAILABLE','SEND_KEY_CONFLICT','SEND_ALREADY_STARTED','QUOTE_UNAVAILABLE','PHONE_NOT_REGISTERED','SEND_REJECTED','SEND_RESULT_UNKNOWN'] as const;
export type IntegrationCode=typeof integrationCodes[number];
export interface ApiError { error: string; code?:IntegrationCode }
export interface ConnectionInfo {
  accountId:string;status:string|null;remoteStatus:string|null;lastObservedAt:string|null;lastError:string|null;
  operation:{id:string;kind:string;status:string}|null;capabilities:{qr:boolean;pairingCode:boolean;resume:boolean};
}
export interface QrResponse {qr:{mimeType:'image/png';dataBase64:string};expiresAt:string|null}
export interface ConversationItem {id:string;kind:string;name:string|null;displayName?:string;activityAt:string;unreadCount:number;preview:string|null}
export interface MessageReaction {id:string;emoji:string|null;name:string}
export interface MessageComment {id:string;name:string;body:string|null;sentAt:string|null;editedAt:string|null;contentState:string}
export interface QuotedMessage {id:string;type:string;body:string|null;contentState:string;mediaId:string|null}
export interface MessageItem {id:string;direction:string|null;participant:string|null;participantName?:string|null;type:string;contentState:string;body:string|null;sentAt:string|null;editedAt:string|null;revokedAt:string|null;ack:number|null;ackError:boolean;replyTo:string|null;quotedMessage?:QuotedMessage|null;publication?:{id:string;type:string;body:string|null;contentState:string}|null;reactions?:MessageReaction[];comments?:MessageComment[];mediaId:string|null;mimeType:string|null;seenAt:string|null;mediaArchived?:boolean}
export interface ConversationPage {items:ConversationItem[];nextCursor:string|null;syncStatus:string;lastSyncedAt:string|null}
export interface HistorySyncState {status:string;coverage:string;lastSuccessAt:string|null;progress:{conversations?:number}|null;lastError:string|null}
export interface MessagePage {items:MessageItem[];nextCursor:string|null;coverage:string;conversation?:Pick<ConversationItem,'id'|'name'|'kind'|'displayName'>}
export interface UserPreferences {downloadDirectMedia?:boolean;downloadGroupMedia?:boolean;sendReadReceipts:boolean;sendPlayedReceipts:boolean;revision:number;receiptsAvailable:boolean}
export const messageIdsSchema=z.object({messageIds:z.array(z.string().uuid()).min(1).max(100)}).strict();
export const preferencesSchema=z.object({sendReadReceipts:z.boolean(),sendPlayedReceipts:z.boolean(),downloadDirectMedia:z.boolean().optional(),downloadGroupMedia:z.boolean().optional()}).strict();
export const receiptSchema=messageIdsSchema.extend({requestKey:z.string().uuid(),type:z.enum(['read','played']),reason:z.enum(['explicit','visible','playback']),preferenceRevision:z.number().int().nonnegative()}).strict();
export type ReceiptRequest=z.infer<typeof receiptSchema>;
export interface ReceiptCommand {id:string;status:string;lastError:string|null}

export const sendTextSchema=z.object({requestKey:z.string().uuid(),text:z.string().min(1).max(4000).refine(v=>v.trim().length>0),replyTo:z.string().uuid().nullable().default(null)}).strict();
export type SendTextRequest=z.infer<typeof sendTextSchema>;
export const newConversationSchema=z.object({phoneNumber:z.string().max(40).transform(v=>v.replace(/[\s().-]/g,'')).pipe(z.string().regex(/^\+[1-9][0-9]{7,14}$/))}).strict();
export type SendStatus='queued'|'sending'|'sent'|'failed'|'unknown'|'cancelled';
export interface SendCommand {id:string;requestKey:string;conversationId:string;text:string;replyTo:string|null;status:SendStatus;lastError:string|null;messageId:string|null;createdAt:string}
export interface SendCapabilities {text:boolean;newConversation:boolean;maxTextLength:number}
