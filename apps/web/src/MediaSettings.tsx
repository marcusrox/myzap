import {useEffect,useState} from 'react';
import type {UserPreferences} from '@myzap/contracts';
import {api} from './api.js';
import {Icon} from './Icon.js';

interface ArchiveStatus {stored:number;bytes:number;pending:number;running:number;unavailable:number;storageFull:boolean;retrying:number}
export function MediaSettings({account,preferences,busy,online,onToggle}:{account:string;preferences:UserPreferences|null;busy:boolean;online:boolean;onToggle:(key:'downloadDirectMedia'|'downloadGroupMedia')=>void}){
  const [status,setStatus]=useState<ArchiveStatus|null>(null),[error,setError]=useState(''),[retrying,setRetrying]=useState(false);
  useEffect(()=>{
    const controller=new AbortController();let pending=false;
    const refresh=async()=>{if(pending||!online)return;pending=true;try{const next=await api<ArchiveStatus>(`/accounts/${account}/media-archive`,undefined,controller.signal);if(!controller.signal.aborted){setStatus(next);setError('');}}catch{if(!controller.signal.aborted)setError('Não foi possível consultar o armazenamento.');}finally{pending=false;}};
    void refresh();const timer=setInterval(()=>void refresh(),5000);
    return()=>{controller.abort();clearInterval(timer);};
  },[account,online]);
  return <section className="receipt-settings" aria-labelledby="media-settings-title">
    <h3 id="media-settings-title" className="settings-section-title"><Icon name="download"/>Mídias e armazenamento</h3>
    <p>Os originais baixados ficam guardados, mesmo se a mensagem for apagada no WhatsApp. Abrir uma mídia também guarda seu original.</p>
    <label><input type="checkbox" checked={preferences?.downloadDirectMedia??true} disabled={!preferences||busy||!online} onChange={()=>onToggle('downloadDirectMedia')}/>Baixar automaticamente mídias de conversas individuais</label>
    <label><input type="checkbox" checked={preferences?.downloadGroupMedia??false} disabled={!preferences||busy||!online} onChange={()=>onToggle('downloadGroupMedia')}/>Baixar automaticamente mídias de grupos</label>
    <p>As opções também se aplicam às mídias antigas disponíveis no histórico importado. Desativar não apaga arquivos guardados; downloads em andamento serão concluídos.</p>
    {status&&<p role="status">{status.stored} originais guardados · {(status.bytes/1048576).toLocaleString('pt-BR',{maximumFractionDigits:1})} MiB · {status.pending+status.running} downloads pendentes{status.unavailable>0?` · ${status.unavailable} indisponíveis`:''}{status.retrying>0?` · ${status.retrying} aguardando nova tentativa`:''}</p>}
    {status?.storageFull&&<p className="error" role="alert">Sem espaço para guardar novas mídias. Os arquivos existentes foram preservados. Libere espaço no servidor para retomar os downloads.</p>}
    {status&&(status.unavailable>0||status.retrying>0)&&<button className="secondary" disabled={!online||retrying} onClick={async()=>{setRetrying(true);try{await api(`/accounts/${account}/media-archive/retry`,{});setError('');}catch{setError('Não foi possível solicitar uma nova tentativa.');}finally{setRetrying(false);}}}>Tentar downloads novamente</button>}
    {!online&&<p>Conecte-se à internet para alterar as opções.</p>}
    {error&&<p className="error" role="alert">{error}</p>}
  </section>;
}
