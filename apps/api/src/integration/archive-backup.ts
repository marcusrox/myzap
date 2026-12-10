import {mkdir,copyFile,lstat,writeFile,readFile} from 'node:fs/promises';
import {resolve,dirname} from 'node:path';
import {createHash} from 'node:crypto';
import {backupDatabase,type Connection} from '../persistence/database.js';
import {integrationStore} from './store.js';
import {mediaPath} from './media-files.js';

/** Caller holds the API/database lock. A manifest is published only after verification. */
export async function backupMediaArchive(connection:Connection,database:string,mediaDirectory:string,destination:string){
  const target=resolve(destination),sourceRoot=resolve(mediaDirectory);
  if(target===sourceRoot||target.startsWith(sourceRoot+'/')||target.startsWith(sourceRoot+'\\'))throw new Error('Destino dentro da pasta de mídias.');
  await mkdir(target,{recursive:false});
  await backupDatabase(database,resolve(target,'myzap.sqlite'));
  const manifest:{accountId:string;key:string;size:number;sha256:string}[]=[];
  for(const asset of await integrationStore(connection.db).listCachedMedia()){
    if(!asset.cacheKey)continue;
    let source=mediaPath(mediaDirectory,asset.accountId,asset.cacheKey),info;
    try{info=await lstat(source);}catch(error){
      if((error as NodeJS.ErrnoException).code!=='ENOENT')throw error;
      source=resolve(mediaDirectory,asset.cacheKey);if(dirname(source)!==resolve(mediaDirectory))throw new Error('Caminho inválido.');
      try{info=await lstat(source);}catch(error){if((error as NodeJS.ErrnoException).code==='ENOENT')throw new Error('Mídia referenciada ausente; backup incompleto.');throw error;}
    }
    if(!info.isFile()||info.isSymbolicLink()||info.size!==asset.size)throw new Error('Arquivo de mídia inválido.');
    // Preserve the source layout so the database can be restored before or after migration.
    const flat=dirname(source)===resolve(mediaDirectory),file=flat?resolve(target,'media',asset.cacheKey):mediaPath(resolve(target,'media'),asset.accountId,asset.cacheKey);
    await mkdir(dirname(file),{recursive:true});await copyFile(source,file);
    const digest=(data:Buffer)=>createHash('sha256').update(data).digest('hex');
    const sha256=digest(await readFile(source));if(digest(await readFile(file))!==sha256)throw new Error('Falha na verificação da cópia.');
    manifest.push({accountId:asset.accountId,key:asset.cacheKey,size:info.size,sha256});
  }
  await writeFile(resolve(target,'manifest.json'),JSON.stringify({version:1,createdAt:new Date().toISOString(),files:manifest},null,2),{flag:'wx'});
  return {files:manifest.length,bytes:manifest.reduce((n,f)=>n+f.size,0)};
}
