import {resolve,dirname} from 'node:path';
import {mkdir,rename,lstat,readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import type {IntegrationStore} from './store.js';
import {IntegrationError} from './model.js';

export const mediaKey=(value:string)=>/^[0-9a-f-]{36}$/.test(value);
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
/** Run before workers and cleanup. File names and database references remain stable. */
export async function migrateMediaFiles(store:IntegrationStore,root:string){
  let moved=0;
  for(const asset of await store.listCachedMedia()){
    if(!asset.cacheKey)continue;
    const legacy=resolve(root,asset.cacheKey),target=mediaPath(root,asset.accountId,asset.cacheKey);
    if(dirname(legacy)!==resolve(root))throw new IntegrationError('MEDIA_UNAVAILABLE');
    let old;try{old=await lstat(legacy);}catch(error){if((error as NodeJS.ErrnoException).code==='ENOENT')continue;throw error;}
    if(!old.isFile()||old.isSymbolicLink()||old.size!==asset.size)throw new Error('Arquivo legado de mídia inválido.');
    await ensureMediaDirectory(root,asset.accountId);
    let current;try{current=await lstat(target);}catch(error){if((error as NodeJS.ErrnoException).code!=='ENOENT')throw error;}
    if(current){
      if(!current.isFile()||current.isSymbolicLink()||createHash('sha256').update(await readFile(target)).digest('hex')!==createHash('sha256').update(await readFile(legacy)).digest('hex'))throw new Error('Conflito na migração das mídias.');
      // Leave an identical legacy copy for delayed orphan cleanup.
      continue;
    }
    await rename(legacy,target);moved++;
  }
  return {moved};
}
