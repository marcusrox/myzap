import { fileURLToPath } from 'node:url';
import { resolve, isAbsolute } from 'node:path';
import { readFileSync } from 'node:fs';
import { parse } from 'dotenv';
import { z } from 'zod';

export const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const shape = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  HOST: z.string().min(1).default('127.0.0.1'),
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  PUBLIC_ORIGIN: z.string().url().default('http://localhost:5173'),
  DATABASE_PATH: z.string().min(1).default('./data/myzap.sqlite'),
  SESSION_TTL_HOURS: z.coerce.number().int().min(1).max(720).default(168),
  INVITE_TTL_HOURS: z.coerce.number().int().min(1).max(168).default(24),
  AUTH_RATE_LIMIT: z.coerce.number().int().min(1).max(100).default(10),
  AUTH_RATE_WINDOW_SECONDS: z.coerce.number().int().min(1).max(3600).default(60),
  SYNC_SCHEDULER_ENABLED:z.enum(['true','false']).default('false'),
  SYNC_SCHEDULER_INTERVAL_SECONDS:z.coerce.number().int().min(60).max(3600).default(300),
  WAHA_ENABLED:z.enum(['true','false']).default('false'), WAHA_PROVISIONING_ENABLED:z.enum(['true','false']).default('false'),
  WAHA_PAIRING_CODE_ENABLED:z.enum(['true','false']).default('false'),
  WAHA_RECEIPTS_ENABLED:z.enum(['true','false']).default('false'),
  WAHA_SEND_ENABLED:z.enum(['true','false']).default('false'),
  WAHA_PROVIDER_ID:z.string().regex(/^[a-zA-Z0-9_-]{1,64}$/).default('primary'),
  WAHA_BASE_URL:z.string().default(''), WAHA_API_KEY:z.string().default(''),
  WAHA_WEBHOOK_HMAC_MASTER_KEY:z.string().default(''), WAHA_WEBHOOK_PUBLIC_BASE_URL:z.string().default(''),
  MEDIA_DIRECTORY:z.string().min(1).default('./data/media'),
  MEDIA_MAX_BYTES:z.coerce.number().int().min(1024).max(100*1024*1024).default(25*1024*1024),
  MEDIA_CACHE_MAX_BYTES:z.coerce.number().int().min(1024).max(10*1024*1024*1024).default(250*1024*1024),
  MEDIA_CACHE_TTL_HOURS:z.coerce.number().int().min(1).max(720).default(168),
});
export interface Config {
  environment: 'development' | 'test' | 'production'; host: string; port: number;
  origin: string; databasePath: string; sessionHours: number; inviteHours: number;
  authRateLimit: number; authRateWindowSeconds: number;
  scheduler:{enabled:boolean;intervalSeconds:number};
  integration:{enabled:boolean;provisioning:boolean;pairingCodeEnabled:boolean;receiptsEnabled?:boolean;sendEnabled?:boolean;providerId:string;baseUrl:string;apiKey:string;masterKey:string;webhookBaseUrl:string;mediaDirectory:string;mediaMaxBytes:number;cacheMaxBytes:number;cacheTtlHours:number};
}
export function loadConfig(overrides: Record<string, string | undefined> = {}, readEnvFile = true): Config {
  let local: Record<string, string> = {};
  if (readEnvFile) {
    try { local = parse(readFileSync(resolve(ROOT, '.env'))); }
    catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw new Error('Não foi possível ler a configuração local.'); }
  }
  const parsed = shape.safeParse({ ...local, ...process.env, ...overrides });
  if (!parsed.success) throw new Error('Configuração inválida: ' + [...new Set(parsed.error.issues.map(i => i.path[0]))].join(', '));
  const v = parsed.data;
  const validHttpsOrigin=(s:string)=>{try{const u=new URL(s);return u.origin===s&&u.protocol==='https:'&&!u.username&&!u.password;}catch{return false;}};
  const invalid:string[]=[];
  if(v.WAHA_PROVISIONING_ENABLED==='true'&&v.WAHA_ENABLED!=='true')invalid.push('WAHA_ENABLED');
  if(v.WAHA_SEND_ENABLED==='true'&&v.WAHA_ENABLED!=='true')invalid.push('WAHA_ENABLED');
  if(v.WAHA_ENABLED==='true'){
    if(!validHttpsOrigin(v.WAHA_BASE_URL))invalid.push('WAHA_BASE_URL');
    if(!v.WAHA_API_KEY.trim())invalid.push('WAHA_API_KEY');
    if(!/^[a-fA-F0-9]{64}$/.test(v.WAHA_WEBHOOK_HMAC_MASTER_KEY))invalid.push('WAHA_WEBHOOK_HMAC_MASTER_KEY');
  }
  if(v.WAHA_PROVISIONING_ENABLED==='true'&&!validHttpsOrigin(v.WAHA_WEBHOOK_PUBLIC_BASE_URL))invalid.push('WAHA_WEBHOOK_PUBLIC_BASE_URL');
  if(v.MEDIA_CACHE_MAX_BYTES<v.MEDIA_MAX_BYTES)invalid.push('MEDIA_CACHE_MAX_BYTES');
  if(invalid.length)throw new Error('Configuração inválida: '+invalid.join(', '));
  const url = new URL(v.PUBLIC_ORIGIN);
  if (url.origin !== v.PUBLIC_ORIGIN || url.username || url.password ||
      !['http:', 'https:'].includes(url.protocol) || (v.NODE_ENV === 'production' && url.protocol !== 'https:')) {
    throw new Error('Configuração inválida: PUBLIC_ORIGIN');
  }
  return { environment: v.NODE_ENV, host: v.HOST, port: v.PORT, origin: url.origin,
    databasePath: isAbsolute(v.DATABASE_PATH) ? v.DATABASE_PATH : resolve(ROOT, v.DATABASE_PATH),
    sessionHours: v.SESSION_TTL_HOURS, inviteHours: v.INVITE_TTL_HOURS,
    authRateLimit: v.AUTH_RATE_LIMIT, authRateWindowSeconds: v.AUTH_RATE_WINDOW_SECONDS,
    scheduler:{enabled:v.SYNC_SCHEDULER_ENABLED==='true',intervalSeconds:v.SYNC_SCHEDULER_INTERVAL_SECONDS},
    integration:{enabled:v.WAHA_ENABLED==='true',provisioning:v.WAHA_PROVISIONING_ENABLED==='true',pairingCodeEnabled:v.WAHA_PAIRING_CODE_ENABLED==='true',receiptsEnabled:v.WAHA_RECEIPTS_ENABLED==='true',sendEnabled:v.WAHA_SEND_ENABLED==='true',providerId:v.WAHA_PROVIDER_ID,baseUrl:v.WAHA_BASE_URL,apiKey:v.WAHA_API_KEY,masterKey:v.WAHA_WEBHOOK_HMAC_MASTER_KEY,webhookBaseUrl:v.WAHA_WEBHOOK_PUBLIC_BASE_URL,
      mediaDirectory:resolve(ROOT,v.MEDIA_DIRECTORY),mediaMaxBytes:v.MEDIA_MAX_BYTES,cacheMaxBytes:v.MEDIA_CACHE_MAX_BYTES,cacheTtlHours:v.MEDIA_CACHE_TTL_HOURS} };
}
