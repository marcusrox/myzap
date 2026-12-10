import { useState } from 'react';
import { Icon, avatarStyle } from './Icon.js';

export function Avatar({account,id,kind,name,compact=false}:{account:string;id:string;kind:string;name:string;compact?:boolean}){
  // A new hourly URL permits retries after a missing photo or temporary failure.
  const src=`/api/accounts/${encodeURIComponent(account)}/conversations/${encodeURIComponent(id)}/avatar?v=${Math.floor(Date.now()/3600000)}`;
  const [failed,setFailed]=useState<string|null>(null);
  return <span className={'avatar'+(compact?' chat-avatar':'')} style={avatarStyle(id)} aria-hidden="true">
    {kind==='group'?<Icon name="group"/>:name.slice(0,1)}
    {failed!==src&&<img key={src} src={src} alt="" loading={compact?'eager':'lazy'} decoding="async" onError={()=>setFailed(src)}/>}
  </span>;
}
