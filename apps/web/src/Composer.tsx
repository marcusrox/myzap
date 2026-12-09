import {useEffect,useLayoutEffect,useRef,useState,type FormEvent} from 'react';
import type {ConversationItem,MessageItem,SendCapabilities,SendCommand} from '@myzap/contracts';
import {api,ApiFailure} from './api.js';
import {Icon} from './Icon.js';

export interface Draft {text:string;reply:Pick<MessageItem,'id'|'direction'|'participantName'|'contentState'|'body'|'type'>|null}
export const sendErrors:Record<string,string>={QUOTE_UNAVAILABLE:'A mensagem citada não está mais disponível. Remova a citação para continuar.',PHONE_NOT_REGISTERED:'Esse número não está registrado no WhatsApp.',CONNECTION_NOT_READY:'O WhatsApp precisa estar conectado para enviar.',CAPABILITY_UNSUPPORTED:'O envio ainda não está habilitado nesta instalação.',SEND_KEY_CONFLICT:'Esta solicitação já foi usada com outro conteúdo. Confira o histórico antes de continuar.',SEND_REJECTED:'O WhatsApp recusou o envio.',AUTH_REQUIRED:'Entre novamente para continuar.',RATE_LIMITED:'Muitas solicitações. Aguarde um minuto antes de tentar novamente.',SESSION_CONFLICT:'O vínculo precisa ser verificado antes de enviar.'};
const failure=(e:unknown)=>e instanceof ApiFailure?(sendErrors[e.code??'']??e.message):'Não foi possível consultar o servidor.';

export function Composer({account,conversation,enabled,online,draft,onDraft,onAccepted}:{account:string;conversation:string;enabled:boolean;online:boolean;draft:Draft;onDraft:(d:Draft)=>void;onAccepted:()=>void}){
  const storageKey=`myzap-send:${account}:${conversation}`;
  const [pending,setPending]=useState<string|null>(()=>{try{return sessionStorage.getItem(storageKey);}catch{return null;}});
  const key=useRef<string|null>(pending),busyRef=useRef(false),alive=useRef(true);
  const [busy,setBusy]=useState(false),[error,setError]=useState('');
  const current=useRef(draft);current.current=draft;
  const callback=useRef(onAccepted);callback.current=onAccepted;
  const update=useRef(onDraft);update.current=onDraft;
  const input=useRef<HTMLTextAreaElement>(null);
  const resizeInput=()=>{const el=input.current;if(el){el.style.height='auto';el.style.height=`${Math.min(132,Math.max(42,el.scrollHeight+2))}px`;}};
  useLayoutEffect(resizeInput,[draft.text]);
  useEffect(()=>{window.addEventListener('resize',resizeInput);return()=>window.removeEventListener('resize',resizeInput);},[]);
  function remember(value:string|null){key.current=value;setPending(value);try{if(value)sessionStorage.setItem(storageKey,value);else sessionStorage.removeItem(storageKey);}catch{/* Request key stays in memory if storage is unavailable. */}}
  const accepted=(c:SendCommand)=>{remember(null);const d=current.current;if(d.text===c.text)update.current({...d,text:'',reply:null});callback.current();};
  useEffect(()=>{alive.current=true;const controller=new AbortController();const saved=key.current;
    if(saved)void api<SendCommand>(`/accounts/${account}/send-commands/by-key/${saved}`,undefined,controller.signal).then(c=>{if(alive.current)accepted(c);}).catch(()=>{});
    return()=>{alive.current=false;controller.abort();};
    // Restoring a request is scoped to this mounted conversation, never a new submission.
  },[]);
  useEffect(()=>{if(draft.reply)input.current?.focus();},[draft.reply?.id]);
  async function check(){if(busyRef.current||!key.current)return;busyRef.current=true;setBusy(true);setError('');
    try{const c=await api<SendCommand>(`/accounts/${account}/send-commands/by-key/${key.current}`);if(alive.current)accepted(c);}
    catch(e){if(alive.current)setError(e instanceof ApiFailure&&e.code==='RESOURCE_NOT_FOUND'?'Ainda não encontramos a confirmação. Confira o histórico e tente novamente com o mesmo texto.':failure(e));}
    finally{busyRef.current=false;if(alive.current)setBusy(false);}
  }
  async function submit(event?:FormEvent){event?.preventDefault();if(busyRef.current||!online||!enabled||!draft.text.trim()||draft.text.length>4000)return;
    busyRef.current=true;setBusy(true);setError('');const snapshot={...draft},requestKey=key.current??crypto.randomUUID();remember(requestKey);
    try{
      // A lost HTTP response is retried with the same key; the backend returns the original command.
      const c=await api<SendCommand>(`/accounts/${account}/conversations/${conversation}/send-text`,{requestKey,text:snapshot.text,replyTo:snapshot.reply?.id??null});
      if(alive.current)accepted(c);
    }catch(e){if(alive.current){
      if(e instanceof ApiFailure&&e.status&&e.status<500&&e.code!=='SEND_KEY_CONFLICT')remember(null);
      setError(failure(e));
    }}finally{busyRef.current=false;if(alive.current){setBusy(false);input.current?.focus();}}
  }
  return <form className="composer" aria-label="Escrever mensagem" onSubmit={event=>void submit(event)}>
    {draft.reply&&<div className="composer-quote"><div><strong>Respondendo a {draft.reply.direction==='outgoing'?'você':draft.reply.participantName??'mensagem'}</strong><p>{draft.reply.contentState==='revoked'?'Mensagem apagada':draft.reply.body?.slice(0,160)??({image:'Foto',audio:'Áudio',document:'Arquivo'}[draft.reply.type]??'Mensagem')}</p></div><button type="button" className="secondary" disabled={busy} aria-label="Cancelar resposta" onClick={()=>onDraft({...draft,reply:null})}>×</button></div>}
    {!online&&<p className="composer-hint" role="status">Sem internet. Seu rascunho permanece aqui; nada será enviado automaticamente.</p>}
    {!enabled&&<p className="composer-hint">Envio indisponível. Verifique o vínculo e a habilitação do envio.</p>}
    {pending&&!busy&&<p className="composer-hint" role="status">Confirmação da solicitação pendente. Confira o resultado antes de mudar o texto. <button type="button" className="secondary" disabled={!online} onClick={()=>void check()}>Consultar solicitação</button></p>}
    <div className="composer-row"><label className="sr-only" htmlFor="message-text">Mensagem</label><textarea id="message-text" ref={input} rows={1} maxLength={4000} value={draft.text} disabled={busy} placeholder="Mensagem" onChange={event=>onDraft({...draft,text:event.target.value})} onKeyDown={event=>{if((event.ctrlKey||event.metaKey)&&event.key==='Enter'&&!event.nativeEvent.isComposing){event.preventDefault();void submit();}}}/><button type="submit" aria-label="Enviar" title={busy?'Registrando mensagem…':'Enviar mensagem'} disabled={busy||!online||!enabled||!draft.text.trim()||draft.text.length>4000}><Icon name={busy?'refresh':'send'} className={busy?'is-spinning':''}/></button></div>
    {draft.text.length>=3600&&<p className="composer-hint">{draft.text.length}/4000 caracteres</p>}
    {error&&<p role="alert" className="composer-error">{error}</p>}
  </form>;
}

export function NewConversation({account,capabilities,onClose,onOpen}:{account:string;capabilities:SendCapabilities;onClose:()=>void;onOpen:(c:ConversationItem)=>void}){
  const dialog=useRef<HTMLDialogElement>(null),[phone,setPhone]=useState(''),[busy,setBusy]=useState(false),[error,setError]=useState('');
  const submitting=useRef(false),controller=useRef(new AbortController());
  useEffect(()=>{controller.current=new AbortController();const el=dialog.current!;el.showModal();return()=>{controller.current.abort();el.close();};},[]);
  async function submit(event:FormEvent){event.preventDefault();if(submitting.current)return;submitting.current=true;setBusy(true);setError('');
    try{if(!/^\+[1-9][0-9]{7,14}$/.test(phone.replace(/[\s().-]/g,''))){setError('Inclua +, o código do país e o número completo.');return;}const r=await api<{conversation:ConversationItem}>(`/accounts/${account}/new-conversation`,{phoneNumber:phone},controller.current.signal);if(!controller.current.signal.aborted)onOpen(r.conversation);}
    catch(e){if(!controller.current.signal.aborted)setError(failure(e));}finally{submitting.current=false;if(!controller.current.signal.aborted)setBusy(false);}
  }
  return <dialog ref={dialog} className="reaction-dialog new-conversation-dialog" aria-labelledby="new-conversation-title" onClose={onClose}><div className="reaction-dialog-heading"><h2 id="new-conversation-title">Nova conversa</h2><button className="secondary" aria-label="Fechar nova conversa" onClick={()=>dialog.current?.close()}>Fechar</button></div><form onSubmit={event=>void submit(event)}><label>Número com código do país<input type="tel" autoComplete="off" value={phone} placeholder="+55 DDD número" maxLength={40} required disabled={busy} onChange={event=>setPhone(event.target.value)}/></label><p className="hint">Confira o número antes de abrir. Nenhuma mensagem será enviada até você tocar em Enviar na conversa.</p><button disabled={busy||!capabilities.newConversation}>{busy?'Consultando…':'Abrir conversa'}</button>{error&&<p role="alert" className="composer-error">{error}</p>}</form></dialog>;
}
