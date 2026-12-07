import {describe,it,expect} from 'vitest';
import {randomUUID,randomBytes} from 'node:crypto';
import {integrationFixture} from './integration-fixture.js';
import {normalizeMessage} from '../src/integration/normalize.js';
import {buildApp} from '../src/app.js';
import {seedUser} from './fixture.js';
import {tokenHash} from '../src/auth.js';

const groupMessage=(overrides:Record<string,unknown>={})=>normalizeMessage({id:'false_group@g.us_NAME1',fromMe:false,participant:'sender@lid',body:'Synthetic group text',timestamp:1796558400,_data:{Info:{Chat:'group@g.us',Sender:'sender@lid',SenderAlt:'peer@s.whatsapp.net',PushName:'Nome sintético',IsGroup:true}},...overrides});

describe('group participant names',()=>{
  it('extracts names only for the actual incoming sender and keeps group identity separate',()=>{
    const m=groupMessage();expect(m.participantName).toBe('Nome sintético');expect(m.participantAliases).toEqual(['peer@c.us']);expect(m.chatAliases).not.toContain('peer@c.us');
    expect(groupMessage({participant:'different@lid'}).participantName).toBeNull();
    expect(groupMessage({participant:'different@lid'}).participantAliases).toEqual([]);
    expect(groupMessage({fromMe:true}).participantName).toBeNull();
  });
  it('serves account-scoped names, preserves stronger/recent names and original participant IDs',async()=>{
    const f=await integrationFixture(),{app}=buildApp(f.config,f.connection,{clock:f.clock,logger:false,gateway:f.gateway,autoWorker:false});
    try{
      const a=await f.connected(),m=groupMessage(),now=f.clock().toISOString();
      const saved=await f.integrationStore.run(tx=>f.service.projection.apply(tx,a.id,m,now));
      expect(saved.participant).toBe('sender@lid');
      expect(await f.integrationStore.participantName(a.id,'peer@s.whatsapp.net')).toBe('Nome sintético');
      const initialRevision=(await f.connection.db.selectFrom('account_ui_state').select('revision').where('account_id','=',a.id).executeTakeFirstOrThrow()).revision;
      await f.integrationStore.putParticipantName(a.id,['sender@lid'],'Nome antigo',10,'2020-01-01T00:00:00.000Z');
      expect(await f.integrationStore.participantName(a.id,'sender@lid')).toBe('Nome sintético');
      await f.integrationStore.putParticipantName(a.id,['sender@lid'],'Contato salvo',90,now);
      await f.integrationStore.putParticipantName(a.id,['sender@lid'],'Outro perfil',10,'2030-01-01T00:00:00.000Z');
      expect(await f.integrationStore.participantName(a.id,'sender@lid')).toBe('Contato salvo');
      expect((await f.connection.db.selectFrom('account_ui_state').select('revision').where('account_id','=',a.id).executeTakeFirstOrThrow()).revision).toBeGreaterThan(initialRevision);
      const other=await seedUser(f.store,'other-names@example.test'),otherAccount=randomUUID();
      await f.store.repositories.accounts.create({id:otherAccount,ownerUserId:other,providerId:'test',externalSessionId:'other',createdAt:now});
      expect(await f.integrationStore.participantName(otherAccount,'sender@lid')).toBeNull();
      await f.integrationStore.putParticipantName(otherAccount,['sender@lid'],'Foreign name',100,now);
      expect(await f.integrationStore.participantName(a.id,'sender@lid')).toBe('Contato salvo');
      const secret=randomBytes(32).toString('base64url');
      await f.store.repositories.sessions.create({id:randomUUID(),userId:f.owner,tokenHash:tokenHash(secret),createdAt:now,expiresAt:new Date(f.clock().getTime()+86400000).toISOString()});
      const url=`/api/accounts/${a.id}/conversations/${saved.conversationId}/messages`;
      expect((await app.inject({url})).statusCode).toBe(401);
      const response=await app.inject({url,headers:{cookie:'myzap_dev_session='+secret}});
      expect(response.statusCode).toBe(200);expect(response.json().items[0]).toMatchObject({id:saved.id,participant:'sender@lid',participantName:'Contato salvo'});
    }finally{await app.close();await f.close();}
  });
});
