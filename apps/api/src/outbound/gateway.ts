import type {Config} from '../config.js';
import {IntegrationError,record,requireManaged,type ManagedAccount} from '../integration/model.js';
import {boundedBody,type HttpTransport} from '../integration/gateway.js';
import {canonicalChatId,canonicalId} from '../integration/normalize.js';

export interface TextGateway {
  sendText(account:ManagedAccount,chat:string,text:string,replyTo:string|null):Promise<{id:string}>;
  resolvePhone(account:ManagedAccount,phone:string):Promise<{chatId:string;aliases:string[]}|null>;
}
export class WahaTextGateway implements TextGateway {
  constructor(private config:Config['integration'],private transport:HttpTransport=(url,init)=>fetch(url,init)){}
  private authorize(a:ManagedAccount){requireManaged(a);if(!this.config.enabled||!this.config.sendEnabled)throw new IntegrationError('CAPABILITY_UNSUPPORTED');if(a.providerId!==this.config.providerId)throw new IntegrationError('UNMANAGED_ACCOUNT');}
  async sendText(a:ManagedAccount,chat:string,text:string,replyTo:string|null){
    this.authorize(a);
    try{
      const signal=AbortSignal.timeout(10000);
      const r=await this.transport(this.config.baseUrl+'/api/sendText',{method:'POST',headers:{'X-Api-Key':this.config.apiKey,'Content-Type':'application/json'},redirect:'error',signal,
        body:JSON.stringify({session:a.externalSessionId,chatId:chat,text,linkPreview:false,...(replyTo?{reply_to:replyTo}:{})})});
      // Only definitive rejection is safe to label failed; 5xx/408/invalid 2xx may follow a send.
      if([400,401,403,404,405,409,413,415,422,429].includes(r.status)){await r.body?.cancel();throw new IntegrationError('SEND_REJECTED');}
      if(!r.ok){await r.body?.cancel();throw new IntegrationError('SEND_RESULT_UNKNOWN');}
      const p=record(JSON.parse((await boundedBody(r,256*1024,signal)).toString('utf8')));
      if(typeof p.id!=='string'||!p.id||p.id.length>512||/[\s\x00-\x1f]/.test(p.id)||!canonicalId(p.id))throw new IntegrationError('SEND_RESULT_UNKNOWN');
      const serialized=/^(true|false)_([^_]+@[^_]+)_/.exec(p.id);
      // The service checks chat identity using proven PN/LID aliases, not string equality.
      if(serialized&&serialized[1]!=='true')throw new IntegrationError('SEND_RESULT_UNKNOWN');
      return {id:p.id};
    }catch(e){if(e instanceof IntegrationError&&e.code==='SEND_REJECTED')throw e;throw new IntegrationError('SEND_RESULT_UNKNOWN');}
  }
  async resolvePhone(a:ManagedAccount,phone:string){
    this.authorize(a);if(!/^\+[1-9][0-9]{7,14}$/.test(phone))throw new IntegrationError('INVALID_REQUEST');
    try{
      const signal=AbortSignal.timeout(10000),q=new URLSearchParams({phone:phone.slice(1),session:a.externalSessionId});
      const r=await this.transport(this.config.baseUrl+'/api/contacts/check-exists?'+q,{method:'GET',headers:{'X-Api-Key':this.config.apiKey},redirect:'error',signal});
      if(r.status===404||r.status===501){await r.body?.cancel();throw new IntegrationError('CAPABILITY_UNSUPPORTED');}
      if(!r.ok){await r.body?.cancel();throw new IntegrationError('PROVIDER_UNAVAILABLE');}
      const p=record(JSON.parse((await boundedBody(r,65536,signal)).toString('utf8')));
      if(p.numberExists===false)return null;
      if(p.numberExists!==true||typeof p.chatId!=='string'||!/^\d{1,32}@(c\.us|lid|s\.whatsapp\.net)$/.test(p.chatId))throw new IntegrationError('PROVIDER_RESPONSE_INVALID');
      const aliases=[canonicalChatId(p.chatId)];
      if(typeof p.pn==='string'&&/^\d{8,15}@(c\.us|s\.whatsapp\.net)$/.test(p.pn))aliases.push(canonicalChatId(p.pn));
      // Input number is not an alias proof: the provider may resolve Brazilian numbering variants.
      return {chatId:canonicalChatId(p.chatId),aliases:[...new Set(aliases)]};
    }catch(e){if(e instanceof IntegrationError)throw e;throw new IntegrationError('PROVIDER_UNAVAILABLE');}
  }
}
