import { z } from 'zod';
export const emailSchema = z.string().trim().toLowerCase().email().max(254);
export const passwordSchema = z.string().min(12).max(128);
export const loginSchema = z.object({ email: emailSchema, password: passwordSchema }).strict();
export const registerSchema = z.object({ token: z.string().regex(/^[A-Za-z0-9_-]{43}$/), password: passwordSchema }).strict();
export interface PublicUser { id: string; email: string }
export interface PublicAccount { id: string; providerId: string; createdAt: string }
export const integrationCodes = ['INVALID_REQUEST','INVALID_CURSOR','INVALID_EVENT','EVENT_CONFLICT','INVALID_SIGNATURE','AUTH_REQUIRED','RESOURCE_NOT_FOUND','CONNECTION_NOT_READY','UNMANAGED_ACCOUNT','CHALLENGE_NOT_READY','SESSION_CONFLICT','MEDIA_NOT_READY','MEDIA_REVOKED','CAPABILITY_UNSUPPORTED','ADDITIONAL_AUTH_REQUIRED','MEDIA_UNSUPPORTED','MEDIA_TOO_LARGE','RATE_LIMITED','PROVIDER_UNAVAILABLE','PROVIDER_UNAUTHORIZED','PROVIDER_RESPONSE_INVALID','PROVIDER_TIMEOUT','MEDIA_UNAVAILABLE','MEDIA_CACHE_FULL','INTEGRATION_DISABLED','PROVISIONING_DISABLED','DATABASE_UNAVAILABLE'] as const;
export type IntegrationCode=typeof integrationCodes[number];
export interface ApiError { error: string; code?:IntegrationCode }
export interface ConnectionInfo {
  accountId:string;status:string|null;remoteStatus:string|null;lastObservedAt:string|null;lastError:string|null;
  operation:{id:string;kind:string;status:string}|null;capabilities:{qr:boolean;pairingCode:boolean;resume:boolean};
}
export interface QrResponse {qr:{mimeType:'image/png';dataBase64:string};expiresAt:string|null}
