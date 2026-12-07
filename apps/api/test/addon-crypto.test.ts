import {describe,it,expect} from 'vitest';
import {createCipheriv,hkdfSync} from 'node:crypto';
import {recoverAddon} from '../src/integration/addon-crypto.js';
import {normalizeMessage} from '../src/integration/normalize.js';
import {WahaGateway} from '../src/integration/gateway.js';
import {repairAddonContent} from '../src/integration/repair-addon-content.js';
import {integrationFixture,remoteMessage} from './integration-fixture.js';
import type {Gateway,RemoteMessage} from '../src/integration/model.js';

const secret=Buffer.alloc(32,7),owner='original@lid',sender='sender@lid',chat='group@g.us';
function varint(n:number):Buffer{const bytes=[];do{let b=n%128;n=Math.floor(n/128);if(n)b|=128;bytes.push(b);}while(n);return Buffer.from(bytes);}
const field=(number:number,value:Buffer|string)=>{const b=Buffer.from(value);return Buffer.concat([varint(number*8+2),varint(b.length),b]);};
function encrypted(type:'reaction'|'comment',text:string,id='ADDON',plain?:Buffer){
  const useCase=type==='reaction'?'Enc Reaction':'Enc Comment';
  const key=Buffer.from(hkdfSync('sha256',secret,Buffer.alloc(0),Buffer.from('ORIGINAL'+owner+sender+useCase),32)),iv=Buffer.alloc(12,5);
  const body=plain??(type==='reaction'?field(2,text):field(6,field(1,text)));
  const cipher=createCipheriv('aes-256-gcm',key,iv),payload=Buffer.concat([cipher.update(body),cipher.final(),cipher.getAuthTag()]);
  return {id:`false_${chat}_${id}`,fromMe:false,participant:sender,timestamp:1796644800,_data:{Info:{Chat:chat,ID:id,Sender:sender,SenderAlt:'123456@s.whatsapp.net',IsGroup:true},Message:{[type==='reaction'?'encReactionMessage':'encCommentMessage']:{targetMessageKey:{remoteJID:chat,ID:'ORIGINAL',participant:owner},encIV:iv.toString('base64'),encPayload:payload.toString('base64')}}}};
}
const original=()=>({id:`false_${chat}_ORIGINAL`,fromMe:false,body:'Synthetic publication',_data:{Info:{Chat:chat,Sender:owner},Message:{conversation:'Synthetic publication',messageContextInfo:{messageSecret:secret.toString('base64')}}}});

describe('authenticated addon recovery',()=>{
  it('decodes emojis, removed reactions, conversation and extended-text comments',()=>{
    for(const [type,text] of [['reaction','👍'],['reaction',''],['comment','Comentário sintético']] as const){
      const m=normalizeMessage(encrypted(type,text));expect(recoverAddon(m,original())).toMatchObject({type,body:text,contentUnavailable:false,encryptedAddon:undefined});
    }
    expect(recoverAddon(normalizeMessage(encrypted('comment','', 'TEXT',field(1,'Texto simples'))),original()).body).toBe('Texto simples');
  });
  it('rejects tampering, incorrect identities, missing secrets and malformed protobuf without leaking content',()=>{
    const m=normalizeMessage(encrypted('reaction','👍'));
    const damaged={...m,encryptedAddon:{...m.encryptedAddon!,payload:Buffer.from(m.encryptedAddon!.payload)}};damaged.encryptedAddon.payload[0]^=1;
    for(const candidate of [damaged,{...m,encryptedAddon:{...m.encryptedAddon!,senders:['foreign@lid']}}])expect(recoverAddon(candidate,original()).body).toBeNull();
    expect(recoverAddon(m,{...original(),_data:{Info:{Chat:chat,Sender:owner},Message:{}}}).body).toBeNull();
    expect(recoverAddon(normalizeMessage(encrypted('comment','','BAD',Buffer.from([0x0a,0xff]))),original()).contentUnavailable).toBe(true);
    expect(recoverAddon(normalizeMessage(encrypted('reaction','','UTF8',field(2,Buffer.from([0xff])))),original()).contentUnavailable).toBe(true);
    const oversized=encrypted('reaction','👍');Object.assign(oversized._data.Message.encReactionMessage!,{encPayload:'A'.repeat(400000)});expect(normalizeMessage(oversized).encryptedAddon).toBeUndefined();
  });
  it('uses one scoped GET without media downloads, refuses mismatched originals and supports read-only mode',async()=>{
    const f=await integrationFixture();try{
      const a=await f.connected(),calls:{url:string;method:string|undefined}[]=[];let response:unknown=original();
      const gateway=new WahaGateway({...f.config.integration,provisioning:false},async(url,init)=>{calls.push({url:String(url),method:init?.method});return new Response(JSON.stringify(response),{status:200});});
      const m=normalizeMessage(encrypted('reaction','👍'));
      expect((await gateway.recoverMessage(a,m)).body).toBe('👍');expect(calls[0]).toEqual({url:`https://provider.test/api/${a.externalSessionId}/chats/group%40g.us/messages/ORIGINAL?downloadMedia=false`,method:'GET'});
      response={...original(),id:`false_${chat}_WRONG`};expect((await gateway.recoverMessage(a,m)).contentUnavailable).toBe(true);
      response={...original(),_data:{...original()._data,Info:{Chat:'foreign@g.us',Sender:owner}}};expect((await gateway.recoverMessage(a,m)).body).toBeNull();
      response={...original(),_data:{...original()._data,IsViewOnce:true}};expect((await gateway.recoverMessage(a,m)).body).toBeNull();
      gateway.close();expect(calls.every(c=>c.method==='GET')).toBe(true);
    }finally{await f.close();}
  });
  it('recovers webhook content before projection without persisting secrets or creating receipt commands',async()=>{
    const f=await integrationFixture();try{
      const a=await f.connected();Object.assign(f.gateway,{async recoverMessage(_a:unknown,m:RemoteMessage){return recoverAddon(m,original());}});
      const signed=f.signed(a,'message.any',encrypted('comment','Comentário sintético'),'crypto-event');
      await f.service.ingest('test',a.id,signed.bytes,'sha512',signed.signature);for(let i=0;i<5;i++)if(!await f.service.tick())break;
      const c=(await f.integrationStore.conversation(a.id,chat))!,m=(await f.integrationStore.message(a.id,c.id,'ADDON'))!;
      expect(m).toMatchObject({body:'Comentário sintético',contentState:'available',type:'comment'});
      const rows=await f.connection.db.selectFrom('incoming_events').select('payload').execute();expect(JSON.stringify(rows)).not.toContain(secret.toString('base64'));
      expect(JSON.stringify(await f.connection.db.selectFrom('messages').selectAll().execute())).not.toContain('encryptedAddon');
      expect(await f.connection.db.selectFrom('receipt_commands').selectAll().execute()).toEqual([]);
    }finally{await f.close();}
  });
  it('budgets snapshot recovery and skips decoded messages on subsequent syncs',async()=>{
    const f=await integrationFixture();try{
      const a=await f.connected();let calls=0;
      Object.assign(f.gateway,{async recoverMessage(_a:unknown,m:RemoteMessage){calls++;return recoverAddon(m,original());}});
      f.gateway.conversations=[{externalId:chat,kind:'group',name:'Synthetic group',activityAt:f.clock().toISOString()}];
      f.gateway.messages.set(chat,Array.from({length:9},(_,i)=>normalizeMessage(encrypted('reaction','👍','SNAPSHOT'+i))));
      await f.service.tick();expect(calls).toBe(8);
      const c=(await f.integrationStore.conversation(a.id,chat))!;expect((await f.integrationStore.pageMessages(a.id,c.id,20)).filter(m=>m.body==='👍')).toHaveLength(8);
      await f.service.requestSync(f.owner,a.id);await f.service.tick();expect(calls).toBe(9);expect((await f.integrationStore.pageMessages(a.id,c.id,20)).filter(m=>m.body==='👍')).toHaveLength(9);
    }finally{await f.close();}
  });
  it('repairs history idempotently while preserving events, IDs, acknowledgements and local reads',async()=>{
    const f=await integrationFixture();try{
      const a=await f.connected(),now=f.clock().toISOString();
      await f.integrationStore.run(tx=>f.service.projection.apply(tx,a.id,remoteMessage({externalId:'ORIGINAL',aliases:['ORIGINAL'],chatId:chat}),now));
      const signed=f.signed(a,'message.any',encrypted('reaction','👍'),'historical-crypto');await f.service.ingest('test',a.id,signed.bytes,'sha512',signed.signature);for(let i=0;i<5;i++)if(!await f.service.tick())break;
      const c=(await f.integrationStore.conversation(a.id,chat))!,before=(await f.integrationStore.message(a.id,c.id,'ADDON'))!;
      await f.connection.db.insertInto('local_read_states').values({account_id:a.id,message_id:before.id,seen_at:now}).execute();
      const events=await f.connection.db.selectFrom('incoming_events').selectAll().execute();
      Object.assign(f.gateway,{async recoverMessage(_a:unknown,m:RemoteMessage){return recoverAddon(m,original());}});
      expect(await repairAddonContent(f.connection,f.config,f.gateway as Gateway)).toMatchObject({reactions:1,comments:0,unavailable:0});
      expect(await f.integrationStore.messageById(a.id,before.id)).toEqual({...before,body:'👍',contentState:'available'});
      expect(await f.connection.db.selectFrom('incoming_events').selectAll().execute()).toEqual(events);
      expect((await f.connection.db.selectFrom('local_read_states').selectAll().execute())[0].seen_at).toBe(now);
      expect(await repairAddonContent(f.connection,f.config,f.gateway as Gateway)).toMatchObject({examined:0,reactions:0});
      expect(await f.connection.db.selectFrom('receipt_commands').selectAll().execute()).toEqual([]);
    }finally{await f.close();}
  });
});
