import {describe,it,expect,vi} from 'vitest';
import {rename,readFile,unlink,readdir,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {integrationFixture,remoteMessage} from './integration-fixture.js';
import {MediaService} from '../src/integration/media.js';
import {MediaArchive} from '../src/integration/archive.js';
import {pwaStore} from '../src/pwa/store.js';
import {IntegrationError} from '../src/integration/model.js';
import {backupMediaArchive} from '../src/integration/archive-backup.js';
import {openDatabase} from '../src/persistence/database.js';

describe('permanent media archive',()=>{
  it('backfills individual conversations by default and reconciles group opt-in and opt-out without deleting originals',async()=>{
    const f=await integrationFixture();await f.store.repositories.preferences.create(f.owner,f.clock().toISOString());try{
      f.gateway.bytes=Buffer.alloc(800);
      const a=await f.connected(),media=new MediaService(f.integrationStore,f.gateway,{...f.config.integration,mediaMaxBytes:1024,cacheMaxBytes:1024},f.clock),archive=new MediaArchive(f.connection.db,media,f.service,f.clock),prefs=pwaStore(f.connection.db);
      expect(await prefs.preferences(f.owner)).toMatchObject({downloadDirectMedia:true,downloadGroupMedia:false});
      for(const [id,chatId] of [['D','direct@c.us'],['G','group@g.us']])await f.integrationStore.run(tx=>f.service.projection.apply(tx,a.id,remoteMessage({externalId:id,aliases:[id],chatId,type:'audio',mimeType:'audio/ogg'}),f.clock().toISOString()));
      await archive.tick();expect(f.gateway.calls.filter(c=>c.action==='download')).toHaveLength(1);
      expect(await archive.status(a.id)).toMatchObject({stored:1,pending:0});
      await prefs.setPreferences(f.owner,false,false,f.clock().toISOString(),{downloadGroupMedia:true});await archive.reconcile();
      expect(await archive.status(a.id)).toMatchObject({pending:1});
      await prefs.setPreferences(f.owner,false,false,f.clock().toISOString(),{downloadGroupMedia:false,downloadDirectMedia:false});await archive.tick();
      expect(await archive.status(a.id)).toMatchObject({stored:1,pending:0});expect(f.gateway.calls.filter(c=>c.action==='download')).toHaveLength(1);
      await prefs.setPreferences(f.owner,false,false,f.clock().toISOString(),{downloadGroupMedia:true});await archive.tick();
      expect(await archive.status(a.id)).toMatchObject({stored:2,pending:0});
      expect((await archive.status(a.id)).bytes).toBe(1600); // Original storage may exceed the derivative cache budget.
      const originals=await f.integrationStore.listCachedMedia();expect(originals.every(m=>m.expiresAt===null)).toBe(true);
      expect(await readdir(f.config.integration.mediaDirectory)).toEqual([a.id]);
      f.advance(24*365);await media.cleanup();expect((await f.integrationStore.listCachedMedia()).length).toBe(2);
      await archive.stop();media.stop();
    }finally{await f.close();}
  });
  it('finishes an active download after opt-out and shares a single transfer with manual access',async()=>{
    const f=await integrationFixture();await f.store.repositories.preferences.create(f.owner,f.clock().toISOString());try{
      const a=await f.connected(),media=new MediaService(f.integrationStore,f.gateway,f.config.integration,f.clock),archive=new MediaArchive(f.connection.db,media,f.service,f.clock);
      const m=await f.integrationStore.run(tx=>f.service.projection.apply(tx,a.id,remoteMessage({type:'audio',mimeType:'audio/ogg'}),f.clock().toISOString())),asset=(await f.integrationStore.messageMedia(a.id,m.id))!;
      let entered!:()=>void,release!:()=>void;const started=new Promise<void>(r=>{entered=r;}),hold=new Promise<void>(r=>{release=r;});
      f.gateway.onDownload=async()=>{entered();await hold;};
      const work=archive.tick();await started;
      await pwaStore(f.connection.db).setPreferences(f.owner,false,false,f.clock().toISOString(),{downloadDirectMedia:false});
      const manual=media.get(f.owner,a.id,asset.id);release();await work;const file=await manual;
      expect(await readFile(file.path)).toEqual(f.gateway.bytes);expect(f.gateway.calls.filter(c=>c.action==='download')).toHaveLength(1);
      expect(await archive.status(a.id)).toMatchObject({stored:1,pending:0});await archive.stop();media.stop();
    }finally{await f.close();}
  });
  it('persists retries across service recreation, reports storage exhaustion and recovers missing files',async()=>{
    const f=await integrationFixture();await f.store.repositories.preferences.create(f.owner,f.clock().toISOString());try{
      const a=await f.connected(),media=new MediaService(f.integrationStore,f.gateway,f.config.integration,f.clock),archive=new MediaArchive(f.connection.db,media,f.service,f.clock);
      const m=await f.integrationStore.run(tx=>f.service.projection.apply(tx,a.id,remoteMessage({type:'audio',mimeType:'audio/ogg'}),f.clock().toISOString())),asset=(await f.integrationStore.messageMedia(a.id,m.id))!;
      const get=vi.spyOn(media,'get');get.mockRejectedValueOnce(new IntegrationError('MEDIA_STORAGE_FULL',true));
      await archive.tick();expect(await archive.status(a.id)).toMatchObject({pending:1,storageFull:true,stored:0});
      await archive.stop();const resumed=new MediaArchive(f.connection.db,media,f.service,f.clock);
      await resumed.tick();expect(get).toHaveBeenCalledTimes(1);f.advance(1);await resumed.tick();
      expect(await resumed.status(a.id)).toMatchObject({stored:1,storageFull:false});
      const file=await media.get(f.owner,a.id,asset.id);await unlink(file.path);expect(await media.cleanup()).toMatchObject({missingOriginals:1});
      await resumed.tick();expect(await readFile((await media.get(f.owner,a.id,asset.id)).path)).toEqual(f.gateway.bytes);
      expect(await resumed.status(a.id)).toMatchObject({stored:1});
      await f.integrationStore.run(tx=>f.service.projection.apply(tx,a.id,remoteMessage(),f.clock().toISOString(),'message.revoked'));
      const preserved=await media.get(f.owner,a.id,asset.id);expect(await readFile(preserved.path)).toEqual(f.gateway.bytes);
      await unlink(preserved.path);await media.cleanup();const calls=f.gateway.calls.length;await resumed.tick();
      await expect(media.get(f.owner,a.id,asset.id)).rejects.toMatchObject({code:'MEDIA_REVOKED'});expect(f.gateway.calls).toHaveLength(calls);
      await resumed.stop();media.stop();
    }finally{await f.close();}
  });
  it('migrates flat files idempotently and backs up the database together with verified media',async()=>{
    const f=await integrationFixture();await f.store.repositories.preferences.create(f.owner,f.clock().toISOString());try{
      const a=await f.connected(),media=new MediaService(f.integrationStore,f.gateway,f.config.integration,f.clock);
      const m=await f.integrationStore.run(tx=>f.service.projection.apply(tx,a.id,remoteMessage({type:'audio',mimeType:'audio/ogg'}),f.clock().toISOString())),asset=(await f.integrationStore.messageMedia(a.id,m.id))!;
      const file=await media.get(f.owner,a.id,asset.id),cached=(await f.integrationStore.media(a.id,asset.id))!;
      await rename(file.path,join(f.config.integration.mediaDirectory,cached.cacheKey!));
      expect(await media.initialize()).toEqual({moved:1,renamed:0});expect(await media.initialize()).toEqual({moved:0,renamed:0});expect(await readFile(file.path)).toEqual(f.gateway.bytes);
      const destination=join(f.directory,'complete-backup');
      expect(await backupMediaArchive(f.connection,f.path,f.config.integration.mediaDirectory,destination)).toMatchObject({files:1});
      const manifest=JSON.parse(await readFile(join(destination,'manifest.json'),'utf8'));expect(manifest.files[0].sha256).toHaveLength(64);
      expect(await readFile(join(destination,'media',a.id,cached.cacheKey!))).toEqual(f.gateway.bytes);
      const restored=openDatabase(join(destination,'myzap.sqlite'));try{expect(await restored.db.selectFrom('media_assets').select('id').execute()).toEqual([{id:asset.id}]);}finally{await restored.close();}
      // A conflicting destination must stop migration rather than overwrite the archive.
      await writeFile(join(f.config.integration.mediaDirectory,cached.cacheKey!),Buffer.from('conflict'));
      await expect(media.initialize()).rejects.toThrow();
      media.stop();
    }finally{await f.close();}
  });
});
