import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { createReadStream } from 'node:fs';
import {basename} from 'node:path';
import { z } from 'zod';
import { IntegrationError, type Gateway } from './model.js';
import type { Config } from '../config.js';
import type { Connection } from '../persistence/database.js';
import { isReady } from '../persistence/database.js';
import { integrationStore } from './store.js';
import { ConnectionService } from './service.js';
import { MediaService } from './media.js';
import { AvatarService } from './avatars.js';
import {MediaArchive} from './archive.js';
import { WahaGateway } from './gateway.js';
import { SyncScheduler } from './scheduler.js';
import { decodeCursor, encodeCursor } from './security.js';
import { registerPwa } from '../pwa/routes.js';
import {reactionSummaries} from './reactions.js';
import {commentSummaries} from './comments.js';
import type { ReceiptGateway } from '../pwa/receipts.js';
import {registerOutbound} from '../outbound/routes.js';
import type {TextGateway} from '../outbound/gateway.js';

const statuses:Record<string,number>={INVALID_REQUEST:400,INVALID_CURSOR:400,INVALID_EVENT:400,EVENT_CONFLICT:400,INVALID_SIGNATURE:401,AUTH_REQUIRED:401,RESOURCE_NOT_FOUND:404,
  CONNECTION_NOT_READY:409,UNMANAGED_ACCOUNT:409,CHALLENGE_NOT_READY:409,SESSION_CONFLICT:409,MEDIA_NOT_READY:409,MEDIA_REVOKED:410,
  CAPABILITY_UNSUPPORTED:422,ADDITIONAL_AUTH_REQUIRED:422,MEDIA_UNSUPPORTED:422,MEDIA_TOO_LARGE:413,RATE_LIMITED:429,
  PROVIDER_UNAVAILABLE:502,PROVIDER_UNAUTHORIZED:502,PROVIDER_RESPONSE_INVALID:502,PROVIDER_TIMEOUT:504,MEDIA_UNAVAILABLE:502,MEDIA_CACHE_FULL:503,MEDIA_STORAGE_FULL:507,RECEIPT_CONSENT_REQUIRED:409,
  INTEGRATION_DISABLED:503,PROVISIONING_DISABLED:503,DATABASE_UNAVAILABLE:503,SEND_KEY_CONFLICT:409,SEND_ALREADY_STARTED:409,QUOTE_UNAVAILABLE:409,PHONE_NOT_REGISTERED:422,SEND_REJECTED:422,SEND_RESULT_UNKNOWN:409};
export function sendIntegrationError(error:IntegrationError,reply:FastifyReply){
  if(error.retryAfterSeconds)reply.header('Retry-After',error.retryAfterSeconds);
  return reply.code(statuses[error.code]??500).send({error:error.code==='AUTH_REQUIRED'?'Autenticação necessária.':error.code==='RESOURCE_NOT_FOUND'?'Recurso não encontrado.':'Não foi possível concluir a operação.',code:error.code});
}
const empty=z.object({}).strict();
const query=z.object({limit:z.coerce.number().int().min(1).max(100).default(30),cursor:z.string().max(1024).optional()}).strict();
const pairing=z.object({phoneNumber:z.string().regex(/^\+[1-9][0-9]{7,14}$/)}).strict();
interface Params {accountId:string;conversationId:string;mediaId:string}
const displayName=(c:{name:string|null;kind:string;externalId:string})=>c.name??(c.externalId.endsWith('@c.us')?'Contato '+c.externalId.slice(0,-5):(c.kind==='group'?'Grupo':'Contato')+' · '+c.externalId.split('@')[0].slice(-6));

export function registerIntegration(app:FastifyInstance,config:Config,connection:Connection,identity:(req:FastifyRequest)=>Promise<{id:string}|undefined>,options:{gateway?:Gateway;clock?:()=>Date;autoWorker?:boolean;receiptGateway?:ReceiptGateway;textGateway?:TextGateway;sessionHash?:(req:FastifyRequest)=>string}={}){
  const clock=options.clock??(()=>new Date());const gateway=options.gateway??new WahaGateway(config.integration);
  const service=new ConnectionService(integrationStore(connection.db),config.integration,gateway,clock);
  const pwa=registerPwa(app,connection,config,service,identity,clock,options.receiptGateway,()=>archive.reconcile());
  const outbound=registerOutbound(app,connection,service,identity,options.sessionHash??(()=>''),clock,options.textGateway);
  const scheduler=new SyncScheduler(service,config.scheduler,summary=>app.log.info(summary,'sync scheduler round'));
  const media=new MediaService(service.store,gateway,config.integration,clock,entry=>app.log.info(entry,'orphan media removed'));service.onRevoked=id=>media.invalidate(id);
  const avatars=new AvatarService(connection.db,gateway,config.integration.enabled,clock);
  const archive=new MediaArchive(connection.db,media,service,clock);
  const limits=new Map<string,{n:number;until:number}>();
  function limit(key:string,max:number,seconds:number){
    const now=clock().getTime();for(const [k,v]of limits)if(v.until<=now)limits.delete(k);
    const item=limits.get(key);if(item){if(item.n>=max)throw new IntegrationError('RATE_LIMITED',false,Math.max(1,Math.ceil((item.until-now)/1000)));item.n++;}
    else{if(limits.size>=10000)throw new IntegrationError('RATE_LIMITED',false,60);limits.set(key,{n:1,until:now+seconds*1000});}
  }
  async function user(req:FastifyRequest){const u=await identity(req);if(!u)throw new IntegrationError('AUTH_REQUIRED');return u.id;}
  app.get('/api/accounts/connection-options',async req=>{await user(req);return {canConnect:config.integration.enabled&&config.integration.provisioning};});
  app.post('/api/accounts/connect',async(req,reply)=>{const owner=await user(req);empty.parse(req.body);limit('connect:'+owner,5,600);const result=await service.connect(owner);
    return reply.code(result.created||result.account.status==='reserved'||result.account.status==='provisioning'?202:200).send({accountId:result.account.id,operationId:result.account.currentOperationId,status:result.account.status});});
  app.get<{Params:Params}>('/api/accounts/:accountId/connection',async req=>{const owner=await user(req);await service.owned(owner,req.params.accountId);limit('status:'+req.params.accountId,30,60);return service.status(owner,req.params.accountId);});
  app.get<{Params:Params}>('/api/accounts/:accountId/connection/qr',async req=>{const owner=await user(req);await service.owned(owner,req.params.accountId);limit('qr:'+req.params.accountId,30,60);return service.qr(owner,req.params.accountId);});
  app.post<{Params:Params}>('/api/accounts/:accountId/connection/pairing-code',async req=>{const owner=await user(req);await service.owned(owner,req.params.accountId);const p=pairing.parse(req.body);limit('pairing:'+req.params.accountId,1,60);return service.code(owner,req.params.accountId,p.phoneNumber);});
  app.post<{Params:Params}>('/api/accounts/:accountId/connection/resume',async(req,reply)=>{const owner=await user(req);await service.owned(owner,req.params.accountId);empty.parse(req.body);limit('resume:'+owner+':'+req.params.accountId,5,600);const result=await service.resume(owner,req.params.accountId);return reply.code(result.account.status==='connected'?200:202).send({accountId:result.account.id,operationId:result.account.currentOperationId,status:result.account.status});});
  app.get<{Params:Params}>('/api/accounts/:accountId/sync',async req=>{const owner=await user(req);await service.owned(owner,req.params.accountId);const s=await service.store.sync(req.params.accountId);return {status:s?.status??'never',lastSuccessAt:s?.lastSuccessAt??null,coverage:s?.coverage??'partial',progress:s?.progress?JSON.parse(s.progress):null,lastError:s?.lastError??null};});
  app.get<{Params:Params}>('/api/accounts/:accountId/media-archive',async req=>{await service.owned(await user(req),req.params.accountId);return archive.status(req.params.accountId);});
  app.post<{Params:Params}>('/api/accounts/:accountId/media-archive/retry',async(req,reply)=>{await service.owned(await user(req),req.params.accountId);empty.parse(req.body);limit('archive-retry:'+req.params.accountId,2,60);await archive.retry(req.params.accountId);return reply.code(202).send({status:'pending'});});
  app.post<{Params:Params}>('/api/accounts/:accountId/sync',async(req,reply)=>{const owner=await user(req);empty.parse(req.body);const job=await service.requestSync(owner,req.params.accountId);return reply.code(202).send({jobId:job.id,status:job.status});});
  app.get<{Params:Params}>('/api/accounts/:accountId/conversations',async req=>{const owner=await user(req),a=await service.owned(owner,req.params.accountId),q=query.parse(req.query),cursor=decodeCursor(q.cursor,a.id,'conversations');
    const rows=await service.store.pageConversations(a.id,q.limit+1,cursor),items=rows.slice(0,q.limit),last=items.at(-1),sync=await service.store.sync(a.id);
    return {items:await Promise.all(items.map(async c=>({id:c.id,kind:c.kind,name:c.name,displayName:displayName(c),activityAt:c.activityAt,...await pwa.store.summary(a.id,c.id)}))),nextCursor:rows.length>q.limit&&last?encodeCursor(a.id,'conversations',[last.activityAt,last.id]):null,syncStatus:sync?.status??'never',lastSyncedAt:sync?.lastSuccessAt??null};});
  app.get<{Params:Params}>('/api/accounts/:accountId/conversations/:conversationId/messages',async req=>{const owner=await user(req),a=await service.owned(owner,req.params.accountId),q=query.parse(req.query),c=await service.store.conversationById(a.id,req.params.conversationId);if(!c)throw new IntegrationError('RESOURCE_NOT_FOUND');
    const resource='messages:'+c.id,cursor=decodeCursor(q.cursor,a.id,resource),rows=await service.store.pageMessages(a.id,c.id,q.limit+1,cursor),items=rows.slice(0,q.limit),last=items.at(-1);
    const names=new Map<string,string|null>();
    for(const participant of new Set(items.flatMap(m=>m.participant?[m.participant]:[])))names.set(participant,await service.store.participantName(a.id,participant));
    const reactions=await reactionSummaries(service.store,a.id,c,items);
    const comments=await commentSummaries(service.store,a.id,c,items);
    const values=await Promise.all(items.map(async m=>{
      const asset=await service.store.messageMedia(a.id,m.id),linked=m.replyTo?await service.store.message(a.id,c.id,m.replyTo):undefined;
      const publication=['reaction','comment'].includes(m.type)&&linked?{id:linked.id,type:linked.type,body:linked.revokedAt?null:linked.body?.slice(0,240)??null,contentState:linked.contentState}:null;
      const quotedAsset=linked&&!linked.revokedAt?await service.store.messageMedia(a.id,linked.id):undefined;
      const quotedMessage=!['reaction','comment'].includes(m.type)&&linked?{id:linked.id,type:linked.type,body:linked.revokedAt?null:linked.body?.slice(0,240)??null,contentState:linked.revokedAt?'revoked':linked.contentState,mediaId:quotedAsset?.status==='revoked'?null:quotedAsset?.id??null}:null;
      return {id:m.id,direction:m.direction,participant:m.participant,participantName:m.direction==='outgoing'?'Você':m.participant?names.get(m.participant)??null:null,type:m.type,contentState:m.contentState,body:m.body,sentAt:m.sentAt,editedAt:m.editedAt,revokedAt:m.revokedAt,ack:m.ack,ackError:m.ackError,replyTo:linked?.id??m.replyTo,quotedMessage,publication,reactions:reactions.get(m.id)??[],comments:comments.get(m.id)??[],mediaArchived:!!m.revokedAt&&!!asset?.cacheKey&&asset.status==='cached',mediaId:asset?.id??null,mimeType:asset?.mimeType??null,seenAt:await pwa.store.seen(a.id,m.id)};
    }));
    return {conversation:{id:c.id,name:c.name,kind:c.kind,displayName:displayName(c)},items:values,nextCursor:rows.length>q.limit&&last?encodeCursor(a.id,resource,[last.sentAt!,last.id]):null,coverage:(await service.store.sync(a.id))?.coverage??'partial'};});
  app.get<{Params:Params}>('/api/accounts/:accountId/conversations/:conversationId/avatar',async(req,reply)=>{
    const owner=await user(req),a=await service.owned(owner,req.params.accountId);
    const c=await service.store.conversationById(a.id,req.params.conversationId);if(!c)throw new IntegrationError('RESOURCE_NOT_FOUND');
    const avatar=await avatars.get(a,c);
    if(!avatar)return reply.code(404).send();
    return reply.type(avatar.mimeType).send(avatar.bytes);
  });
  app.route<{Params:Params}>({method:['GET','HEAD'],url:'/api/accounts/:accountId/media/:mediaId',handler:async(req,reply)=>{
    const format=z.object({format:z.enum(['original','mp3','thumbnail']).default('original')}).strict().parse(req.query).format;
    const owner=await user(req),file=await media.getFormat(owner,req.params.accountId,req.params.mediaId,req.method==='HEAD',format);let start=0,end=file.size-1;const range=req.headers.range;
    if(range){const match=/^bytes=(\d*)-(\d*)$/.exec(range);if(!match||(!match[1]&&!match[2]))return reply.code(416).header('Content-Range',`bytes */${file.size}`).send();
      if(!match[1]){const suffix=Number(match[2]);if(suffix<=0)return reply.code(416).header('Content-Range',`bytes */${file.size}`).send();start=Math.max(0,file.size-suffix);}else{start=Number(match[1]);if(match[2])end=Math.min(Number(match[2]),end);}
      if(!Number.isSafeInteger(start)||!Number.isSafeInteger(end)||start>end||start>=file.size)return reply.code(416).header('Content-Range',`bytes */${file.size}`).send();reply.code(206).header('Content-Range',`bytes ${start}-${end}/${file.size}`);
    }
    reply.header('Accept-Ranges','bytes').header('Content-Length',Math.max(0,end-start+1)).type(file.mimeType);
    const disposition=/^(?:audio\/(?:ogg|mpeg|mp4|wav|webm)|image\/(?:jpeg|png|webp|gif))(?:;|$)/.test(file.mimeType)?'inline':'attachment';
    reply.header('Content-Disposition',`${disposition}; filename="${basename(file.path)}"`);
    if(req.method==='HEAD'||file.size===0)return reply.send();return reply.send(media.track(file.messageId,createReadStream(file.path,{start,end})));
  }});
  app.register(async scoped=>{
    scoped.removeContentTypeParser('application/json');
    scoped.addContentTypeParser('application/json',{parseAs:'buffer',bodyLimit:1024*1024},(_req,body,done)=>done(null,body));
    scoped.post<{Params:{providerId:string;accountId:string}}>('/integrations/waha/:providerId/:accountId/events',{bodyLimit:1024*1024},async(req,reply)=>{
      reply.header('Cache-Control','no-store');if(!await isReady(connection))throw new IntegrationError('DATABASE_UNAVAILABLE');
      if(req.headers['content-encoding']||!Buffer.isBuffer(req.body))return reply.code(415).send({error:'Formato não suportado.',code:'INVALID_REQUEST'});
      try{await service.ingest(req.params.providerId,req.params.accountId,req.body,req.headers['x-webhook-hmac-algorithm'],req.headers['x-webhook-hmac']);}
      catch(error){if(error instanceof IntegrationError)throw error;throw new IntegrationError('DATABASE_UNAVAILABLE');}
      return {status:'accepted'};
    });
  });
  let maintenance:ReturnType<typeof setInterval>|undefined;
  app.addHook('onReady',async()=>{if(!await isReady(connection))return;await media.initialize();if(options.autoWorker!==false){service.start();scheduler.start();await archive.start();maintenance=setInterval(()=>{void media.cleanup().then(result=>{if(result.missingOriginals||result.orphansRemoved)app.log.info(result,'media archive maintenance');}).catch(()=>app.log.error('media archive maintenance failed'));},60000);maintenance.unref();}});
  app.addHook('onClose',async()=>{clearInterval(maintenance);const stopped=scheduler.stop();media.stop();await Promise.all([service.stop(),stopped,avatars.stop(),archive.stop()]);});
  return {service,media,gateway,scheduler,pwa,outbound,archive};
}
