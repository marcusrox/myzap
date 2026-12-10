import {describe,it,expect,vi} from 'vitest';
import {randomUUID} from 'node:crypto';
import {rename,writeFile,readFile,stat,utimes} from 'node:fs/promises';
import {join} from 'node:path';
import {integrationFixture,remoteMessage} from './integration-fixture.js';
import {MediaService} from '../src/integration/media.js';
import {mediaFileName,mediaKey,mediaPath} from '../src/integration/media-files.js';
import {backupMediaArchive} from '../src/integration/archive-backup.js';

describe('media filename extensions',()=>{
  it('maps MIME types and parameters to fixed extensions and rejects unsafe names',()=>{
    const key=randomUUID();
    for(const [mime,extension] of [['image/jpeg','jpg'],['IMAGE/PNG','png'],['image/webp','webp'],['audio/ogg; codecs=opus','ogg'],['audio/mpeg','mp3'],['audio/mp4','m4a'],['video/mp4','mp4'],['application/pdf','pdf'],['application/vnd.openxmlformats-officedocument.wordprocessingml.document','docx'],['application/octet-stream','bin'],['application/x-unknown','bin']]){
      expect(mediaFileName(key,mime)).toBe(`${key}.${extension}`);
      expect(mediaKey(`${key}.${extension}`)).toBe(true);
    }
    expect(mediaFileName(key+'.ogg','audio/ogg')).toBe(key+'.ogg');
    for(const invalid of ['../'+key,key+'.jpg.exe',key+'.exe',key+'%2f.jpg',key+'.jpg/other',key+'.jpg?x=1']){
      expect(mediaKey(invalid)).toBe(false);expect(()=>mediaPath('media','account',invalid)).toThrow();
    }
  });

  it('migrates extensionless originals and derivatives without changing messages, IDs, retention or bytes',async()=>{
    const f=await integrationFixture();try{
      const a=await f.connected(),media=new MediaService(f.integrationStore,f.gateway,f.config.integration,f.clock);
      const m=await f.integrationStore.run(tx=>f.service.projection.apply(tx,a.id,remoteMessage({mimeType:'audio/ogg',type:'audio'}),f.clock().toISOString()));
      const original=(await f.integrationStore.messageMedia(a.id,m.id))!;
      const downloaded=await media.get(f.owner,a.id,original.id);expect(downloaded.path).toMatch(/\.ogg$/);
      const stored=(await f.integrationStore.media(a.id,original.id))!,legacyKey=stored.cacheKey!.split('.')[0];
      await rename(downloaded.path,mediaPath(f.config.integration.mediaDirectory,a.id,legacyKey));
      await f.integrationStore.putMedia({...stored,cacheKey:legacyKey});
      const derivativeKey=randomUUID(),derivative={...stored,id:randomUUID(),variantOf:original.id,mimeType:'image/jpeg',cacheKey:derivativeKey,expiresAt:'2026-12-13T12:00:00.000Z'};
      await writeFile(mediaPath(f.config.integration.mediaDirectory,a.id,derivativeKey),f.gateway.bytes);await f.integrationStore.putMedia(derivative);
      const before=await f.connection.db.selectFrom('messages').selectAll().execute();
      expect(await media.initialize()).toEqual({moved:0,renamed:2});
      const after=(await f.integrationStore.media(a.id,original.id))!,variant=(await f.integrationStore.media(a.id,derivative.id))!;
      expect(after).toEqual({...stored,cacheKey:legacyKey+'.ogg'});expect(variant.cacheKey).toBe(derivativeKey+'.jpg');expect(variant.expiresAt).toBe(derivative.expiresAt);
      expect(await readFile((await media.get(f.owner,a.id,original.id)).path)).toEqual(f.gateway.bytes);
      expect(await readFile(mediaPath(f.config.integration.mediaDirectory,a.id,variant.cacheKey!))).toEqual(f.gateway.bytes);
      expect(await f.connection.db.selectFrom('messages').selectAll().execute()).toEqual(before);
      await expect(stat(mediaPath(f.config.integration.mediaDirectory,a.id,legacyKey))).rejects.toMatchObject({code:'ENOENT'});
      expect(await media.initialize()).toEqual({moved:0,renamed:0});
      const backup=join(f.directory,'with-extensions');expect(await backupMediaArchive(f.connection,f.path,f.config.integration.mediaDirectory,backup)).toMatchObject({files:2});
      expect(await readFile(join(backup,'media',a.id,after.cacheKey!))).toEqual(f.gateway.bytes);
      media.stop();
    }finally{await f.close();}
  });

  it('keeps the old file and reference after a database failure, resumes safely and refuses conflicts',async()=>{
    const f=await integrationFixture();try{
      const a=await f.connected(),media=new MediaService(f.integrationStore,f.gateway,f.config.integration,f.clock);
      const m=await f.integrationStore.run(tx=>f.service.projection.apply(tx,a.id,remoteMessage({mimeType:'audio/ogg',type:'audio'}),f.clock().toISOString())),original=(await f.integrationStore.messageMedia(a.id,m.id))!;
      const file=await media.get(f.owner,a.id,original.id),stored=(await f.integrationStore.media(a.id,original.id))!,key=stored.cacheKey!.split('.')[0];
      const legacy=mediaPath(f.config.integration.mediaDirectory,a.id,key);await rename(file.path,legacy);await f.integrationStore.putMedia({...stored,cacheKey:key});
      const run=vi.spyOn(f.integrationStore,'run').mockRejectedValueOnce(new Error('synthetic DB failure'));
      await expect(media.initialize()).rejects.toThrow('synthetic DB failure');run.mockRestore();
      expect((await f.integrationStore.media(a.id,original.id))?.cacheKey).toBe(key);expect(await readFile(legacy)).toEqual(f.gateway.bytes);
      expect(await media.initialize()).toEqual({moved:0,renamed:1});
      await rename(file.path,legacy);await f.integrationStore.putMedia({...stored,cacheKey:key});
      await writeFile(file.path,Buffer.alloc(f.gateway.bytes.length,1));
      await expect(media.initialize()).rejects.toThrow('Conflito');
      expect((await f.integrationStore.media(a.id,original.id))?.cacheKey).toBe(key);expect(await readFile(legacy)).toEqual(f.gateway.bytes);
      media.stop();
    }finally{await f.close();}
  });

  it('cleans only old unreferenced files with managed extensions',async()=>{
    const f=await integrationFixture();try{
      const a=await f.connected(),media=new MediaService(f.integrationStore,f.gateway,f.config.integration,f.clock);
      const m=await f.integrationStore.run(tx=>f.service.projection.apply(tx,a.id,remoteMessage({mimeType:'audio/ogg',type:'audio'}),f.clock().toISOString())),asset=(await f.integrationStore.messageMedia(a.id,m.id))!;
      const stored=await media.get(f.owner,a.id,asset.id),orphan=mediaPath(f.config.integration.mediaDirectory,a.id,randomUUID()+'.jpg');
      await writeFile(orphan,Buffer.from('orphan'));await utimes(orphan,f.clock(),f.clock());
      const unrelated=join(f.config.integration.mediaDirectory,a.id,'personal.jpg');await writeFile(unrelated,Buffer.from('unrelated'));
      f.advance(25);expect(await media.cleanup()).toMatchObject({orphansRemoved:1});
      await expect(stat(orphan)).rejects.toMatchObject({code:'ENOENT'});expect(await readFile(stored.path)).toEqual(f.gateway.bytes);expect(await readFile(unrelated)).toEqual(Buffer.from('unrelated'));
      media.stop();
    }finally{await f.close();}
  });
});
