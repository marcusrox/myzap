import {createDecipheriv,hkdfSync} from 'node:crypto';
import {record,type EncryptedAddon,type RemoteMessage} from './model.js';

// Wire fields: waE2E.ReactionMessage.text=2; Message.conversation=1;
// Message.extendedTextMessage=6, ExtendedTextMessage.text=1.
// See Whatsmeow msgsecret.go (Enc Reaction/Enc Comment HKDF + AES-256-GCM).
const MAX_BYTES=128*1024;
function bytes(value:unknown):Buffer|null{
  if(typeof value==='string'&&value.length<=MAX_BYTES*2&&/^[A-Za-z0-9+/]*={0,2}$/.test(value))return Buffer.from(value,'base64');
  if(Array.isArray(value)&&value.length<=MAX_BYTES&&value.every(n=>Number.isInteger(n)&&n>=0&&n<=255))return Buffer.from(value);
  return null;
}
function identities(values:unknown[]):string[]{
  return [...new Set(values.filter((v):v is string=>typeof v==='string'&&v.length<160&&/@(?:lid|c\.us|s\.whatsapp\.net)$/.test(v))
    .map(v=>v.replace(/:\d+(?=@)/,'').replace(/@c\.us$/,'@s.whatsapp.net')))];
}
export function encryptedAddon(addon:Record<string,unknown>,info:Record<string,unknown>):EncryptedAddon|undefined{
  const payload=bytes(addon.encPayload),iv=bytes(addon.encIV??addon.encIv),target=record(addon.targetMessageKey);
  if(!payload||payload.length<16||payload.length>MAX_BYTES||!iv||iv.length!==12)return;
  return {payload,iv,senders:identities([info.Sender,info.SenderAlt]),originalSenders:identities([target.participant])};
}
function fields(input:Buffer):Map<number,Buffer>{
  if(input.length>MAX_BYTES)throw new Error('Invalid content');
  let offset=0,count=0;
  const varint=()=>{let n=0,multiplier=1;for(let i=0;i<10;i++){if(offset>=input.length)throw new Error('Invalid content');const b=input[offset++];n+=(b&127)*multiplier;if(!Number.isSafeInteger(n))throw new Error('Invalid content');if(!(b&128))return n;multiplier*=128;}throw new Error('Invalid content');};
  const result=new Map<number,Buffer>();
  while(offset<input.length){
    if(++count>2048)throw new Error('Invalid content');const tag=varint(),field=Math.floor(tag/8),wire=tag%8;if(!field)throw new Error('Invalid content');
    if(wire===0){varint();continue;}
    const length=wire===2?varint():wire===1?8:wire===5?4:-1;
    if(length<0||length>input.length-offset)throw new Error('Invalid content');
    if(wire===2)result.set(field,input.subarray(offset,offset+length));offset+=length;
  }
  return result;
}
function decodeText(plain:Buffer,type:string):string|null{
  const f=fields(plain);let text:Buffer|undefined;
  if(type==='reaction')text=f.get(2)??Buffer.alloc(0);
  else text=f.get(1)??(f.has(6)?fields(f.get(6)!).get(1):undefined);
  if(!text)return null;
  const value=new TextDecoder('utf-8',{fatal:true}).decode(text);
  if(value.length>(type==='reaction'?128:65536))return null;
  return value;
}
export function recoverAddon(message:RemoteMessage,original:unknown):RemoteMessage{
  const encrypted=message.encryptedAddon,p=record(original),raw=record(p._data),info=record(raw.Info),content=record(raw.Message);
  if(!encrypted||!message.replyTo||!['reaction','comment'].includes(message.type))return message;
  const secret=bytes(record(content.messageContextInfo).messageSecret);
  if(!secret)return message;
  try{
    if(secret.length!==32)return message;
    const owners=identities([...encrypted.originalSenders,info.Sender,info.SenderAlt]);
    for(const owner of owners)for(const sender of encrypted.senders){
      const context=message.replyTo+owner+sender+(message.type==='reaction'?'Enc Reaction':'Enc Comment');
      const key=Buffer.from(hkdfSync('sha256',secret,Buffer.alloc(0),Buffer.from(context),32));let plain:Buffer|undefined;
      try{
        const decipher=createDecipheriv('aes-256-gcm',key,encrypted.iv);
        decipher.setAuthTag(encrypted.payload.subarray(-16));
        plain=Buffer.concat([decipher.update(encrypted.payload.subarray(0,-16)),decipher.final()]);
        const body=decodeText(plain,message.type);if(body!==null)return {...message,body,contentUnavailable:false,encryptedAddon:undefined};
      }catch{/* Missing keys, invalid tags or unknown protobuf content stay unavailable. */}
      finally{key.fill(0);plain?.fill(0);}
    }
    return message;
  }finally{secret.fill(0);}
}
