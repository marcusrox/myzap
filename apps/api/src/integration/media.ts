import { randomUUID } from 'node:crypto';
import { readdir, rename, stat, unlink, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import {mediaPath,mediaKey,mediaFileName,ensureMediaDirectory,migrateMediaFiles} from './media-files.js';
import type { Config } from '../config.js';
import { IntegrationError, requireManaged, type Gateway, type MediaAsset } from './model.js';
import type { IntegrationStore } from './store.js';
import type { ReadStream } from 'node:fs';
import { spawn } from 'node:child_process';

export class MediaService {
  private pending=new Map<string,Promise<MediaAsset>>();private controllers=new Map<string,AbortController>();
  private tail=Promise.resolve();private reserved=0;private active=0;private waiters:(()=>void)[]=[];
  private streams=new Map<string,Set<ReadStream>>();
  private activeKeys=new Set<string>();
  private conversions=new Map<string,Promise<MediaAsset>>();
  private stopped=false;
  constructor(private store:IntegrationStore,private gateway:Gateway,private config:Config['integration'],private clock:()=>Date,private onOrphanRemoved:(entry:{key:string;reference:string;removedAt:string})=>void=()=>{}){}
  private path(key:string,account:string){return mediaPath(this.config.mediaDirectory,account,key);}
  async initialize(){return migrateMediaFiles(this.store,this.config.mediaDirectory);}
  private async locked<T>(fn:()=>Promise<T>):Promise<T>{const before=this.tail;let release!:()=>void;this.tail=new Promise<void>(r=>{release=r;});await before;try{return await fn();}finally{release();}}
  async authorized(owner:string,accountId:string,id:string){
    const a=await this.store.account(accountId);if(!a||a.ownerUserId!==owner)throw new IntegrationError('RESOURCE_NOT_FOUND');
    const asset=await this.store.media(accountId,id);if(!asset)throw new IntegrationError('RESOURCE_NOT_FOUND');
    const message=await this.store.messageById(accountId,asset.messageId);if(!message)throw new IntegrationError('RESOURCE_NOT_FOUND');
    if((message.revokedAt&&!asset.cacheKey)||asset.status==='revoked')throw new IntegrationError('MEDIA_REVOKED');return {a,asset,message};
  }
  invalidate(messageId:string){this.controllers.get(messageId)?.abort();}
  track(messageId:string,stream:ReadStream){let items=this.streams.get(messageId);if(!items){items=new Set();this.streams.set(messageId,items);}items.add(stream);stream.once('close',()=>{items!.delete(stream);if(!items!.size)this.streams.delete(messageId);});return stream;}
  private async evict(asset:MediaAsset){
    if(asset.cacheKey)await unlink(this.path(asset.cacheKey,asset.accountId)).catch(error=>{if((error as NodeJS.ErrnoException).code!=='ENOENT')throw error;});
    await this.store.putMedia({...asset,cacheKey:null,cachedAt:null,expiresAt:null,size:null,status:asset.status==='revoked'?'revoked':'missing'});
  }
  async cleanup(){return this.locked(async()=>{
    let missingOriginals=0;
    for(const asset of await this.store.listCachedMedia()){
      if(asset.variantOf){if(asset.expiresAt&&asset.expiresAt<=this.clock().toISOString())await this.evict(asset);continue;}
      let valid=false;
      try{const info=await stat(this.path(asset.cacheKey!,asset.accountId));valid=info.isFile()&&info.size===asset.size;}
      catch(error){if((error as NodeJS.ErrnoException).code!=='ENOENT')throw error;}
      if(!valid&&!this.controllers.has(asset.messageId)){
        await this.store.putMedia({...asset,cacheKey:null,cachedAt:null,expiresAt:null,size:null,status:'missing'});missingOriginals++;
      }
    }
    const orphansRemoved=await this.reconcileFiles();
    await this.store.purgeEvents(new Date(this.clock().getTime()-7*86400000).toISOString());
    return {missingOriginals,orphansRemoved};
  });}
  private async reconcileFiles(){
    const referenced=new Set((await this.store.listCachedMedia()).map(asset=>asset.accountId+'/'+asset.cacheKey));
    let entries;try{entries=await readdir(this.config.mediaDirectory,{withFileTypes:true});}
    catch(error){if((error as NodeJS.ErrnoException).code==='ENOENT')return 0;throw error;}
    let removed=0;
    const consider=async(path:string,key:string,reference:string)=>{
      if(!mediaKey(key)||referenced.has(reference)||this.activeKeys.has(key))return;
      const info=await stat(path);
      if(this.clock().getTime()-info.mtimeMs<24*3600000)return;
      await unlink(path);removed++;this.onOrphanRemoved({key,reference,removedAt:this.clock().toISOString()});
    };
    for(const entry of entries){
      if(entry.isFile())await consider(resolve(this.config.mediaDirectory,entry.name),entry.name,'legacy/'+entry.name);
      else if(entry.isDirectory()&&!entry.isSymbolicLink()&&/^[A-Za-z0-9_-]{1,128}$/.test(entry.name)){
        for(const child of await readdir(resolve(this.config.mediaDirectory,entry.name),{withFileTypes:true})){
          if(child.isFile()&&mediaKey(child.name))await consider(this.path(child.name,entry.name),child.name,entry.name+'/'+child.name);
        }
      }
    }
    return removed;
  }
  async get(owner:string,accountId:string,id:string,head=false){
    if(this.stopped)throw new IntegrationError('MEDIA_UNAVAILABLE');
    let {a,asset,message}=await this.authorized(owner,accountId,id);
    let cached=false;
    if(asset.cacheKey&&asset.status==='cached'&&(!asset.variantOf||!!asset.expiresAt&&asset.expiresAt>this.clock().toISOString())){
      try{const info=await stat(this.path(asset.cacheKey,asset.accountId));cached=info.isFile()&&info.size===asset.size;}catch{/* cache may be evicted independently */}
    }
    if(!cached){
      if(message.revokedAt)throw new IntegrationError('MEDIA_REVOKED');
      if(head)throw new IntegrationError('MEDIA_NOT_READY');if(!this.config.enabled)throw new IntegrationError('INTEGRATION_DISABLED');requireManaged(a);
      const old=this.pending.get(id);
      if(old)asset=await old;else{
        const promise=this.acquire(owner,accountId,id).finally(()=>this.pending.delete(id));this.pending.set(id,promise);asset=await promise;
      }
    }
    ({a,asset,message}=await this.authorized(owner,accountId,id));
    if(!asset.cacheKey||asset.size===null)throw new IntegrationError('MEDIA_UNAVAILABLE');
    return {path:this.path(asset.cacheKey,asset.accountId),size:asset.size,mimeType:asset.mimeType,messageId:message.id};
  }
  async getFormat(owner:string,accountId:string,id:string,head=false,format='original'){
    if(format==='original')return this.get(owner,accountId,id,head);
    if(format!=='mp3'&&format!=='thumbnail')throw new IntegrationError('INVALID_REQUEST');
    const {asset,message}=await this.authorized(owner,accountId,id);
    if(format==='mp3'?!asset.mimeType.startsWith('audio/'):!/^image\/(jpeg|png|webp|gif)(?:;|$)/.test(asset.mimeType))throw new IntegrationError('MEDIA_UNSUPPORTED');
    const mimeType=format==='thumbnail'?'image/jpeg':'audio/mpeg';
    let variant=await this.store.mediaVariant(accountId,id);
    if(variant?.status==='cached'&&variant.cacheKey&&variant.expiresAt!>this.clock().toISOString()){
      try{const info=await stat(this.path(variant.cacheKey,variant.accountId));if(info.size===variant.size)return {path:this.path(variant.cacheKey,variant.accountId),size:info.size,mimeType,messageId:message.id};}catch{/* rebuild missing variant */}
    }
    if(head)throw new IntegrationError('MEDIA_NOT_READY');
    let promise=this.conversions.get(id);
    if(!promise){promise=this.convert(owner,accountId,id,format).finally(()=>this.conversions.delete(id));this.conversions.set(id,promise);}
    variant=await promise;await this.authorized(owner,accountId,id);
    return {path:this.path(variant.cacheKey!,variant.accountId),size:variant.size!,mimeType,messageId:message.id};
  }
  private async convert(owner:string,accountId:string,id:string,format:'mp3'|'thumbnail'):Promise<MediaAsset>{
    // Audio and image derivatives share the cache quota and serialize conversion.
    const original=await this.get(owner,accountId,id);
    return this.locked(async()=>{
      if(this.stopped)throw new IntegrationError('MEDIA_UNAVAILABLE');
      const {asset,message}=await this.authorized(owner,accountId,id);
      const cached=(await this.store.listCachedMedia()).filter(m=>!!m.variantOf);let used=cached.reduce((n,m)=>n+(m.size??0),0);
      for(const item of cached.sort((a,b)=>(a.cachedAt??'').localeCompare(b.cachedAt??''))){
        if(used+this.reserved+this.config.mediaMaxBytes<=this.config.cacheMaxBytes)break;
        if(item.id===asset.id)continue;used-=item.size??0;await this.evict(item);
      }
      if(used+this.reserved+this.config.mediaMaxBytes>this.config.cacheMaxBytes)throw new IntegrationError('MEDIA_CACHE_FULL');
      const controller=new AbortController();this.controllers.set(message.id,controller);
      let bytes:Buffer;
      try {
        bytes=await new Promise<Buffer>((accept,reject)=>{
          const output=format==='thumbnail'?['-frames:v','1','-vf',"scale=w='min(560,iw)':h='min(560,ih)':force_original_aspect_ratio=decrease",'-q:v','5','-f','image2pipe','-vcodec','mjpeg']:['-vn','-codec:a','libmp3lame','-b:a','64k','-f','mp3'];
          const child=spawn('ffmpeg',['-nostdin','-v','error','-i',original.path,...output,'pipe:1'],{windowsHide:true,stdio:['ignore','pipe','ignore']});
          const chunks:Buffer[]=[];let total=0,failed=false;
          const fail=()=>{failed=true;child.kill();};
          const timeout=setTimeout(fail,30000);controller.signal.addEventListener('abort',fail,{once:true});
          child.stdout.on('data',(chunk:Buffer)=>{total+=chunk.length;if(total>Math.min(this.config.mediaMaxBytes,format==='thumbnail'?512*1024:Infinity))fail();else chunks.push(chunk);});
          child.on('error',()=>{clearTimeout(timeout);controller.signal.removeEventListener('abort',fail);reject(new IntegrationError('MEDIA_UNSUPPORTED'));});
          child.on('close',code=>{clearTimeout(timeout);controller.signal.removeEventListener('abort',fail);if(code!==0||failed||!total)reject(new IntegrationError('MEDIA_UNSUPPORTED'));else accept(Buffer.concat(chunks));});
        });
      }finally{this.controllers.delete(message.id);}
      const now=this.clock().toISOString(),prior=await this.store.mediaVariant(accountId,id);
      const variant:MediaAsset={id:prior?.id??randomUUID(),accountId,messageId:message.id,mimeType:format==='thumbnail'?'image/jpeg':'audio/mpeg',variantOf:id,size:bytes.length,cacheKey:mediaFileName(randomUUID(),format==='thumbnail'?'image/jpeg':'audio/mpeg'),cachedAt:now,expiresAt:new Date(this.clock().getTime()+this.config.cacheTtlHours*3600000).toISOString(),status:'cached'};
      this.activeKeys.add(variant.cacheKey!);
      try {
        await ensureMediaDirectory(this.config.mediaDirectory,variant.accountId);
        await writeFile(this.path(variant.cacheKey!,variant.accountId),bytes,{flag:'wx'});
        await this.store.run(async tx=>{const current=await tx.messageById(accountId,message.id);if(!current||controller.signal.aborted)throw new IntegrationError('MEDIA_REVOKED');await tx.putMedia(variant);});
        if(prior?.cacheKey)await unlink(this.path(prior.cacheKey,prior.accountId)).catch(()=>{});return variant;
      }catch(error){await unlink(this.path(variant.cacheKey!,variant.accountId)).catch(()=>{});throw error;}
      finally{this.activeKeys.delete(variant.cacheKey!);}
    });
  }
  private async acquire(owner:string,accountId:string,id:string):Promise<MediaAsset>{
    if(this.active>=2)await new Promise<void>(r=>this.waiters.push(r));else this.active++;
    let temporary:string|null=null;let published:string|null=null;
    let messageId:string|null=null;const controller=new AbortController();let oldKey:string|null=null;
    const keys:string[]=[];
    try{
      if(this.stopped)throw new IntegrationError('MEDIA_UNAVAILABLE');
      const {a,asset,message}=await this.authorized(owner,accountId,id);messageId=message.id;this.controllers.set(message.id,controller);
      const conversation=await this.store.conversationById(accountId,message.conversationId);if(!conversation)throw new IntegrationError('RESOURCE_NOT_FOUND');
      const metadata=await this.gateway.getMessageMedia(a,conversation.remoteExternalId??conversation.externalId,message.externalId);
      const mime=metadata.mimeType.toLowerCase();if(mime.length>128||/[\r\n]/.test(mime)||!/^[-a-z0-9]+\/[-a-z0-9.+]+(?:;[^\r\n]*)?$/.test(mime))throw new IntegrationError('MEDIA_UNSUPPORTED');
      const bytes=await this.gateway.downloadMedia(a,metadata.url,this.config.mediaMaxBytes,controller.signal);
      if(controller.signal.aborted)throw new IntegrationError('MEDIA_REVOKED');
      if(bytes.length>this.config.mediaMaxBytes)throw new IntegrationError('MEDIA_TOO_LARGE');
      await ensureMediaDirectory(this.config.mediaDirectory,accountId);const temporaryKey=randomUUID();keys.push(temporaryKey);this.activeKeys.add(temporaryKey);temporary=this.path(temporaryKey,accountId);await writeFile(temporary,bytes,{flag:'wx'});
      const now=this.clock().toISOString();const updated:MediaAsset={...asset,mimeType:mime,size:bytes.length,cacheKey:mediaFileName(randomUUID(),mime),cachedAt:now,expiresAt:null,status:'cached'};
      keys.push(updated.cacheKey!);this.activeKeys.add(updated.cacheKey!);
      await this.locked(async()=>{
        published=this.path(updated.cacheKey!,accountId);await rename(temporary!,published);temporary=null;
        await this.store.run(async tx=>{
          const current=await tx.messageById(accountId,message.id);if(!current||current.revokedAt||controller.signal.aborted)throw new IntegrationError('MEDIA_REVOKED');
          const currentAsset=await tx.media(accountId,id);if(currentAsset?.cacheKey&&currentAsset.cacheKey!==updated.cacheKey)oldKey=currentAsset.cacheKey;
          await tx.putMedia(updated);
        });published=null;
      });if(oldKey)await unlink(this.path(oldKey,accountId)).catch(()=>{});return updated;
    }catch(error){
      if(['ENOSPC','EDQUOT'].includes((error as NodeJS.ErrnoException).code??''))throw new IntegrationError('MEDIA_STORAGE_FULL',true);
      throw error;
    }finally{
      if(messageId)this.controllers.delete(messageId);if(temporary)await unlink(temporary).catch(()=>{});if(published)await unlink(published).catch(()=>{});
      for(const key of keys)this.activeKeys.delete(key);
      const wake=this.waiters.shift();if(wake)wake();else this.active--;
    }
  }
  stop(){this.stopped=true;for(const c of this.controllers.values())c.abort();for(const streams of this.streams.values())for(const stream of streams)stream.destroy();}
}
