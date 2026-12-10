import { useEffect,useRef,useState,type FormEvent } from 'react';
import type { ConnectionInfo,PublicAccount,QrResponse } from '@myzap/contracts';
import { api } from './api.js';
const labels:Record<string,string>={reserved:'Preparando sua conexão',provisioning:'Criando sua sessão',awaiting_link:'Conecte pelo aplicativo oficial',connected:'WhatsApp conectado',relink_required:'Conecte novamente',error:'A conexão precisa de atenção',reconciliation_required:'Verificando sua conexão'};
export function ConnectionPanel({accounts,onAccountChange}:{accounts:PublicAccount[];onAccountChange?:()=>void}){
  const [id,setId]=useState(accounts[0]?.id??null),[canConnect,setCanConnect]=useState(false),[info,setInfo]=useState<ConnectionInfo|null>(null);
  const [qr,setQr]=useState<QrResponse|null>(null),[code,setCode]=useState(''),[phone,setPhone]=useState(''),[showCode,setShowCode]=useState(false);
  const [busy,setBusy]=useState(false),[error,setError]=useState('');const alive=useRef(true);const actionAbort=useRef<AbortController|null>(null);
  useEffect(()=>{alive.current=true;const c=new AbortController();api<{canConnect:boolean}>('/accounts/connection-options',undefined,c.signal).then(p=>{if(alive.current)setCanConnect(p.canConnect);}).catch(()=>{});
    return()=>{alive.current=false;c.abort();actionAbort.current?.abort();};},[]);
  useEffect(()=>{
    if(!id)return;let active=true,running=false,connected=false,delay=3000,lastQr=0;let timer:ReturnType<typeof setTimeout>|undefined;let controller:AbortController|undefined;
    async function poll(){
      if(!active||running||document.hidden)return;running=true;controller=new AbortController();
      try{
        const next=await api<ConnectionInfo>(`/accounts/${id}/connection`,undefined,controller.signal);if(!active)return;setInfo(next);delay=3000;
        connected=next.status==='connected';if(connected){setQr(null);setCode('');setPhone('');return;}
        if(next.status==='awaiting_link'&&next.capabilities.qr&&Date.now()-lastQr>=5000){lastQr=Date.now();const value=await api<QrResponse>(`/accounts/${id}/connection/qr`,undefined,controller.signal);if(active)setQr(value);}
        if(next.status!=='awaiting_link'){setQr(null);setCode('');}
      }catch(e){if(active&&!controller.signal.aborted){setError(e instanceof Error?e.message:'Não foi possível verificar a conexão.');delay=Math.min(15000,delay*2);}}
      finally{running=false;if(active&&!connected&&!document.hidden)timer=setTimeout(poll,delay);}
    }
    const visibility=()=>{clearTimeout(timer);if(document.hidden){controller?.abort();setQr(null);setCode('');setPhone('');}else{connected=false;void poll();}};
    document.addEventListener('visibilitychange',visibility);void poll();
    return()=>{active=false;clearTimeout(timer);controller?.abort();document.removeEventListener('visibilitychange',visibility);setQr(null);setCode('');};
  },[id]);
  async function connect(){if(busy)return;setBusy(true);setError('');actionAbort.current=new AbortController();
    try{const p=await api<{accountId:string}>('/accounts/connect',{},actionAbort.current.signal);if(alive.current){setId(p.accountId);onAccountChange?.();}}
    catch(e){if(alive.current)setError(e instanceof Error?e.message:'Não foi possível conectar.');}finally{if(alive.current)setBusy(false);}}
  async function resume(){if(!id||busy)return;setBusy(true);setError('');actionAbort.current=new AbortController();
    try{await api(`/accounts/${id}/connection/resume`,{},actionAbort.current.signal);if(alive.current){setInfo(null);setQr(null);}}
    catch(e){if(alive.current)setError(e instanceof Error?e.message:'Não foi possível retomar.');}finally{if(alive.current)setBusy(false);}}
  async function pairing(event:FormEvent){event.preventDefault();if(!id||busy)return;setBusy(true);setError('');actionAbort.current=new AbortController();
    try{const value=await api<{code:string}>(`/accounts/${id}/connection/pairing-code`,{phoneNumber:phone},actionAbort.current.signal);if(alive.current)setCode(value.code);}
    catch(e){if(alive.current)setError(e instanceof Error?e.message:'Não foi possível gerar o código.');}finally{if(alive.current){setPhone('');setBusy(false);}}}
  return <div className={'connection-panel'+(id&&(!info||info.status==='connected')?' is-status-only':'')}>{!id?<div className="empty"><span aria-hidden="true">↗</span><h3>Nenhuma conta vinculada</h3><p>Conecte sua conta pelo aplicativo oficial do WhatsApp.</p>
    <button onClick={connect} disabled={!canConnect||busy}>{busy?'Preparando…':'Conectar WhatsApp'}</button>{!canConnect&&<p>A conexão de novas contas ainda está indisponível.</p>}</div>:<div className="empty">
      <h3>{info?.status?labels[info.status]??'Verificando conexão':'Verificando conexão'}</h3>
      {info?.status==='awaiting_link'&&<p>Abra Dispositivos conectados no WhatsApp e autorize esta conexão.</p>}
      {qr&&<img className="pairing-qr" src={`data:${qr.qr.mimeType};base64,${qr.qr.dataBase64}`} alt="QR de vinculação"/>}
      {info?.status==='connected'&&<p>Conta pronta para consultar suas conversas.</p>}
      {info?.capabilities.pairingCode&&<><button className="secondary" onClick={()=>setShowCode(!showCode)}>Usar código de vinculação</button>{showCode&&<form onSubmit={pairing}>
        <label>Número com código do país<input type="tel" autoComplete="off" placeholder="Formato internacional com +" value={phone} onChange={e=>setPhone(e.target.value)} pattern="\+[1-9][0-9]{7,14}" required/></label><button disabled={busy}>Gerar código</button></form>}</>}
      {code&&<p className="pairing-code" role="status">Código de vinculação: <strong>{code}</strong></p>}
      {info?.capabilities.resume&&info.status!=='awaiting_link'&&<button disabled={busy} onClick={resume}>Retomar conexão</button>}
    </div>}{error&&<p role="alert" className="error">{error}</p>}</div>;
}
