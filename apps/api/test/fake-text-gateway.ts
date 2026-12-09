import {randomUUID} from 'node:crypto';
import type {TextGateway} from '../src/outbound/gateway.js';
import {IntegrationError,type ManagedAccount} from '../src/integration/model.js';

export class FakeTextGateway implements TextGateway {
  sends:{account:string;chat:string;text:string;replyTo:string|null;id:string}[]=[];
  lookups:string[]=[];
  onSend?:(a:ManagedAccount,chat:string,text:string,replyTo:string|null)=>Promise<void>;
  error:string|null=null;
  phoneResult:{chatId:string;aliases:string[]}|null={chatId:'12025550123@c.us',aliases:['12025550123@c.us']};
  async sendText(a:ManagedAccount,chat:string,text:string,replyTo:string|null){const id=`true_${chat}_${randomUUID().replaceAll('-','')}`;this.sends.push({account:a.id,chat,text,replyTo,id});await this.onSend?.(a,chat,text,replyTo);if(this.error)throw new IntegrationError(this.error);return {id};}
  async resolvePhone(_a:ManagedAccount,phone:string){this.lookups.push(phone);return this.phoneResult;}
}
