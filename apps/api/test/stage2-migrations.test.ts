import {describe,it,expect} from 'vitest';
import {Migrator} from 'kysely/migration';
import {join} from 'node:path';
import {fixture,seedUser} from './fixture.js';
import * as initial from '../src/persistence/migrations/001_initial.js';
import {migrations,migrate,backupDatabase,restoreDatabase,openDatabase} from '../src/persistence/database.js';
import {integrationStore} from '../src/integration/store.js';
import {integrationFixture,remoteMessage} from './integration-fixture.js';
import {webhookKey} from '../src/integration/security.js';
describe('stage 2 migrations and restore',()=>{
  it('upgrades populated 001 without claiming legacy accounts and rolls back a failed migration',async()=>{
    const f=await fixture(false);try{
      const migrator=new Migrator({db:f.connection.db,provider:{getMigrations:async()=>({'001_initial':initial})}});expect((await migrator.migrateToLatest()).error).toBeUndefined();
      const id=await seedUser(f.store);await f.store.repositories.accounts.create({id:'legacy',ownerUserId:id,providerId:'legacy-provider',externalSessionId:'legacy-session',createdAt:f.clock().toISOString()});
      await f.store.repositories.preferences.create(id,f.clock().toISOString());await migrate(f.connection);await migrate(f.connection);
      const a=await integrationStore(f.connection.db).account('legacy');expect(a?.managementMode).toBe('external');expect(a?.externalSessionId).toBe('legacy-session');expect(a?.creationOperationId).toBeNull();
      expect((await f.store.repositories.preferences.find(id))?.sendReadReceipts).toBe(false);
      const failing=new Migrator({db:f.connection.db,provider:{getMigrations:async()=>({...migrations,'005_broken':{up:async db=>{await db.schema.createTable('must_rollback').addColumn('id','text').execute();throw new Error('synthetic failure');},down:async()=>{}}})}});
      expect((await failing.migrateToLatest()).error).toBeDefined();expect(f.connection.native.prepare("SELECT name FROM sqlite_master WHERE name='must_rollback'").get()).toBeUndefined();
      expect(await f.store.repositories.users.findById(id)).toBeDefined();
    }finally{await f.close();}
  });
  it('preserves pending tasks, tombstones, scoped references and HMAC context in a restored database',async()=>{
    const f=await integrationFixture();try{
      const a=await f.connect();await f.integrationStore.run(tx=>f.service.projection.apply(tx,a.id,remoteMessage(),f.clock().toISOString(),'message.revoked'));
      const event=f.signed(a,'message.any',{id:'false_test@lid_PENDING',from:'test@lid',fromMe:false,body:'fixture pending'},'pending');await f.service.ingest('test',a.id,event.bytes,'sha512',event.signature);
      const path=join(f.directory,'backup.sqlite'),target=join(f.directory,'restored.sqlite');await backupDatabase(f.path,path);await restoreDatabase(path,target);
      const restored=openDatabase(target);try{
        const store=integrationStore(restored.db),copy=(await store.account(a.id))!;
        expect(webhookKey(f.config.integration.masterKey,copy)).toBe(webhookKey(f.config.integration.masterKey,a));
        expect(webhookKey('cd'.repeat(32),copy)).not.toBe(webhookKey(f.config.integration.masterKey,a));
        expect((await restored.db.selectFrom('jobs').selectAll().where('type','=','event').execute())[0].status).toBe('pending');
        expect((await restored.db.selectFrom('messages').selectAll().execute())[0].revoked_at).not.toBeNull();
        expect(restored.native.pragma('foreign_key_check')).toEqual([]);
        const other=await seedUser(f.store,'other-scope@example.test');await f.store.repositories.accounts.create({id:'other-account',ownerUserId:other,providerId:'other',externalSessionId:'other',createdAt:f.clock().toISOString()});
        const c=(await f.integrationStore.conversation(a.id,'test@lid'))!;
        await expect(f.connection.db.insertInto('messages').values({id:'bad',account_id:'other-account',conversation_id:c.id,external_id:'bad',direction:null,participant:null,type:'text',content_state:'available',body:null,sent_at:null,ingested_at:f.clock().toISOString(),edited_at:null,revoked_at:null,ack:null,ack_error:0,reply_to:null}).execute()).rejects.toThrow();
      }finally{await restored.close();}
    }finally{await f.close();}
  });
});
