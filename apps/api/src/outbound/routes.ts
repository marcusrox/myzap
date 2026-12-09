import type {FastifyInstance,FastifyRequest} from 'fastify';
import {z} from 'zod';
import {sendTextSchema,newConversationSchema} from '@myzap/contracts';
import type {Connection} from '../persistence/database.js';
import type {ConnectionService} from '../integration/service.js';
import {IntegrationError} from '../integration/model.js';
import {outboundStore,publicSend} from './store.js';
import {OutboundService} from './service.js';
import {WahaTextGateway,type TextGateway} from './gateway.js';

interface Params {accountId:string;conversationId:string;commandId:string;requestKey:string}
export function registerOutbound(app:FastifyInstance,db:Connection,service:ConnectionService,identity:(req:FastifyRequest)=>Promise<{id:string}|undefined>,sessionHash:(req:FastifyRequest)=>string,clock:()=>Date,gateway?:TextGateway){
  const store=outboundStore(db.db),outbound=new OutboundService(store,service,gateway??new WahaTextGateway(service.config),()=>clock().toISOString());
  service.onSendJob=job=>outbound.process(job);
  const owner=async(req:FastifyRequest)=>{const u=await identity(req);if(!u)throw new IntegrationError('AUTH_REQUIRED');return u.id;};
  const buckets=new Map<string,{n:number;until:number}>();
  function limit(key:string,max:number){const now=clock().getTime();for(const [k,v]of buckets)if(v.until<=now)buckets.delete(k);const b=buckets.get(key);if(b){if(b.n>=max)throw new IntegrationError('RATE_LIMITED',false,Math.max(1,Math.ceil((b.until-now)/1000)));b.n++;}else{if(buckets.size>=10000)throw new IntegrationError('RATE_LIMITED');buckets.set(key,{n:1,until:now+60000});}}
  app.get<{Params:Params}>('/api/accounts/:accountId/send-capabilities',async req=>{await service.owned(await owner(req),req.params.accountId);const enabled=!!service.config.sendEnabled&&service.config.enabled;return {text:enabled,newConversation:enabled,maxTextLength:4000};});
  app.post<{Params:Params}>('/api/accounts/:accountId/new-conversation',async req=>{const id=await owner(req);await service.owned(id,req.params.accountId);const input=newConversationSchema.parse(req.body);limit('phone:'+id,10);return {conversation:await outbound.newConversation(id,req.params.accountId,input.phoneNumber)};});
  app.post<{Params:Params}>('/api/accounts/:accountId/conversations/:conversationId/send-text',{bodyLimit:24576},async(req,reply)=>{
    const id=await owner(req),input=sendTextSchema.parse(req.body);await service.owned(id,req.params.accountId);
    if(!await store.byKey(req.params.accountId,input.requestKey))limit('send:'+id,30);
    const c=await outbound.request(id,req.params.accountId,req.params.conversationId,input,sessionHash(req));return reply.code(202).send(publicSend(c));
  });
  app.get<{Params:Params}>('/api/accounts/:accountId/conversations/:conversationId/send-commands',async req=>{await service.owned(await owner(req),req.params.accountId);const c=await service.store.conversationById(req.params.accountId,req.params.conversationId);if(!c)throw new IntegrationError('RESOURCE_NOT_FOUND');return {items:(await store.list(req.params.accountId,c.id)).map(publicSend)};});
  app.get<{Params:Params}>('/api/accounts/:accountId/send-commands/by-key/:requestKey',async req=>{await service.owned(await owner(req),req.params.accountId);z.string().uuid().parse(req.params.requestKey);const c=await store.byKey(req.params.accountId,req.params.requestKey);if(!c)throw new IntegrationError('RESOURCE_NOT_FOUND');return publicSend(c);});
  app.get<{Params:Params}>('/api/accounts/:accountId/send-commands/:commandId',async req=>publicSend(await outbound.reconcile(await owner(req),req.params.accountId,req.params.commandId)));
  app.post<{Params:Params}>('/api/accounts/:accountId/send-commands/:commandId/cancel',async req=>{z.object({}).strict().parse(req.body);return publicSend(await outbound.cancel(await owner(req),req.params.accountId,req.params.commandId));});
  app.post<{Params:Params}>('/api/accounts/:accountId/send-commands/:commandId/reconcile',async req=>{z.object({}).strict().parse(req.body);const id=await owner(req),c=await outbound.reconcile(id,req.params.accountId,req.params.commandId);if(c.status==='unknown')await service.requestSync(id,req.params.accountId);return publicSend(c);});
  return outbound;
}
