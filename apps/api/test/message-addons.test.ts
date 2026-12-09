import {describe,it,expect} from 'vitest';
import {randomUUID,randomBytes} from 'node:crypto';
import {integrationFixture,remoteMessage} from './integration-fixture.js';
import {normalizeMessage} from '../src/integration/normalize.js';
import {repairMessageKinds} from '../src/integration/repair-message-kinds.js';
import {buildApp} from '../src/app.js';
import {tokenHash} from '../src/auth.js';

const payload=(message:Record<string,unknown>)=>({id:'false_group@g.us_ADDON',fromMe:false,participant:'sender@lid',timestamp:1796644800,_data:{Info:{Chat:'group@g.us',Sender:'sender@lid',PushName:'Synthetic sender',IsGroup:true},Message:message}});
const target={remoteJID:'group@g.us',ID:'ORIGINAL'};

describe('reactions and comments',()=>{
  it('recognizes album headers without creating a fictitious attachment or exposing view-once content',()=>{
    expect(normalizeMessage(payload({albumMessage:{expectedImageCount:2,expectedVideoCount:0}}))).toMatchObject({type:'album',body:'Álbum · 2 fotos',mimeType:null,unsupported:false});
    expect(normalizeMessage(payload({albumMessage:{expectedImageCount:1,expectedVideoCount:1}}))).toMatchObject({type:'album',body:'Álbum · 1 foto e 1 vídeo'});
    expect(normalizeMessage({...payload({albumMessage:{expectedImageCount:2}}),_data:{IsViewOnce:true,Message:{albumMessage:{expectedImageCount:2}}}})).toMatchObject({type:'unsupported',body:null});
  });
  it('repairs a legacy album header once, preserving message identity and timestamps',async()=>{
    const f=await integrationFixture();try{
      const a=await f.connected();
      const event=f.signed(a,'message.any',payload({albumMessage:{expectedImageCount:2}}),'legacy-album');
      await f.service.ingest('test',a.id,event.bytes,'sha512',event.signature);for(let i=0;i<6;i++)if(!await f.service.tick())break;
      const c=(await f.integrationStore.conversation(a.id,'group@g.us'))!,m=(await f.integrationStore.message(a.id,c.id,'ADDON'))!;
      await f.integrationStore.putMessage({...m,type:'unsupported',contentState:'unsupported',body:null},[]);
      expect(await repairMessageKinds(f.connection)).toMatchObject({albums:1,reactions:0,comments:0});
      expect(await f.integrationStore.messageById(a.id,m.id)).toMatchObject({id:m.id,type:'album',body:'Álbum · 2 fotos',sentAt:m.sentAt,ingestedAt:m.ingestedAt,contentState:'available'});
      expect(await repairMessageKinds(f.connection)).toMatchObject({albums:0});
      expect(await f.integrationStore.messageMedia(a.id,m.id)).toBeUndefined();
    }finally{await f.close();}
  });
  it('returns quoted photo metadata outside the message page and redacts revoked or foreign originals',async()=>{
    const f=await integrationFixture(),{app}=buildApp(f.config,f.connection,{clock:f.clock,logger:false,gateway:f.gateway,autoWorker:false});
    try{
      const a=await f.connected(),now=f.clock().toISOString();
      const original=remoteMessage({chatId:'group@g.us',externalId:'PHOTO',aliases:['PHOTO'],type:'image',body:null,mimeType:'image/png',sentAt:'2026-12-01T12:00:00.000Z'});
      const photo=await f.integrationStore.run(tx=>f.service.projection.apply(tx,a.id,original,now));
      const reply=await f.integrationStore.run(tx=>f.service.projection.apply(tx,a.id,remoteMessage({chatId:'group@g.us',externalId:'REPLY',aliases:['REPLY'],body:'Photo reply',replyTo:'PHOTO'}),now));
      const asset=(await f.integrationStore.messageMedia(a.id,photo.id))!;
      const secret=randomBytes(32).toString('base64url');await f.store.repositories.sessions.create({id:randomUUID(),userId:f.owner,tokenHash:tokenHash(secret),createdAt:now,expiresAt:new Date(f.clock().getTime()+86400000).toISOString()});
      const url=`/api/accounts/${a.id}/conversations/${photo.conversationId}/messages?limit=1`,headers={cookie:'myzap_dev_session='+secret};
      expect((await app.inject({url,headers})).json().items[0].quotedMessage).toMatchObject({id:photo.id,type:'image',body:null,mediaId:asset.id,contentState:'available'});
      await f.integrationStore.run(tx=>f.service.projection.apply(tx,a.id,original,now,'message.revoked'));
      expect((await app.inject({url,headers})).json().items[0].quotedMessage).toMatchObject({contentState:'revoked',body:null,mediaId:null});
      const foreign=await f.integrationStore.run(tx=>f.service.projection.apply(tx,a.id,remoteMessage({chatId:'other@g.us',externalId:'FOREIGN',aliases:['FOREIGN']}),now));
      await f.integrationStore.putMessage({...reply,replyTo:foreign.externalId},[]);
      expect((await app.inject({url,headers})).json().items[0].quotedMessage).toBeNull();
    }finally{await app.close();await f.close();}
  });
  it('recognizes cipher and plaintext formats without guessing content or cross-chat targets',()=>{
    const encrypted=normalizeMessage(payload({encReactionMessage:{targetMessageKey:target,encPayload:'synthetic ciphertext'}}));
    expect(encrypted).toMatchObject({type:'reaction',body:null,replyTo:'ORIGINAL',unsupported:false,contentUnavailable:true});
    expect(normalizeMessage(payload({encCommentMessage:{targetMessageKey:target}}))).toMatchObject({type:'comment',body:null,replyTo:'ORIGINAL',contentUnavailable:true});
    expect(normalizeMessage(payload({reactionMessage:{key:{remoteJid:'group@g.us',id:'ORIGINAL'},text:'👍'}}))).toMatchObject({type:'reaction',body:'👍',replyTo:'ORIGINAL',contentUnavailable:false});
    expect(normalizeMessage(payload({reactionMessage:{key:target,text:''}}))).toMatchObject({type:'reaction',body:'',contentUnavailable:false});
    expect(normalizeMessage(payload({commentMessage:{targetMessageKey:target,message:{extendedTextMessage:{text:'Synthetic comment'}}}}))).toMatchObject({type:'comment',body:'Synthetic comment'});
    expect(normalizeMessage(payload({encReactionMessage:{targetMessageKey:{...target,remoteJID:'foreign@g.us'}}})).replyTo).toBeNull();
    expect(normalizeMessage({...payload({encReactionMessage:{targetMessageKey:target}}),_data:{IsViewOnce:true,Message:{encReactionMessage:{targetMessageKey:target}}}})).toMatchObject({type:'unsupported',body:null,replyTo:null});
  });
  it('preserves decoded content against encrypted snapshots and keeps revocations authoritative',async()=>{
    const f=await integrationFixture();try{
      const a=await f.connected(),now=f.clock().toISOString();
      const cipher=normalizeMessage(payload({encCommentMessage:{targetMessageKey:target}}));
      const first=await f.integrationStore.run(tx=>f.service.projection.apply(tx,a.id,cipher,now));
      expect(first.contentState).toBe('unavailable');
      const plain=normalizeMessage(payload({commentMessage:{targetMessageKey:target,message:{conversation:'Synthetic decoded text'}}}));
      const decoded=await f.integrationStore.run(tx=>f.service.projection.apply(tx,a.id,plain,now));expect(decoded.id).toBe(first.id);expect(decoded.body).toBe('Synthetic decoded text');
      const replay=await f.integrationStore.run(tx=>f.service.projection.apply(tx,a.id,cipher,now));expect(replay.body).toBe(decoded.body);expect(replay.contentState).toBe('available');
      await f.integrationStore.run(tx=>f.service.projection.apply(tx,a.id,plain,now,'message.revoked'));
      const revoked=await f.integrationStore.run(tx=>f.service.projection.apply(tx,a.id,plain,now));expect(revoked.body).toBeNull();expect(revoked.contentState).toBe('revoked');
    }finally{await f.close();}
  });
  it('reclassifies legacy history without changing IDs, events, timestamps or acknowledgement state',async()=>{
    const f=await integrationFixture();try{
      const a=await f.connected(),now=f.clock().toISOString();
      await f.integrationStore.run(tx=>f.service.projection.apply(tx,a.id,remoteMessage({chatId:'group@g.us',externalId:'ORIGINAL',aliases:['ORIGINAL']}),now));
      const event=f.signed(a,'message.any',payload({encReactionMessage:{targetMessageKey:target}}),'legacy-addon');
      await f.service.ingest('test',a.id,event.bytes,'sha512',event.signature);for(let i=0;i<6;i++)if(!await f.service.tick())break;
      const c=(await f.integrationStore.conversation(a.id,'group@g.us'))!,m=(await f.integrationStore.message(a.id,c.id,'ADDON'))!;
      await f.integrationStore.putMessage({...m,type:'unsupported',contentState:'unsupported',replyTo:null},[]);
      const events=await f.connection.db.selectFrom('incoming_events').selectAll().execute();
      expect(await repairMessageKinds(f.connection)).toMatchObject({reactions:1,comments:0,linked:1});
      const updated=(await f.integrationStore.messageById(a.id,m.id))!;expect(updated).toMatchObject({id:m.id,sentAt:m.sentAt,ingestedAt:m.ingestedAt,ack:m.ack,type:'reaction',contentState:'unavailable',replyTo:'ORIGINAL'});
      expect(await f.connection.db.selectFrom('incoming_events').selectAll().execute()).toEqual(events);
      expect(await repairMessageKinds(f.connection)).toMatchObject({reactions:0,comments:0});
      expect(await f.connection.db.selectFrom('receipt_commands').selectAll().execute()).toEqual([]);
    }finally{await f.close();}
  });
  it('returns a scoped publication excerpt outside the page and redacts a revoked original',async()=>{
    const f=await integrationFixture(),{app}=buildApp(f.config,f.connection,{clock:f.clock,logger:false,gateway:f.gateway,autoWorker:false});
    try{
      const a=await f.connected(),now=f.clock().toISOString();
      const original=remoteMessage({chatId:'group@g.us',externalId:'ORIGINAL',aliases:['ORIGINAL'],type:'comment',body:'Synthetic original',sentAt:'2026-12-01T12:00:00.000Z'});
      const saved=await f.integrationStore.run(tx=>f.service.projection.apply(tx,a.id,original,now));
      await f.integrationStore.run(tx=>f.service.projection.apply(tx,a.id,normalizeMessage(payload({encCommentMessage:{targetMessageKey:target}})),now));
      const secret=randomBytes(32).toString('base64url');await f.store.repositories.sessions.create({id:randomUUID(),userId:f.owner,tokenHash:tokenHash(secret),createdAt:now,expiresAt:new Date(f.clock().getTime()+86400000).toISOString()});
      const url=`/api/accounts/${a.id}/conversations/${saved.conversationId}/messages?limit=1`,headers={cookie:'myzap_dev_session='+secret};
      expect((await app.inject({url})).statusCode).toBe(401);
      const response=await app.inject({url,headers});expect(response.statusCode).toBe(200);expect(response.json().items).toHaveLength(1);expect(response.json().items[0].publication).toMatchObject({id:saved.id,body:'Synthetic original'});
      await f.integrationStore.run(tx=>f.service.projection.apply(tx,a.id,original,now,'message.revoked'));
      const redacted=(await app.inject({url,headers})).json().items[0].publication;expect(redacted).toMatchObject({body:null,contentState:'revoked'});
      const foreign=await f.integrationStore.run(tx=>f.service.projection.apply(tx,a.id,remoteMessage({chatId:'other@g.us',externalId:'FOREIGN',aliases:['FOREIGN'],body:'Not in this conversation'}),now));
      const addon=(await f.integrationStore.message(a.id,saved.conversationId,'ADDON'))!;await f.integrationStore.putMessage({...addon,replyTo:foreign.externalId},[]);
      expect((await app.inject({url,headers})).json().items[0].publication).toBeNull();
    }finally{await app.close();await f.close();}
  });
});
