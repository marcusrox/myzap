import {describe,it,expect} from 'vitest';
import {spawnSync} from 'node:child_process';
import {readFile} from 'node:fs/promises';
import {integrationFixture,remoteMessage} from './integration-fixture.js';
import {MediaService} from '../src/integration/media.js';
describe('private media cache and audio',()=>{
  it('creates a bounded JPEG thumbnail, reuses it and rejects unauthorized access and preserves revoked media',async()=>{
    const encoded=spawnSync('ffmpeg',['-v','error','-f','lavfi','-i','testsrc=size=1600x1000','-frames:v','1','-f','image2pipe','-vcodec','png','pipe:1']);
    expect(encoded.status).toBe(0);
    const f=await integrationFixture();try{
      const a=await f.connect();f.gateway.bytes=encoded.stdout;f.gateway.mimeType='image/png';
      const media=new MediaService(f.integrationStore,f.gateway,f.config.integration,f.clock);
      const m=await f.integrationStore.run(tx=>f.service.projection.apply(tx,a.id,remoteMessage({type:'image',mimeType:'image/png'}),f.clock().toISOString()));
      const asset=(await f.integrationStore.messageMedia(a.id,m.id))!;
      await expect(media.getFormat('other',a.id,asset.id,false,'thumbnail')).rejects.toMatchObject({code:'RESOURCE_NOT_FOUND'});
      await expect(media.getFormat(f.owner,a.id,asset.id,true,'thumbnail')).rejects.toMatchObject({code:'MEDIA_NOT_READY'});
      const [file,duplicate]=await Promise.all([media.getFormat(f.owner,a.id,asset.id,false,'thumbnail'),media.getFormat(f.owner,a.id,asset.id,false,'thumbnail')]);
      expect(duplicate).toEqual(file);expect(file.mimeType).toBe('image/jpeg');
      const probe=spawnSync('ffprobe',['-v','error','-show_entries','stream=codec_name,width,height','-of','json',file.path]);
      const stream=JSON.parse(probe.stdout.toString()).streams[0];
      expect(stream.codec_name).toBe('mjpeg');expect(stream.width).toBe(560);expect(stream.height).toBeLessThanOrEqual(560);
      expect(Math.abs(stream.width/stream.height-1.6)).toBeLessThan(.01);
      expect(file.size).toBeLessThan(512*1024);
      expect(await media.getFormat(f.owner,a.id,asset.id,true,'thumbnail')).toEqual(file);
      expect(f.gateway.calls.filter(c=>c.action==='download')).toHaveLength(1);
      expect((await media.get(f.owner,a.id,asset.id)).mimeType).toBe('image/png');
      await expect(media.getFormat(f.owner,a.id,asset.id,false,'mp3')).rejects.toMatchObject({code:'MEDIA_UNSUPPORTED'});
      await f.integrationStore.run(tx=>f.service.projection.apply(tx,a.id,remoteMessage(),f.clock().toISOString(),'message.revoked'));
      expect(await media.getFormat(f.owner,a.id,asset.id,false,'thumbnail')).toEqual(file);
      expect(await readFile((await media.get(f.owner,a.id,asset.id)).path)).toEqual(encoded.stdout);
    }finally{await f.close();}
  });
  it('serves decodable synthetic OGG/Opus without sending read/played receipts',async()=>{
    const encoded=spawnSync('ffmpeg',['-v','error','-f','lavfi','-i','sine=frequency=1000:duration=0.1','-c:a','libopus','-f','ogg','pipe:1']);
    expect(encoded.error,'FFmpeg e ffprobe são pré-requisitos obrigatórios').toBeUndefined();expect(encoded.status).toBe(0);
    const f=await integrationFixture();try{
      const a=await f.connect();f.gateway.bytes=encoded.stdout;const media=new MediaService(f.integrationStore,f.gateway,f.config.integration,f.clock);
      const m=await f.integrationStore.run(tx=>f.service.projection.apply(tx,a.id,remoteMessage({type:'audio',mimeType:'audio/ogg; codecs=opus'}),f.clock().toISOString()));
      const asset=(await f.integrationStore.messageMedia(a.id,m.id))!;const file=await media.get(f.owner,a.id,asset.id);const bytes=await readFile(file.path);
      const probe=spawnSync('ffprobe',['-v','error','-show_entries','stream=codec_name,sample_rate,channels','-of','json','-i','pipe:0'],{input:bytes});
      expect(probe.error,'FFprobe é obrigatório').toBeUndefined();expect(probe.status).toBe(0);expect(JSON.parse(probe.stdout.toString()).streams[0].codec_name).toBe('opus');
      expect(spawnSync('ffmpeg',['-v','error','-i','pipe:0','-f','null','-'],{input:bytes}).status).toBe(0);
      await media.get(f.owner,a.id,asset.id);expect(f.gateway.calls.filter(c=>c.action==='download')).toHaveLength(1);
      expect(f.gateway.calls.every(c=>!['read','played','send'].includes(c.action))).toBe(true);
      f.advance(169);await media.cleanup();expect((await f.integrationStore.media(a.id,asset.id))?.cacheKey).not.toBeNull();
    }finally{await f.close();}
  });
  it('prevents cache publication when revocation races download and releases reservations after errors',async()=>{
    const f=await integrationFixture();try{
      const a=await f.connect(),cfg={...f.config.integration,mediaMaxBytes:1024,cacheMaxBytes:1024},media=new MediaService(f.integrationStore,f.gateway,cfg,f.clock);
      const m=await f.integrationStore.run(tx=>f.service.projection.apply(tx,a.id,remoteMessage({mimeType:'audio/ogg'}),f.clock().toISOString()));const asset=(await f.integrationStore.messageMedia(a.id,m.id))!;
      f.gateway.bytes=Buffer.alloc(2000);await expect(media.get(f.owner,a.id,asset.id)).rejects.toThrow('MEDIA_TOO_LARGE');
      f.gateway.bytes=Buffer.from('small');f.gateway.onDownload=async()=>{await f.integrationStore.run(tx=>f.service.projection.apply(tx,a.id,remoteMessage(),f.clock().toISOString(),'message.revoked'));};
      await expect(media.get(f.owner,a.id,asset.id)).rejects.toThrow('MEDIA_REVOKED');expect((await f.integrationStore.media(a.id,asset.id))?.cacheKey).toBeNull();
      f.gateway.onDownload=undefined;
      const m2=await f.integrationStore.run(tx=>f.service.projection.apply(tx,a.id,remoteMessage({externalId:'SECOND',aliases:['SECOND'],mimeType:'audio/ogg'}),f.clock().toISOString()));
      const a2=(await f.integrationStore.messageMedia(a.id,m2.id))!;expect((await media.get(f.owner,a.id,a2.id)).size).toBe(5);
    }finally{await f.close();}
  });
});
