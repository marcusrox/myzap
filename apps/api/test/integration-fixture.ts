import { createHmac } from 'node:crypto';
import { fixture, seedUser } from './fixture.js';
import { ConnectionService } from '../src/integration/service.js';
import { integrationStore } from '../src/integration/store.js';
import { webhookKey } from '../src/integration/security.js';
import type { ManagedAccount, RemoteMessage } from '../src/integration/model.js';
import { FakeGateway } from './fake-gateway.js';
export async function integrationFixture(){
  const f=await fixture();const gateway=new FakeGateway();
  const config={...f.config,integration:{...f.config.integration,enabled:true,provisioning:true,providerId:'test',baseUrl:'https://provider.test',apiKey:'synthetic-api-key',masterKey:'ab'.repeat(32),webhookBaseUrl:'https://myzap.test'}};
  const store=integrationStore(f.connection.db);const service=new ConnectionService(store,config.integration,gateway,f.clock,()=>0.5);
  const owner=await seedUser(f.store,'owner@example.test');
  return {...f,config,gateway,integrationStore:store,service,owner,
    async connect(){const {account}=await service.connect(owner);await service.tick();return (await store.account(account.id))!;},
    async connected(){const {account}=await service.connect(owner);await service.tick();gateway.sessions.get(account.externalSessionId)!.status='WORKING';await service.status(owner,account.id);return (await store.account(account.id))!;},
    signed(a:ManagedAccount,event:string,payload:Record<string,unknown>,id:string,extra:Record<string,unknown>={}){
      const bytes=Buffer.from(JSON.stringify({id,event,session:a.externalSessionId,timestamp:f.clock().getTime(),payload,...extra}));
      return {bytes,signature:createHmac('sha512',webhookKey(config.integration.masterKey,a)).update(bytes).digest('hex')};
    },
    async close(){await service.stop();await f.close();},
  };
}
export const remoteMessage=(overrides:Partial<RemoteMessage>={}):RemoteMessage=>({externalId:'MESSAGE-1',aliases:['MESSAGE-1'],chatId:'test@lid',direction:'incoming',participant:null,type:'text',body:'synthetic text',sentAt:'2026-12-06T12:00:00.000Z',replyTo:null,mimeType:null,ack:null,unsupported:false,...overrides});
