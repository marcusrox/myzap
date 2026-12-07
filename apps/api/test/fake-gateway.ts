import { IntegrationError, requireManaged, type Gateway, type ManagedAccount, type RemoteSession, type RemoteConversation, type RemoteMessage, type SessionConfiguration } from '../src/integration/model.js';
export const fakePng='iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a83sAAAAASUVORK5CYII=';
export class FakeGateway implements Gateway {
  sessions=new Map<string,RemoteSession>(); configurations:SessionConfiguration[]=[];
  calls:{action:string;session:string}[]=[];conversations:RemoteConversation[]=[];messages=new Map<string,RemoteMessage[]>();
  bytes=Buffer.from('synthetic media');mimeType='audio/ogg; codecs=opus';
  onCreate?: (a:ManagedAccount,c:SessionConfiguration)=>Promise<void>;
  onDownload?:()=>Promise<void>;onQr?: (a:ManagedAccount)=>void;
  onListMessages?:(a:ManagedAccount,chat:string)=>Promise<void>;
  timeoutAfterCreate=false;unavailable=false;
  private call(action:string,a:ManagedAccount){requireManaged(a);if(this.unavailable)throw new IntegrationError('PROVIDER_UNAVAILABLE',true);this.calls.push({action,session:a.externalSessionId});}
  async getSession(a:ManagedAccount){this.call('get',a);const r=this.sessions.get(a.externalSessionId);return r?{...r,metadata:{...r.metadata}}:null;}
  async createReservedSession(a:ManagedAccount,c:SessionConfiguration){this.call('create',a);if(this.sessions.has(c.name))throw new IntegrationError('SESSION_CONFLICT');this.configurations.push(c);this.sessions.set(c.name,{name:c.name,status:'STOPPED',metadata:c.config.metadata,pairingCode:true});await this.onCreate?.(a,c);if(this.timeoutAfterCreate){this.timeoutAfterCreate=false;throw new IntegrationError('PROVIDER_TIMEOUT',true);}}
  async startManagedSession(a:ManagedAccount){this.call('start',a);this.sessions.get(a.externalSessionId)!.status='SCAN_QR_CODE';}
  async restartManagedSession(a:ManagedAccount){this.call('restart',a);this.sessions.get(a.externalSessionId)!.status='SCAN_QR_CODE';}
  async getQr(a:ManagedAccount){this.call('qr',a);this.onQr?.(a);return {qr:{mimeType:'image/png' as const,dataBase64:fakePng},expiresAt:null};}
  async requestPairingCode(a:ManagedAccount,_phone:string){this.call('code',a);return {code:'TEST-CODE',expiresAt:null};}
  async listConversations(a:ManagedAccount,offset:number,limit:number){this.call('chats',a);return this.conversations.slice(offset,offset+limit);}
  async listMessages(a:ManagedAccount,chat:string,offset:number,limit:number){this.call('messages',a);await this.onListMessages?.(a,chat);return (this.messages.get(chat)??[]).slice(offset,offset+limit);}
  async getMessageMedia(a:ManagedAccount,_chat:string,_message:string){this.call('media',a);return {mimeType:this.mimeType,url:'https://provider.test/api/files/synthetic.ogg'};}
  async downloadMedia(a:ManagedAccount,_url:string,max:number,signal?:AbortSignal){this.call('download',a);await this.onDownload?.();if(signal?.aborted)throw new IntegrationError('MEDIA_REVOKED');if(this.bytes.length>max)throw new IntegrationError('MEDIA_TOO_LARGE');return this.bytes;}
}
