import type { FastifyInstance, FastifyRequest } from 'fastify';
import { messageIdsSchema, preferencesSchema, receiptSchema } from '@myzap/contracts';
import type { Connection } from '../persistence/database.js';
import type { Config } from '../config.js';
import type { ConnectionService } from '../integration/service.js';
import { IntegrationError } from '../integration/model.js';
import { pwaStore } from './store.js';
import { AccountEvents } from './sse.js';
import { ReceiptService, WahaReceiptGateway, type ReceiptGateway } from './receipts.js';

export function registerPwa(app:FastifyInstance,connection:Connection,config:Config,service:ConnectionService,identity:(req:FastifyRequest)=>Promise<{id:string}|undefined>,clock:()=>Date,receiptGateway?:ReceiptGateway,onPreferencesUpdated?:()=>Promise<void>){
  const store=pwaStore(connection.db),events=new AccountEvents(store);
  const receipts=new ReceiptService(store,service,receiptGateway??new WahaReceiptGateway(config.integration),()=>clock().toISOString());
  service.onReceiptJob=job=>receipts.process(job);
  const owner=async(req:FastifyRequest)=>{const u=await identity(req);if(!u)throw new IntegrationError('AUTH_REQUIRED');return u.id;};
  app.get<{Params:{accountId:string}}>('/api/accounts/:accountId/overview',async req=>{const a=await service.owned(await owner(req),req.params.accountId);return {status:a.status,lastError:a.lastError,lastObservedAt:a.lastObservedAt};});
  app.get('/api/preferences',async req=>({...await store.preferences(await owner(req)),receiptsAvailable:!!config.integration.receiptsEnabled&&config.integration.enabled}));
  app.post('/api/preferences',async req=>{
    const id=await owner(req),p=preferencesSchema.parse(req.body);
    if((p.sendReadReceipts||p.sendPlayedReceipts)&&(!config.integration.receiptsEnabled||!config.integration.enabled))throw new IntegrationError('CAPABILITY_UNSUPPORTED');
    await store.setPreferences(id,p.sendReadReceipts,p.sendPlayedReceipts,clock().toISOString(),p);
    await onPreferencesUpdated?.();
    return {...await store.preferences(id),receiptsAvailable:!!config.integration.receiptsEnabled&&config.integration.enabled};
  });
  app.post<{Params:{accountId:string;conversationId:string}}>('/api/accounts/:accountId/conversations/:conversationId/local-read',async(req,reply)=>{
    const id=await owner(req),{accountId,conversationId}=req.params,body=messageIdsSchema.parse(req.body);
    await service.owned(id,accountId);
    await store.run(async(s,integration)=>{
      for(const mid of body.messageIds){const m=await integration.messageById(accountId,mid);if(!m||(await integration.conversationById(accountId,m.conversationId))?.id!==(await integration.conversationById(accountId,conversationId))?.id)throw new IntegrationError('RESOURCE_NOT_FOUND');}
      await s.markSeen(accountId,body.messageIds,clock().toISOString());
    });return reply.code(204).send();
  });
  app.get<{Params:{accountId:string}}>('/api/accounts/:accountId/events',async(req,reply)=>{
    const id=await owner(req);await service.owned(id,req.params.accountId);events.canSubscribe(id);
    reply.hijack();reply.raw.writeHead(200,{'Content-Type':'text/event-stream','Cache-Control':'no-store','X-Accel-Buffering':'no','X-Content-Type-Options':'nosniff'});
    reply.raw.flushHeaders();events.subscribe(id,req.params.accountId,reply.raw,async()=>(await identity(req))?.id===id);
  });
  app.post<{Params:{accountId:string;conversationId:string}}>('/api/accounts/:accountId/conversations/:conversationId/receipts',async(req,reply)=>{
    const input=receiptSchema.parse(req.body),id=await owner(req);
    const c=await receipts.request(id,req.params.accountId,req.params.conversationId,input);
    return reply.code(202).send({id:c.id,status:c.status,lastError:c.lastError});
  });
  app.get<{Params:{accountId:string;commandId:string}}>('/api/accounts/:accountId/receipt-commands/:commandId',async req=>{
    const id=await owner(req);await service.owned(id,req.params.accountId);const c=await store.command(req.params.commandId);
    if(!c||c.accountId!==req.params.accountId)throw new IntegrationError('RESOURCE_NOT_FOUND');return {id:c.id,status:c.status,lastError:c.lastError};
  });
  app.addHook('preClose',async()=>events.close());
  return {store,events,receipts};
}
