import {describe,it,expect} from 'vitest';
import {randomUUID,randomBytes} from 'node:crypto';
import {integrationFixture,remoteMessage} from './integration-fixture.js';
import {FakeTextGateway} from './fake-text-gateway.js';
import {FakeGateway} from './fake-gateway.js';
import {buildApp} from '../src/app.js';
import {tokenHash} from '../src/auth.js';
import {OutboundService} from '../src/outbound/service.js';
import {outboundStore} from '../src/outbound/store.js';
import {WahaTextGateway} from '../src/outbound/gateway.js';
import {openDatabase,migrate} from '../src/persistence/database.js';
import {integrationStore} from '../src/integration/store.js';
import {ConnectionService} from '../src/integration/service.js';
import {newConversationSchema,sendTextSchema} from '@myzap/contracts';

async function setup(){
  const f=await integrationFixture();f.config.integration.sendEnabled=true;
  const a=await f.connected();
  const m=await f.integrationStore.run(i=>f.service.projection.apply(i,a.id,remoteMessage(),f.clock().toISOString()));
  const secret=randomBytes(32).toString('base64url'),hash=tokenHash(secret);
  await f.store.repositories.sessions.create({id:randomUUID(),userId:f.owner,tokenHash:hash,createdAt:f.clock().toISOString(),expiresAt:new Date(f.clock().getTime()+86400000).toISOString()});
  const gateway=new FakeTextGateway(),store=outboundStore(f.connection.db),send=new OutboundService(store,f.service,gateway,()=>f.clock().toISOString());
  f.service.onSendJob=j=>send.process(j);
  const request=(text='Texto sintético',replyTo:string|null=null,key=randomUUID())=>send.request(f.owner,a.id,m.conversationId,{requestKey:key,text,replyTo},hash);
  const drain=async()=>{for(let n=0;n<20;n++){f.advance(1/3600);if(!await f.service.tick())break;}};
  return {...f,a,m,secret,hash,gateway,send,request,drain};
}

describe('stage 5A durable text commands',()=>{
  it('scrubs revoked outgoing text from commands without losing the original idempotency decision',async()=>{
    const f=await setup();try{
      const key=randomUUID(),c=await f.request('Texto que será apagado',null,key);await f.drain();const sent=f.gateway.sends[0];
      await f.integrationStore.run(i=>f.service.projection.apply(i,f.a.id,remoteMessage({externalId:sent.id.split('_')[2],aliases:[sent.id],direction:'outgoing'}),f.clock().toISOString(),'message.revoked'));
      expect((await f.send.store.get(f.a.id,c.id))?.text).toBe('');
      expect((await f.request('Texto que será apagado',null,key)).id).toBe(c.id);expect(f.gateway.sends).toHaveLength(1);
      await expect(f.request('Outro conteúdo',null,key)).rejects.toMatchObject({code:'SEND_KEY_CONFLICT'});
    }finally{await f.close();}
  });
  it('serializes concurrent duplicate submissions and preserves ordering for intentionally repeated text',async()=>{
    const f=await setup();try{
      const key=randomUUID(),[a,b]=await Promise.all([f.request('Concorrente',null,key),f.request('Concorrente',null,key)]);expect(a.id).toBe(b.id);
      await f.request('Depois');await f.drain();expect(f.gateway.sends.map(s=>s.text)).toEqual(['Concorrente','Depois']);
    }finally{await f.close();}
  });
  it('rejects cancellation during an actual attempt and preserves the late confirmation after a recovered lease',async()=>{
    const f=await setup();let release!:()=>void,started!:()=>void;
    const sending=new Promise<void>(r=>{started=r;}),resume=new Promise<void>(r=>{release=r;});
    try{
      // Finish initial sync before holding the send call.
      await f.drain();const c=await f.request('Tentativa em andamento');f.gateway.onSend=async()=>{started();await resume;};
      const running=f.service.tick();await sending;
      await expect(f.send.cancel(f.owner,f.a.id,c.id)).rejects.toMatchObject({code:'SEND_ALREADY_STARTED'});
      f.advance(1);const job=await f.integrationStore.claim(f.clock().toISOString(),true);expect(job?.type).toBe('send-text');
      await f.send.process(job!);expect((await f.send.store.get(f.a.id,c.id))?.status).toBe('unknown');
      release();await running;expect((await f.send.store.get(f.a.id,c.id))?.status).toBe('sent');expect(f.gateway.sends).toHaveLength(1);
    }finally{release?.();await f.close();}
  });
  it('cancels an expired authenticated session before starting a send',async()=>{
    const f=await setup();try{const c=await f.request();f.advance(25);await f.drain();expect((await f.send.store.get(f.a.id,c.id))?.status).toBe('cancelled');expect(f.gateway.sends).toHaveLength(0);}finally{await f.close();}
  });
  it('deduplicates requests, preserves intentional identical sends and projects one message on response/webhook/import',async()=>{
    const f=await setup();try{
      const key=randomUUID(),first=await f.request('Texto de teste',f.m.id,key),again=await f.request('Texto de teste',f.m.id,key);
      expect(again.id).toBe(first.id);await expect(f.request('Outro texto',f.m.id,key)).rejects.toMatchObject({code:'SEND_KEY_CONFLICT'});
      f.gateway.onSend=async(_a,chat,text)=>{const sent=f.gateway.sends.at(-1)!;await f.integrationStore.run(i=>f.service.projection.apply(i,f.a.id,remoteMessage({externalId:sent.id.split('_')[2],aliases:[sent.id],chatId:chat,body:text,direction:'outgoing',ack:2}),f.clock().toISOString()));};
      await f.drain();const done=(await f.send.store.get(f.a.id,first.id))!;
      expect(done.status).toBe('sent');expect(f.gateway.sends).toHaveLength(1);expect(f.gateway.sends[0].replyTo).toContain('MESSAGE-1');
      const messages=await f.integrationStore.pageMessages(f.a.id,f.m.conversationId,30);
      expect(messages.filter(m=>m.direction==='outgoing')).toHaveLength(1);expect(messages.find(m=>m.id===done.messageId)).toMatchObject({ack:2,replyTo:'MESSAGE-1'});
      await f.request('Texto de teste',f.m.id);await f.drain();expect(f.gateway.sends).toHaveLength(2);
      expect(f.gateway.sends.every(s=>s.replyTo!==null)).toBe(true);
    }finally{await f.close();}
  });
  it('does not send a revoked/foreign quote, permits cancellation only before the attempt and cancels logged-out sessions',async()=>{
    const f=await setup();try{
      const c=await f.request('Resposta',f.m.id);
      await f.integrationStore.run(i=>f.service.projection.apply(i,f.a.id,remoteMessage(),f.clock().toISOString(),'message.revoked'));
      await f.drain();expect((await f.send.store.get(f.a.id,c.id))?.lastError).toBe('QUOTE_UNAVAILABLE');expect(f.gateway.sends).toHaveLength(0);
      const foreign=await f.integrationStore.run(i=>f.service.projection.apply(i,f.a.id,remoteMessage({chatId:'other@g.us',externalId:'OTHER',aliases:['OTHER']}),f.clock().toISOString()));
      await expect(f.request('Resposta',foreign.id)).rejects.toMatchObject({code:'QUOTE_UNAVAILABLE'});
      const cancel=await f.request();await f.send.cancel(f.owner,f.a.id,cancel.id);await f.drain();expect(f.gateway.sends).toHaveLength(0);
      const logout=await f.request();await f.store.repositories.sessions.revoke(f.hash);await f.drain();expect((await f.send.store.get(f.a.id,logout.id))?.status).toBe('cancelled');expect(f.gateway.sends).toHaveLength(0);
    }finally{await f.close();}
  });
  it('keeps a timeout uncertain and never retries on worker redelivery; definitive rejection remains failed',async()=>{
    const f=await setup();try{
      f.gateway.error='SEND_RESULT_UNKNOWN';const c=await f.request();await f.drain();expect((await f.send.store.get(f.a.id,c.id))?.status).toBe('unknown');
      await expect(f.send.cancel(f.owner,f.a.id,c.id)).rejects.toMatchObject({code:'SEND_ALREADY_STARTED'});
      await f.connection.db.updateTable('jobs').set({status:'pending',available_at:f.clock().toISOString()}).where('type','=','send-text').execute();await f.drain();expect(f.gateway.sends).toHaveLength(1);
      await f.send.reconcile(f.owner,f.a.id,c.id);expect(f.gateway.sends).toHaveLength(1);
      f.gateway.error='SEND_REJECTED';const rejected=await f.request();await f.drain();expect((await f.send.store.get(f.a.id,rejected.id))?.status).toBe('failed');
    }finally{await f.close();}
  });
  it('recovers durable queued commands after reopening SQLite and never repeats an attempt interrupted after start',async()=>{
    const f=await setup();let reopened:ReturnType<typeof openDatabase>|undefined;
    try{
      const queued=await f.request('Persistida'),interrupted=await f.request('Tentativa interrompida');
      await f.send.store.patch(f.a.id,interrupted.id,'sending',null,f.clock().toISOString());
      await f.service.stop();await f.connection.close();reopened=openDatabase(f.path);await migrate(reopened);
      // The real persistence is reopened; a separate read gateway retains the simulated managed session.
      const read=new FakeGateway();read.sessions.set(f.a.externalSessionId,{name:f.a.externalSessionId,status:'WORKING',metadata:{'myzap.accountId':f.a.id,'myzap.creationOperationId':f.a.creationOperationId},pairingCode:true});
      const worker=new ConnectionService(integrationStore(reopened.db),f.config.integration,read,f.clock);
      const send=new OutboundService(outboundStore(reopened.db),worker,f.gateway,()=>f.clock().toISOString());worker.onSendJob=j=>send.process(j);
      for(let i=0;i<20;i++)if(!await worker.tick())break;
      expect((await send.store.get(f.a.id,queued.id))?.status).toBe('sent');expect((await send.store.get(f.a.id,interrupted.id))?.status).toBe('unknown');expect(f.gateway.sends).toHaveLength(1);
      await worker.stop();
    }finally{await reopened?.close();await f.close();}
  });
  it('resolves numbers without sending, binds only provider-proven aliases and retains empty chats',async()=>{
    const f=await setup();try{
      expect(newConversationSchema.parse({phoneNumber:'+1 (202) 555-0123'}).phoneNumber).toBe('+12025550123');
      expect(()=>newConversationSchema.parse({phoneNumber:'2025550123'})).toThrow();expect(()=>sendTextSchema.parse({requestKey:randomUUID(),text:' '.repeat(10)})).toThrow();
      const lid=await f.integrationStore.putConversation({id:randomUUID(),accountId:f.a.id,externalId:'12345@lid',kind:'direct',name:'Contato sintético',activityAt:f.clock().toISOString(),createdAt:f.clock().toISOString()});
      f.gateway.phoneResult={chatId:'12025550123@c.us',aliases:['12025550123@c.us','12345@lid']};
      const first=await f.send.newConversation(f.owner,f.a.id,'+12025550123'),again=await f.send.newConversation(f.owner,f.a.id,'+12025550123');
      expect(first.id).toBe(lid.id);expect(again.id).toBe(first.id);expect(f.gateway.sends).toHaveLength(0);
      expect((await f.integrationStore.pageConversations(f.a.id,30)).filter(c=>c.id===lid.id)).toHaveLength(1);
      f.gateway.phoneResult=null;await expect(f.send.newConversation(f.owner,f.a.id,'+12025550199')).rejects.toMatchObject({code:'PHONE_NOT_REGISTERED'});
    }finally{await f.close();}
  });
  it('rechecks remote ownership and rejects disabled sending without touching the provider send endpoint',async()=>{
    const f=await setup();try{
      const c=await f.request();
      // Altering the creation correlation proves that matching session name alone is insufficient.
      const read=new FakeGateway();
      read.sessions.set(f.a.externalSessionId,{name:f.a.externalSessionId,status:'WORKING',metadata:{},pairingCode:false});
      const connection=new ConnectionService(f.integrationStore,f.config.integration,read,f.clock),send=new OutboundService(f.send.store,connection,f.gateway,()=>f.clock().toISOString());connection.onSendJob=j=>send.process(j);
      for(let n=0;n<10;n++)if(!await connection.tick())break;
      expect((await send.store.get(f.a.id,c.id))?.lastError).toBe('SESSION_CONFLICT');expect(f.gateway.sends).toHaveLength(0);await connection.stop();
      f.config.integration.sendEnabled=false;await expect(f.request()).rejects.toMatchObject({code:'CAPABILITY_UNSUPPORTED'});
    }finally{await f.close();}
  });
});

describe('stage 5A authenticated HTTP and transport',()=>{
  it('authorizes accounts, hides session hashes, preserves idempotency and cancels on logout',async()=>{
    const f=await setup(),{app}=buildApp(f.config,f.connection,{clock:f.clock,logger:false,autoWorker:false,gateway:new FakeGateway(),textGateway:f.gateway});
    try{
      const url=`/api/accounts/${f.a.id}/conversations/${f.m.conversationId}/send-text`,headers={cookie:'myzap_dev_session='+f.secret,origin:f.config.origin,'content-type':'application/json'},payload={requestKey:randomUUID(),text:'API test'};
      expect((await app.inject({method:'POST',url,payload,headers:{origin:f.config.origin}})).statusCode).toBe(401);
      expect((await app.inject({method:'POST',url,payload,headers:{...headers,origin:'https://foreign.test'}})).statusCode).toBe(403);
      const r=await app.inject({method:'POST',url,payload,headers});expect(r.statusCode).toBe(202);expect(r.json().status).toBe('queued');expect(r.body).not.toContain(f.hash);
      const again=await app.inject({method:'POST',url,payload,headers});expect(again.json().id).toBe(r.json().id);
      const conflict=await app.inject({method:'POST',url,payload:{...payload,text:'Changed'},headers});expect(conflict.statusCode).toBe(409);
      const key=await app.inject({url:`/api/accounts/${f.a.id}/send-commands/by-key/${payload.requestKey}`,headers});expect(key.json().id).toBe(r.json().id);
      const wrong=await app.inject({url:`/api/accounts/${randomUUID()}/send-commands/${r.json().id}`,headers});expect(wrong.statusCode).toBe(404);
      expect((await app.inject({method:'POST',url,payload:{requestKey:randomUUID(),text:'x'.repeat(4001)},headers})).statusCode).toBe(400);
      const unicode=await app.inject({method:'POST',url,payload:{requestKey:randomUUID(),text:'漢'.repeat(4000)},headers});expect(unicode.statusCode).toBe(202);
      await app.inject({method:'POST',url:'/api/auth/logout',payload:{},headers});expect((await f.send.store.get(f.a.id,r.json().id))?.status).toBe('cancelled');
    }finally{await app.close();await f.close();}
  });
  it('uses only allowlisted text/lookup operations, classifies uncertain responses and has independent send/provision flags',async()=>{
    const f=await setup();try{
      const calls:{url:string;init:RequestInit}[]=[];let status=200,reply:unknown={id:'true_test@lid_REMOTE'};
      const gateway=new WahaTextGateway({...f.config.integration,provisioning:false},async(url,init)=>{calls.push({url,init});return Response.json(reply,{status});});
      expect(await gateway.sendText(f.a,'test@lid','Texto','false_test@lid_ORIGINAL')).toEqual({id:'true_test@lid_REMOTE'});
      expect(JSON.parse(calls[0].init.body as string)).toEqual({session:f.a.externalSessionId,chatId:'test@lid',text:'Texto',linkPreview:false,reply_to:'false_test@lid_ORIGINAL'});
      expect(calls[0].init.redirect).toBe('error');status=500;await expect(gateway.sendText(f.a,'test@lid','Texto',null)).rejects.toMatchObject({code:'SEND_RESULT_UNKNOWN'});
      status=400;await expect(gateway.sendText(f.a,'test@lid','Texto',null)).rejects.toMatchObject({code:'SEND_REJECTED'});
      status=200;reply={};await expect(gateway.sendText(f.a,'test@lid','Texto',null)).rejects.toMatchObject({code:'SEND_RESULT_UNKNOWN'});
      reply={numberExists:true,chatId:'12345@lid',pn:'12025550123@c.us'};expect(await gateway.resolvePhone(f.a,'+12025550123')).toEqual({chatId:'12345@lid',aliases:['12345@lid','12025550123@c.us']});expect(calls.at(-1)?.init.method).toBe('GET');
      reply={numberExists:false};expect(await gateway.resolvePhone(f.a,'+12025550199')).toBeNull();
    }finally{await f.close();}
  });
});
