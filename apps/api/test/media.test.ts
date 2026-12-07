import {describe,it,expect} from 'vitest';
import {spawnSync} from 'node:child_process';
import {readFile} from 'node:fs/promises';
import {integrationFixture,remoteMessage} from './integration-fixture.js';
import {MediaService} from '../src/integration/media.js';
describe('private media cache and audio',()=>{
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
      f.advance(169);await media.cleanup();expect((await f.integrationStore.media(a.id,asset.id))?.cacheKey).toBeNull();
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
