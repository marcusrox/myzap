import { useEffect, useState } from 'react';
export function PwaControls(){
  const [waiting,setWaiting]=useState<ServiceWorker|null>(null);
  useEffect(()=>{
    if(!('serviceWorker' in navigator)||!import.meta.env.PROD)return;
    let active=true;const controlled=!!navigator.serviceWorker.controller;
    const changed=()=>{if(controlled)location.reload();};navigator.serviceWorker.addEventListener('controllerchange',changed);
    void navigator.serviceWorker.register('/sw.js').then(registration=>{
      if(active&&registration.waiting)setWaiting(registration.waiting);
      registration.addEventListener('updatefound',()=>{const next=registration.installing;next?.addEventListener('statechange',()=>{if(active&&next.state==='installed'&&navigator.serviceWorker.controller)setWaiting(next);});});
    }).catch(()=>{});
    return()=>{active=false;navigator.serviceWorker.removeEventListener('controllerchange',changed);};
  },[]);
  return waiting?<div className="pwa-update" role="status">Uma atualização está disponível. <button onClick={()=>{for(const audio of document.querySelectorAll('audio'))audio.pause();waiting.postMessage({type:'SKIP_WAITING'});}}>Atualizar agora</button></div>:null;
}
