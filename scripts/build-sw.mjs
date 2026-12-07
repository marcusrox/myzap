import { readdir, readFile, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
const root=new URL('../apps/web/dist/',import.meta.url);
const assets=await readdir(new URL('assets/',root));
const files=['/','/index.html','/manifest.webmanifest','/icon.svg','/icon-192.png','/icon-512.png',...assets.map(name=>'/assets/'+name)];
const hash=createHash('sha256');for(const file of files)hash.update(await readFile(new URL(file==='/'?'index.html':file.slice(1),root)));
const cache='myzap-shell-'+hash.digest('hex').slice(0,16);
const script=`const CACHE=${JSON.stringify(cache)},FILES=${JSON.stringify(files)};
self.addEventListener('install',event=>event.waitUntil(caches.open(CACHE).then(cache=>cache.addAll(FILES))));
self.addEventListener('activate',event=>event.waitUntil(caches.keys().then(keys=>Promise.all(keys.filter(key=>key.startsWith('myzap-shell-')&&key!==CACHE).map(key=>caches.delete(key)))).then(()=>self.clients.claim())));
self.addEventListener('message',event=>{if(event.data?.type==='SKIP_WAITING')self.skipWaiting();});
self.addEventListener('fetch',event=>{
 const url=new URL(event.request.url);
 if(event.request.method!=='GET'||url.origin!==self.location.origin||url.search||!FILES.includes(url.pathname))return;
 event.respondWith(caches.open(CACHE).then(async cache=>{const cached=await cache.match(url.pathname);return cached||fetch(event.request);}));
});
`;
await writeFile(new URL('sw.js',root),script);
