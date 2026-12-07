import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { IntegrationError, requireManaged, type ManagedAccount } from './model.js';
export function webhookKey(master:string,a:ManagedAccount):string {
  requireManaged(a);if(!/^[a-fA-F0-9]{64}$/.test(master))throw new IntegrationError('INTEGRATION_DISABLED');
  return createHmac('sha256',Buffer.from(master,'hex')).update(JSON.stringify(['myzap-webhook-v1',a.providerId,a.id,a.externalSessionId])).digest('hex');
}
export function verifySignature(bytes:Buffer,key:string,algorithm:unknown,digest:unknown):boolean {
  if(algorithm!=='sha512'||typeof digest!=='string'||!/^[a-fA-F0-9]{128}$/.test(digest))return false;
  return timingSafeEqual(createHmac('sha512',key).update(bytes).digest(),Buffer.from(digest,'hex'));
}
export const bodyHash=(bytes:Buffer)=>createHash('sha256').update(bytes).digest('hex');
export function encodeCursor(accountId:string,resource:string,key:[string,string]):string {return Buffer.from(JSON.stringify({v:1,accountId,resource,key})).toString('base64url');}
export function decodeCursor(value:unknown,accountId:string,resource:string):[string,string]|undefined {
  if(value===undefined)return;
  try{
    if(typeof value!=='string'||value.length>1024||!/^[A-Za-z0-9_-]+$/.test(value))throw new Error();
    const p=JSON.parse(Buffer.from(value,'base64url').toString('utf8'));
    if(p.v!==1||p.accountId!==accountId||p.resource!==resource||!Array.isArray(p.key)||p.key.length!==2||
      typeof p.key[0]!=='string'||!/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(p.key[0])||!Number.isFinite(Date.parse(p.key[0]))||typeof p.key[1]!=='string'||p.key[1].length>128)throw new Error();
    return p.key;
  }catch{throw new IntegrationError('INVALID_CURSOR');}
}
