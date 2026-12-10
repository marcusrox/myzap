import {resolve,dirname} from 'node:path';
import {mkdir,copyFile,lstat,readFile,unlink} from 'node:fs/promises';
import {constants} from 'node:fs';
import {createHash} from 'node:crypto';
import type {IntegrationStore} from './store.js';
import {IntegrationError} from './model.js';

const extensions:Record<string,string>={
  'image/jpeg':'jpg','image/png':'png','image/webp':'webp','image/gif':'gif','image/avif':'avif','image/heic':'heic','image/heif':'heif',
  'audio/ogg':'ogg','application/ogg':'ogg','audio/opus':'opus','audio/mpeg':'mp3','audio/mp3':'mp3','audio/mp4':'m4a','audio/aac':'aac','audio/wav':'wav','audio/x-wav':'wav','audio/webm':'webm','audio/flac':'flac',
  'video/mp4':'mp4','video/webm':'webm','video/quicktime':'mov','video/3gpp':'3gp','video/mpeg':'mpg',
  'application/pdf':'pdf','text/plain':'txt','text/csv':'csv','application/json':'json',
  'application/msword':'doc','application/vnd.openxmlformats-officedocument.wordprocessingml.document':'docx',
  'application/vnd.ms-excel':'xls','application/vnd.openxmlformats-officedocument.spreadsheetml.sheet':'xlsx',
  'application/vnd.ms-powerpoint':'ppt','application/vnd.openxmlformats-officedocument.presentationml.presentation':'pptx',
  'application/vnd.oasis.opendocument.text':'odt','application/vnd.oasis.opendocument.spreadsheet':'ods','application/vnd.oasis.opendocument.presentation':'odp',
  'application/rtf':'rtf','text/rtf':'rtf','application/zip':'zip','application/x-zip-compressed':'zip','application/gzip':'gz','application/x-tar':'tar','application/x-7z-compressed':'7z','application/vnd.rar':'rar','application/x-rar-compressed':'rar',
};
const suffixes=[...new Set([...Object.values(extensions),'bin'])].join('|');
const keyPattern=new RegExp('^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}(?:\\.(?:'+suffixes+'))?$');
export const mediaKey=(value:string)=>keyPattern.test(value);
export function mediaFileName(key:string,mimeType:string){
  if(!mediaKey(key))throw new IntegrationError('MEDIA_UNAVAILABLE');
  const mime=mimeType.split(';',1)[0].trim().toLowerCase();
  // Unknown and executable formats retain their bytes using a neutral extension.
  return key.split('.',1)[0]+'.'+(Object.hasOwn(extensions,mime)?extensions[mime]:'bin');
}
export function mediaPath(root:string,account:string,key:string){
  if(!mediaKey(key)||!/^[A-Za-z0-9_-]{1,128}$/.test(account))throw new IntegrationError('MEDIA_UNAVAILABLE');
  const directory=resolve(root,account),path=resolve(directory,key);
  if(dirname(directory)!==resolve(root)||dirname(path)!==directory)throw new IntegrationError('MEDIA_UNAVAILABLE');
  return path;
}
export async function ensureMediaDirectory(root:string,account:string){
  const directory=dirname(mediaPath(root,account,'00000000-0000-0000-0000-000000000000'));
  await mkdir(directory,{recursive:true});
  if(!(await lstat(directory)).isDirectory()||(await lstat(directory)).isSymbolicLink())throw new IntegrationError('MEDIA_UNAVAILABLE');
}
/** Run before workers and cleanup. Copy, verify, commit the reference, then remove the old file. */
export async function migrateMediaFiles(store:IntegrationStore,root:string){
  let moved=0,renamed=0;
  for(const asset of await store.listCachedMedia()){
    if(!asset.cacheKey)continue;
    const nextKey=mediaFileName(asset.cacheKey,asset.mimeType);
    const legacy=resolve(root,asset.cacheKey),scoped=mediaPath(root,asset.accountId,asset.cacheKey),target=mediaPath(root,asset.accountId,nextKey);
    if(dirname(legacy)!==resolve(root))throw new IntegrationError('MEDIA_UNAVAILABLE');
    await ensureMediaDirectory(root,asset.accountId);
    const info=async(path:string)=>{try{const value=await lstat(path);if(!value.isFile()||value.isSymbolicLink())throw new Error('Arquivo de mídia inválido.');return value;}catch(error){if((error as NodeJS.ErrnoException).code==='ENOENT')return null;throw error;}};
    const digest=async(path:string)=>createHash('sha256').update(await readFile(path)).digest('hex');
    const flat=await info(legacy),nested=await info(scoped);
    if(flat&&nested&&await digest(legacy)!==await digest(scoped))throw new Error('Conflito na migração das mídias.');
    const source=nested?scoped:flat?legacy:null;
    if(!source)continue; // Missing originals are reported by the archive integrity audit.
    if(source===target)continue;
    if((nested??flat)!.size!==asset.size)throw new Error('Arquivo de mídia inválido.');
    const existing=await info(target);
    if(existing){
      if(existing.size!==asset.size||await digest(target)!==await digest(source))throw new Error('Conflito na migração das mídias.');
    }else{
      await copyFile(source,target,constants.COPYFILE_EXCL);
      if(await digest(target)!==await digest(source))throw new Error('Falha na verificação da mídia migrada.');
    }
    if(nextKey!==asset.cacheKey){
      await store.run(async tx=>{
        const current=await tx.media(asset.accountId,asset.id);
        if(!current||current.cacheKey!==asset.cacheKey)throw new Error('Referência de mídia mudou durante a migração.');
        await tx.putMedia({...current,cacheKey:nextKey});
      });renamed++;
    }
    // All paths were resolved and checked inside the configured media directory above.
    await unlink(source);
    if(source===legacy)moved++;
  }
  return {moved,renamed};
}
