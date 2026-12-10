import { Fragment,useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import type { ConversationItem, ConversationPage, MessageItem, MessagePage, ReceiptCommand, ReceiptRequest, UserPreferences,SendCommand,SendCapabilities,HistorySyncState } from '@myzap/contracts';
import { api } from './api.js';
import { Icon } from './Icon.js';
import { Avatar } from './Avatar.js';
import {MediaSettings} from './MediaSettings.js';
import { ImageMessage } from './ImageMessage.js';
import {Composer,NewConversation,sendErrors,type Draft} from './Composer.js';

const time=(value:string|null)=>value?new Intl.DateTimeFormat('pt-BR',{hour:'2-digit',minute:'2-digit'}).format(new Date(value)):'';
const title=(c:ConversationItem)=>c.name||c.displayName||(c.kind==='group'?'Grupo sem nome':'Conversa sem nome');
const appendConversations=(current:ConversationItem[],incoming:ConversationItem[])=>{const ids=new Set(current.map(c=>c.id));return [...current,...incoming.filter(c=>{if(ids.has(c.id))return false;ids.add(c.id);return true;})];};
function historyStatus(sync:HistorySyncState|null,loading:boolean,online:boolean){
  if(!online)return {label:'Histórico local',hint:'Sem internet. Exibindo o histórico já importado.'};
  if(!sync)return {label:loading?'Verificando histórico…':'Histórico não verificado',hint:'Não foi possível confirmar a situação da importação.'};
  const last=sync.lastSuccessAt&&Number.isFinite(Date.parse(sync.lastSuccessAt))?` Última importação concluída: ${new Date(sync.lastSuccessAt).toLocaleString('pt-BR')}.`:'';
  if(sync.status==='never')return {label:'Histórico ainda não sincronizado',hint:'A primeira importação ainda não foi realizada.'};
  if(sync.status==='pending')return {label:'Sincronizando histórico…',hint:'A importação está na fila ou em andamento.'+last};
  if(sync.status==='failed')return {label:'Falha ao sincronizar · Tente novamente',hint:'O histórico já importado continua disponível. Use Sincronizar agora em Configurações → Histórico para tentar novamente.'+last};
  if(sync.status==='done'&&sync.coverage==='partial')return {label:'Histórico parcial',hint:'A importação terminou com limites ou conteúdo não suportado; mensagens antigas podem não ter sido importadas.'+last};
  if(sync.status==='done'&&sync.coverage==='available')return {label:'Histórico importado',hint:'Importação concluída para o histórico disponibilizado pelo WhatsApp. Não garante todas as mensagens antigas.'+last};
  return {label:'Histórico não verificado',hint:'A cobertura do histórico não pôde ser confirmada.'+last};
}
type MessageAnchor={id:string;offset:number;scrollTop:number;scrollHeight:number};
const captureMessageAnchor=(root:HTMLDivElement|null):MessageAnchor|null=>{if(!root)return null;const top=root.getBoundingClientRect().top,first=[...root.querySelectorAll<HTMLElement>('[data-message-id]')].find(el=>el.getBoundingClientRect().bottom>top);return first?{id:first.dataset.messageId!,offset:first.getBoundingClientRect().top-top,scrollTop:root.scrollTop,scrollHeight:root.scrollHeight}:null;};
const commandLabels:Record<string,string>={pending:'Confirmação pendente…',done:'Confirmação enviada.',failed:'Não foi possível enviar a confirmação.',cancelled:'Confirmação cancelada pela preferência atual.',unknown:'Resultado da confirmação desconhecido. Não reenviamos automaticamente.'};
const day=(value:string|null)=>value?new Date(value).toLocaleDateString('pt-BR'):null;
const dateLabel=(value:string)=>{const date=new Date(value),today=new Date(),yesterday=new Date();yesterday.setDate(today.getDate()-1);return day(value)===day(today.toISOString())?'Hoje':day(value)===day(yesterday.toISOString())?'Ontem':new Intl.DateTimeFormat('pt-BR',{day:'numeric',month:'long',...(date.getFullYear()!==today.getFullYear()?{year:'numeric'}:{})}).format(date);};
const together=(a:MessageItem|undefined,b:MessageItem|undefined)=>!!(a&&b&&a.sentAt&&b.sentAt&&a.direction===b.direction&&a.participant===b.participant&&day(a.sentAt)===day(b.sentAt)&&Date.parse(b.sentAt)-Date.parse(a.sentAt)>=0&&Date.parse(b.sentAt)-Date.parse(a.sentAt)<300000);

function MessageStatus({message:m}:{message:MessageItem}){
  const label=m.ackError?'Falha no envio':(m.ack??0)>=3?'Lida':(m.ack??0)>=2?'Entregue':'Enviada';
  return <div className="message-meta">{m.editedAt&&<span>editada</span>}<time dateTime={m.sentAt??undefined}>{time(m.sentAt)}</time>{m.direction==='outgoing'&&<span className={`delivery-status ${(m.ack??0)>=3?'is-read':''} ${m.ackError?'is-error':''}`} role="img" aria-label={label} title={label}><Icon name={m.ackError?'alert':(m.ack??0)>=2?'checks':'check'}/></span>}</div>;
}

function ConversationMenu({canRead,onRead,onSettings,onLogout}:{canRead:boolean;onRead:()=>void;onSettings?:()=>void;onLogout?:()=>void}){
  const [open,setOpen]=useState(false),root=useRef<HTMLDivElement>(null),trigger=useRef<HTMLButtonElement>(null),id=useId();
  useEffect(()=>{if(!open)return;const outside=(event:PointerEvent)=>{if(!root.current?.contains(event.target as Node))setOpen(false);};const escape=(event:KeyboardEvent)=>{if(event.key==='Escape'){event.preventDefault();setOpen(false);trigger.current?.focus();}};document.addEventListener('pointerdown',outside);document.addEventListener('keydown',escape);return()=>{document.removeEventListener('pointerdown',outside);document.removeEventListener('keydown',escape);};},[open]);
  const act=(action:()=>void)=>{setOpen(false);trigger.current?.focus();action();};
  return <div ref={root} className="chat-options"><button ref={trigger} className="chat-icon-button" aria-label="Opções da conversa" aria-expanded={open} aria-controls={id} onClick={()=>setOpen(!open)}><Icon name="options"/></button>{open&&<div id={id} className="chat-options-menu" role="group" aria-label="Ações da conversa">{onSettings&&<button onClick={()=>act(onSettings)}><Icon name="settings"/>Configurações</button>}<button disabled={!canRead} onClick={()=>act(onRead)}><Icon name="checks"/>Marcar exibidas como lidas</button>{onLogout&&<button onClick={()=>act(onLogout)}><Icon name="logout"/>Sair</button>}</div>}</div>;
}

function MessageQuote({message,messages,account}:{message:MessageItem;messages:MessageItem[];account:string}){
  const quoted=message.quotedMessage??messages.find(item=>item.id===message.replyTo);
  const labels:Record<string,string>={image:'Foto',audio:'Áudio',document:'Arquivo',album:'Álbum de mídia',unsupported:'Conteúdo não suportado'};
  return <blockquote className="message-quote">{!quoted?'Mensagem citada não disponível no histórico local.':quoted.contentState==='revoked'?'Mensagem apagada':<>
    {quoted.type==='image'&&quoted.mediaId&&<ImageMessage account={account} mediaId={quoted.mediaId} compact/>}
    <div className="quote-copy">{quoted.type!=='text'&&<strong>{labels[quoted.type]??'Mensagem citada'}</strong>}{quoted.body&&<p>{quoted.body}</p>}{quoted.type==='text'&&!quoted.body&&'Texto indisponível.'}</div>
  </>}</blockquote>;
}

function Publication({message,loaded,onOpen}:{message:MessageItem;loaded:boolean;onOpen:()=>void}){
  const original=message.publication;
  const labels:Record<string,string>={image:'Imagem',audio:'Áudio',document:'Arquivo',reaction:'Reação',comment:'Comentário'};
  return original?<blockquote><strong>Publicação original</strong><p>{original.contentState==='revoked'?'Mensagem apagada':original.body??labels[original.type]??'Conteúdo indisponível'}</p>{loaded&&<button className="secondary" onClick={onOpen}>Ver publicação original</button>}</blockquote>:<p className="muted">{message.replyTo?'Publicação original não disponível no histórico local.':'Publicação original não identificada.'}</p>;
}

function ReactionDetails({message,onClose}:{message:MessageItem;onClose:()=>void}){
  const dialog=useRef<HTMLDialogElement>(null),titleId=useId();
  useEffect(()=>{const el=dialog.current!;el.showModal();return()=>el.close();},[]);
  return <dialog ref={dialog} className="reaction-dialog" aria-labelledby={titleId} onClose={onClose}>
    <div className="reaction-dialog-heading"><h3 id={titleId}>Reações ({message.reactions?.length??0})</h3><button className="secondary" onClick={()=>dialog.current?.close()} aria-label="Fechar reações">Fechar</button></div>
    <ul>{message.reactions?.length?message.reactions.map(r=><li key={r.id}><span className="reaction-emoji" aria-label={r.emoji??'Emoji indisponível'}>{r.emoji??'?'}</span><span>{r.name}</span></li>):<li>Nenhuma reação ativa.</li>}</ul>
  </dialog>;
}

function CommentDetails({message,onClose,onSeen}:{message:MessageItem;onClose:()=>void;onSeen:(ids:string[])=>Promise<void>}){
  const dialog=useRef<HTMLDialogElement>(null),list=useRef<HTMLUListElement>(null),titleId=useId(),seen=useRef(new Set<string>());
  useEffect(()=>{const el=dialog.current!;el.showModal();return()=>el.close();},[]);
  useEffect(()=>{
    const root=list.current;if(!root)return;
    const observer=new IntersectionObserver(entries=>{
      if(document.hidden)return;
      const ids=entries.filter(e=>e.isIntersecting&&e.intersectionRect.height>0).map(e=>(e.target as HTMLElement).dataset.commentId!).filter(id=>!seen.current.has(id)).slice(0,100);
      if(ids.length){ids.forEach(id=>seen.current.add(id));void onSeen(ids).catch(()=>ids.forEach(id=>seen.current.delete(id)));}
    },{root,threshold:0});
    for(const el of root.querySelectorAll('[data-comment-id]'))observer.observe(el);
    return()=>observer.disconnect();
  },[message.comments,onSeen]);
  return <dialog ref={dialog} className="reaction-dialog comment-dialog" aria-labelledby={titleId} onClose={onClose}>
    <div className="reaction-dialog-heading"><h3 id={titleId}>Comentários ({message.comments?.length??0})</h3><button className="secondary" onClick={()=>dialog.current?.close()} aria-label="Fechar comentários">Fechar</button></div>
    <ul ref={list}>{message.comments?.length?message.comments.map(c=><li key={c.id} data-comment-id={c.id}><div className="comment-heading"><strong>{c.name}</strong><time>{time(c.sentAt)}</time></div><p className={c.contentState==='revoked'||c.body===null?'muted':'message-body'}>{c.contentState==='revoked'?'Comentário apagado':c.body??'Texto do comentário indisponível.'}</p>{c.editedAt&&c.contentState!=='revoked'&&<small>editado</small>}</li>):<li>Nenhum comentário disponível.</li>}</ul>
  </dialog>;
}

function AudioMessage({message,account,onPlayed,playbackConsent}:{message:MessageItem;account:string;onPlayed:(id:string,revision:number)=>void;playbackConsent:()=>number|null}){
  const [alternate,setAlternate]=useState(false),[failed,setFailed]=useState(false);
  const audio=useRef<HTMLAudioElement>(null),consent=useRef<number|null>(null);
  useEffect(()=>{const el=audio.current;return()=>{if(el){el.pause();el.removeAttribute("src");el.load();}};},[]);
  useEffect(()=>{const el=audio.current;if(el&&!el.canPlayType(message.mimeType??'audio/ogg'))setAlternate(true);},[message.mimeType]);
  return <div className="audio-message"><audio ref={audio} controls preload="none" aria-label="Áudio recebido"
    src={`/api/accounts/${account}/media/${message.mediaId}?format=${alternate?'mp3':'original'}`}
    onPlay={event=>{consent.current=playbackConsent();for(const other of document.querySelectorAll('audio'))if(other!==event.currentTarget)other.pause();}}
    onPlaying={()=>{if(consent.current!==null)onPlayed(message.id,consent.current);}} onError={()=>setFailed(true)}/>
    {failed&&<p role="alert">Não foi possível reproduzir este áudio. <button className="secondary" onClick={()=>{setFailed(false);if(alternate)audio.current?.load();else setAlternate(true);}}>{alternate?'Tentar novamente':'Usar formato compatível'}</button></p>}
  </div>;
}

export function Inbox({account,onConversationChange,onOpenSettings,onLogout,renderSettings}:{account:string;onConversationChange?:(open:boolean)=>void;onOpenSettings?:()=>void;onLogout?:()=>void;renderSettings?:(receipts:ReactNode,history:ReactNode)=>ReactNode}){
  const [sendCapabilities,setSendCapabilities]=useState<SendCapabilities>({text:false,newConversation:false,maxTextLength:4000});
  const [commands,setCommands]=useState<SendCommand[]>([]),[drafts,setDrafts]=useState<Record<string,Draft>>({}),[newConversation,setNewConversation]=useState(false);
  const [conversations,setConversations]=useState<ConversationItem[]>([]),[conversationCursor,setConversationCursor]=useState<string|null>(null);
  const [loadingMore,setLoadingMore]=useState(false),[moreError,setMoreError]=useState(false),[refreshingList,setRefreshingList]=useState(false);
  const conversationList=useRef<HTMLElement>(null),conversationEnd=useRef<HTMLDivElement>(null),cursorRef=useRef<string|null>(null);
  const listAnchor=useRef<{id:string;offset:number;scrollTop:number}|null>(null);
  const moreFailed=useRef(false);
  const [selected,setSelected]=useState<ConversationItem|null>(null),[messages,setMessages]=useState<MessageItem[]>([]),[messageCursor,setMessageCursor]=useState<string|null>(null);
  const [loadingOlder,setLoadingOlder]=useState(false),[olderError,setOlderError]=useState(false);
  const messageStart=useRef<HTMLDivElement>(null),messageCursorRef=useRef<string|null>(null),olderFailed=useRef(false),messageGeneration=useRef(0),historyRequest=useRef<AbortController|null>(null);
  useEffect(()=>{onConversationChange?.(!!selected);},[selected?.id,onConversationChange]);
  const [preferences,setPreferences]=useState<UserPreferences|null>(null),[preferenceError,setPreferenceError]=useState('');
  const [reactionMessage,setReactionMessage]=useState<string|null>(null);
  const [commentMessage,setCommentMessage]=useState<string|null>(null);
  const [error,setError]=useState(''),[notice,setNotice]=useState(''),[loading,setLoading]=useState(true),[busy,setBusy]=useState(false);
  const [online,setOnline]=useState(navigator.onLine),[stream,setStream]=useState('Conectando…'),[historySync,setHistorySync]=useState<HistorySyncState|null>(null),[connectionStatus,setConnectionStatus]=useState(''),[newMessages,setNewMessages]=useState(false);
  const [syncAction,setSyncAction]=useState<'idle'|'requesting'|'queued'|'failed'>('idle');
  const [refreshError,setRefreshError]=useState(false);
  const syncAttempt=useRef(0);
  const syncStatus=historySync?.status??'',history=historyStatus(historySync,loading,online);
  const syncInProgress=syncStatus==='pending'||syncAction==='requesting'||syncAction==='queued';
  const syncFeedback=syncAction==='requesting'?'Solicitando sincronização…':syncAction==='queued'?'Sincronização na fila…':syncAction==='failed'?'Falha ao sincronizar · Tente novamente':refreshError?'Não foi possível atualizar · Tente novamente':null;
  const syncHint=syncFeedback?syncAction==='failed'||refreshError?'O histórico já importado continua disponível. Use Sincronizar agora em Configurações → Histórico para tentar novamente.':'Aguardando confirmação do andamento da sincronização.':history.hint;
  const currentConversations=useRef(conversations);currentConversations.current=conversations;
  const pane=useRef<HTMLDivElement>(null),selection=useRef(selected),currentMessages=useRef(messages),prefs=useRef(preferences);
  selection.current=selected;currentMessages.current=messages;prefs.current=preferences;
  const controller=useRef(new AbortController()),refreshing=useRef(false),refreshAgain=useRef(false),nearBottom=useRef(true),anchor=useRef<MessageAnchor|null>(null),initialScroll=useRef(true);
  const visible=useRef(new Set<string>()),marked=useRef(new Set<string>()),suppressAutomatic=useRef(new Set<string>()),played=useRef(new Set<string>());
  const queued=useRef(new Set<string>()),markTimer=useRef<ReturnType<typeof setTimeout>|undefined>(undefined);
  const conversationButton=useRef<HTMLButtonElement>(null);
  const request=useCallback(<T,>(path:string,body?:unknown)=>api<T>(path,body,controller.current.signal),[]);
  const refresh=useCallback(async()=>{
    if(refreshing.current){refreshAgain.current=true;return;}
    refreshing.current=true;setRefreshingList(true);
    try {
      do {
        refreshAgain.current=false;const current=selection.current,syncVersion=syncAttempt.current;
        const [page,p,connection,capabilities,sync]=await Promise.all([request<ConversationPage>(`/accounts/${account}/conversations`),request<UserPreferences>('/preferences'),request<{status:string|null;lastError:string|null}>(`/accounts/${account}/overview`),request<SendCapabilities>(`/accounts/${account}/send-capabilities`),request<HistorySyncState>(`/accounts/${account}/sync`).catch(()=>null)]);
        setSendCapabilities(capabilities);
        let fresh=appendConversations([],page.items),listCursor=page.nextCursor;const wantedConversations=Math.max(30,currentConversations.current.length),visited=new Set<string>();
        while(listCursor&&fresh.length<wantedConversations){if(visited.has(listCursor))throw new Error('Não foi possível atualizar as conversas.');visited.add(listCursor);const older:ConversationPage=await request<ConversationPage>(`/accounts/${account}/conversations?cursor=${encodeURIComponent(listCursor)}`);fresh=appendConversations(fresh,older.items);listCursor=older.nextCursor;}
        const nav=conversationList.current;listAnchor.current=null;
        if(nav&&nav.clientHeight>0&&nav.scrollTop>0){const top=nav.getBoundingClientRect().top,first=[...nav.querySelectorAll<HTMLElement>('[data-conversation-id]')].find(el=>el.getBoundingClientRect().bottom>top);if(first)listAnchor.current={id:first.dataset.conversationId!,offset:first.getBoundingClientRect().top-top,scrollTop:nav.scrollTop};}
        currentConversations.current=fresh;cursorRef.current=listCursor;
        setConversations(fresh);setConversationCursor(listCursor);if(!listCursor){moreFailed.current=false;setMoreError(false);}setPreferences(old=>!old||p.revision>=old.revision?p:old);if(syncVersion===syncAttempt.current){setHistorySync(sync);setSyncAction(action=>action==='queued'?'idle':action);}setConnectionStatus(connection.lastError?'unavailable':connection.status??'');
        if(current){
          const outgoing=await request<{items:SendCommand[]}>(`/accounts/${account}/conversations/${current.id}/send-commands`);
          const wanted=Math.max(30,currentMessages.current.length),oldest=currentMessages.current[0],seen=new Set<string>(),visited=new Set<string>();let cursor:string|null=null;const all:MessageItem[]=[];let nextConversation:MessagePage["conversation"];
          let coversOldest=!oldest?.sentAt;
          do{if(cursor){if(visited.has(cursor))throw new Error('Não foi possível atualizar as mensagens.');visited.add(cursor);}const next:MessagePage=await request<MessagePage>(`/accounts/${account}/conversations/${current.id}/messages${cursor?'?cursor='+encodeURIComponent(cursor):''}`);for(const m of next.items)if(!seen.has(m.id)){seen.add(m.id);all.push(m);}nextConversation=next.conversation;cursor=next.nextCursor;const last=all.at(-1);coversOldest=!oldest?.sentAt||!!(last&&last.sentAt&&(last.sentAt<oldest.sentAt||last.sentAt===oldest.sentAt&&last.id<=oldest.id));}while(cursor&&(all.length<wanted||!coversOldest)&&selection.current?.id===current.id);
          if(selection.current?.id===current.id){
            setCommands(outgoing.items.reverse());
            if(!nearBottom.current&&all.some(m=>!currentMessages.current.some(old=>old.id===m.id)))setNewMessages(true);
            if(!initialScroll.current&&!nearBottom.current)anchor.current=captureMessageAnchor(pane.current);
            const ordered=all.reverse();currentMessages.current=ordered;messageCursorRef.current=cursor;
            setMessages(ordered);setMessageCursor(cursor);if(!cursor){olderFailed.current=false;setOlderError(false);}if(nextConversation){setSelected(old=>old?{...old,...nextConversation}:old);}
          }
        }
        setError('');setRefreshError(false);
      }while(refreshAgain.current&&!controller.current.signal.aborted);
    }catch(e){if(!controller.current.signal.aborted){if(selection.current)setError(e instanceof Error?e.message:'Não foi possível atualizar.');else setRefreshError(true);setSyncAction(action=>action==='queued'?'idle':action);}}
    finally{refreshing.current=false;if(!controller.current.signal.aborted){setLoading(false);setRefreshingList(false);}}
  },[account,request]);
  useEffect(()=>{
    controller.current=new AbortController();let source:EventSource|undefined;
    const connect=()=>{
      source?.close();if(document.hidden||!navigator.onLine)return;
      let reconnecting=false;
      setStream('Conectando…');
      source=new EventSource(`/api/accounts/${account}/events`);
      source.onopen=()=>{setStream('Conectado');if(reconnecting){reconnecting=false;void refresh();}};
      source.addEventListener('invalidate',()=>{setStream('Conectado');void refresh();});
      source.addEventListener('expired',()=>{source?.close();window.dispatchEvent(new Event('myzap:expired'));});
      source.onerror=()=>{reconnecting=true;setStream('Reconectando…');void request(`/accounts/${account}/overview`).catch(()=>{});};
    };
    const visibility=()=>{if(document.hidden){source?.close();for(const el of document.querySelectorAll('audio'))el.pause();}else{connect();void refresh();}};
    const network=()=>{setOnline(navigator.onLine);connect();if(navigator.onLine)void refresh();};
    const fallback=setInterval(()=>{if(!document.hidden&&navigator.onLine&&source?.readyState!==EventSource.OPEN)void refresh();},15000);
    document.addEventListener('visibilitychange',visibility);window.addEventListener('online',network);window.addEventListener('offline',network);
    connect();void refresh();
    return()=>{controller.current.abort();source?.close();clearInterval(fallback);clearTimeout(markTimer.current);document.removeEventListener('visibilitychange',visibility);window.removeEventListener('online',network);window.removeEventListener('offline',network);};
  },[account,refresh,request]);
  useEffect(()=>{messageGeneration.current++;historyRequest.current?.abort();initialScroll.current=true;nearBottom.current=true;anchor.current=null;currentMessages.current=[];messageCursorRef.current=null;olderFailed.current=false;visible.current.clear();marked.current.clear();queued.current.clear();clearTimeout(markTimer.current);setMessages([]);setCommands([]);setMessageCursor(null);setLoadingOlder(false);setOlderError(false);setReactionMessage(null);setCommentMessage(null);setNewMessages(false);setNotice('');void refresh();},[selected?.id,refresh]);
  useEffect(()=>{if(reactionMessage&&!messages.some(m=>m.id===reactionMessage))setReactionMessage(null);},[messages,reactionMessage]);
  useEffect(()=>{if(commentMessage&&!messages.some(m=>m.id===commentMessage))setCommentMessage(null);},[messages,commentMessage]);
  useEffect(()=>{if(!selected)return;setDrafts(old=>{const d=old[selected.id],latest=d?.reply?messages.find(m=>m.id===d.reply?.id):undefined;if(!d?.reply||!latest||latest.contentState===d.reply.contentState&&latest.body===d.reply.body)return old;return {...old,[selected.id]:{...d,reply:latest}};});},[messages,selected?.id]);
  const markCommentsSeen=useCallback(async(ids:string[])=>{const c=selection.current;if(c)await request(`/accounts/${account}/conversations/${c.id}/local-read`,{messageIds:ids});},[account,request]);
  useLayoutEffect(()=>{const el=pane.current;if(!el)return;const saved=anchor.current;anchor.current=null;if(saved){const target=[...el.querySelectorAll<HTMLElement>('[data-message-id]')].find(n=>n.dataset.messageId===saved.id);if(target)el.scrollTop+=target.getBoundingClientRect().top-el.getBoundingClientRect().top-saved.offset;else el.scrollTop=saved.scrollTop+el.scrollHeight-saved.scrollHeight;nearBottom.current=el.scrollHeight-el.scrollTop-el.clientHeight<80;}else if(initialScroll.current||nearBottom.current){el.scrollTop=el.scrollHeight;initialScroll.current=false;}},[messages,commands]);
  useLayoutEffect(()=>{const saved=listAnchor.current,nav=conversationList.current;listAnchor.current=null;if(!saved||!nav||!nav.clientHeight)return;const target=[...nav.querySelectorAll<HTMLElement>('[data-conversation-id]')].find(el=>el.dataset.conversationId===saved.id);if(target)nav.scrollTop+=target.getBoundingClientRect().top-nav.getBoundingClientRect().top-saved.offset;else nav.scrollTop=saved.scrollTop;},[conversations]);

  const receipt=useCallback(async(ids:string[],type:'read'|'played',reason:ReceiptRequest['reason'])=>{
    const c=selection.current,p=prefs.current;if(!c||!p?.receiptsAvailable||!ids.length)return;
    try {
      let command=await request<ReceiptCommand>(`/accounts/${account}/conversations/${c.id}/receipts`,{messageIds:ids,requestKey:crypto.randomUUID(),type,reason,preferenceRevision:p.revision});
      setNotice(commandLabels[command.status]??'Confirmação pendente…');
      for(let attempt=0;attempt<60&&command.status==='pending'&&!controller.current.signal.aborted;attempt++){
        await new Promise<void>(resolve=>{const timer=setTimeout(resolve,750);controller.current.signal.addEventListener('abort',()=>{clearTimeout(timer);resolve();},{once:true});});
        if(controller.current.signal.aborted)return;
        command=await request<ReceiptCommand>(`/accounts/${account}/receipt-commands/${command.id}`);setNotice(commandLabels[command.status]??'Confirmação pendente…');
      }
    }catch(e){if(!controller.current.signal.aborted)setError(e instanceof Error?e.message:'Não foi possível confirmar.');}
  },[account,request]);
  useEffect(()=>{
    const root=pane.current;if(!root||!selected)return;
    const observer=new IntersectionObserver(entries=>{
      if(document.hidden)return;
      for(const entry of entries)if(entry.isIntersecting){const id=(entry.target as HTMLElement).dataset.messageId!;visible.current.add(id);const m=currentMessages.current.find(m=>m.id===id);if(m?.direction==='incoming'&&!marked.current.has(id)){marked.current.add(id);queued.current.add(id);}}
      if(queued.current.size){clearTimeout(markTimer.current);markTimer.current=setTimeout(()=>{
        if(document.hidden)return;const ids=[...queued.current].slice(0,100);queued.current.clear();const conversation=selection.current;
        if(!conversation)return;
        void request(`/accounts/${account}/conversations/${conversation.id}/local-read`,{messageIds:ids}).catch(()=>{for(const id of ids)marked.current.delete(id);});
        const automatic=ids.filter(id=>!suppressAutomatic.current.has(id)&&currentMessages.current.find(m=>m.id===id)?.contentState==='available');
        if(prefs.current?.sendReadReceipts)void receipt(automatic,'read','visible');
      },180);}
    },{root,threshold:.5});
    for(const el of root.querySelectorAll('[data-message-id]'))observer.observe(el);
    return()=>observer.disconnect();
  },[messages,selected,account,request,receipt]);
  const older=useCallback(async(retry=false)=>{
    const current=selection.current,cursor=messageCursorRef.current,root=pane.current,generation=messageGeneration.current;
    if(!current||!cursor||!root?.clientHeight||initialScroll.current||refreshing.current||olderFailed.current&&!retry||!navigator.onLine||document.hidden)return;
    if(!retry&&(!messageStart.current||messageStart.current.getBoundingClientRect().bottom<root.getBoundingClientRect().top-180))return;
    refreshing.current=true;olderFailed.current=false;setLoadingOlder(true);setOlderError(false);
    const pageController=new AbortController(),parentSignal=controller.current.signal,onAbort=()=>pageController.abort();historyRequest.current=pageController;
    parentSignal.addEventListener('abort',onAbort,{once:true});const timeout=setTimeout(onAbort,15000);
    try{
      const page=await api<MessagePage>(`/accounts/${account}/conversations/${current.id}/messages?cursor=${encodeURIComponent(cursor)}`,undefined,pageController.signal);
      if(selection.current?.id!==current.id||messageGeneration.current!==generation)return;
      if(page.nextCursor===cursor||!page.items.length&&page.nextCursor)throw new Error('Invalid message page');
      const existing=currentMessages.current,ids=new Set(existing.map(m=>m.id)),before=[...page.items].reverse().filter(m=>{if(ids.has(m.id))return false;ids.add(m.id);return true;});
      anchor.current=captureMessageAnchor(pane.current);const merged=[...before,...existing];currentMessages.current=merged;messageCursorRef.current=page.nextCursor;setMessages(merged);setMessageCursor(page.nextCursor);
    }catch{if(!parentSignal.aborted&&selection.current?.id===current.id&&messageGeneration.current===generation){olderFailed.current=true;setOlderError(true);}}
    finally{clearTimeout(timeout);parentSignal.removeEventListener('abort',onAbort);if(historyRequest.current===pageController)historyRequest.current=null;refreshing.current=false;if(!parentSignal.aborted){if(messageGeneration.current===generation)setLoadingOlder(false);if(refreshAgain.current)void refresh();}}
  },[account,refresh]);
  useEffect(()=>{
    const root=pane.current,start=messageStart.current;
    if(!root||!start||!messageCursor||!messages.length||loadingOlder||olderError||refreshingList||!online)return;
    const observer=new IntersectionObserver(entries=>{if(entries.some(e=>e.isIntersecting))void older();},{root,rootMargin:'180px 0px 0px 0px',threshold:0});observer.observe(start);return()=>observer.disconnect();
  },[messageCursor,messages.length,loadingOlder,olderError,refreshingList,online,selected?.id,older]);
  const moreConversations=useCallback(async(retry=false)=>{
    const cursor=cursorRef.current;
    if(!cursor||refreshing.current||moreFailed.current&&!retry||!navigator.onLine||document.hidden||!conversationList.current?.clientHeight)return;
    // Paging and SSE revalidation share a lock, so neither can overwrite a newer list.
    refreshing.current=true;moreFailed.current=false;setLoadingMore(true);setMoreError(false);
    const pageController=new AbortController(),parentSignal=controller.current.signal,onAbort=()=>pageController.abort();
    parentSignal.addEventListener('abort',onAbort,{once:true});const timeout=setTimeout(onAbort,15000);
    try{
      const p=await api<ConversationPage>(`/accounts/${account}/conversations?cursor=${encodeURIComponent(cursor)}`,undefined,pageController.signal);
      if(p.nextCursor===cursor||!p.items.length&&p.nextCursor)throw new Error('Invalid conversation page');
      const merged=appendConversations(currentConversations.current,p.items);currentConversations.current=merged;cursorRef.current=p.nextCursor;
      setConversations(merged);setConversationCursor(p.nextCursor);
    }catch{if(!controller.current.signal.aborted){moreFailed.current=true;setMoreError(true);}}
    finally{clearTimeout(timeout);parentSignal.removeEventListener('abort',onAbort);refreshing.current=false;if(!controller.current.signal.aborted){setLoadingMore(false);if(refreshAgain.current)void refresh();}}
  },[account,refresh]);
  useEffect(()=>{
    const root=conversationList.current,end=conversationEnd.current;
    if(!root||!end||!conversationCursor||loading||loadingMore||refreshingList||moreError||!online)return;
    const observer=new IntersectionObserver(entries=>{if(entries.some(e=>e.isIntersecting))void moreConversations();},{root,rootMargin:'0px 0px 180px 0px',threshold:0});observer.observe(end);return()=>observer.disconnect();
  },[conversationCursor,loading,loadingMore,refreshingList,moreError,online,selected?.id,moreConversations]);
  async function togglePreference(key:'sendReadReceipts'|'sendPlayedReceipts'|'downloadDirectMedia'|'downloadGroupMedia'){
    if(!preferences||busy)return;
    if(key==='sendPlayedReceipts'&&!preferences.sendPlayedReceipts&&!window.confirm('Confirmar reprodução também confirma a leitura daquele áudio. Deseja ativar?'))return;
    setBusy(true);setPreferenceError('');suppressAutomatic.current=new Set(messages.map(m=>m.id));
    try{const next=await request<UserPreferences>('/preferences',{sendReadReceipts:preferences.sendReadReceipts,sendPlayedReceipts:preferences.sendPlayedReceipts,downloadDirectMedia:preferences.downloadDirectMedia??true,downloadGroupMedia:preferences.downloadGroupMedia??false,[key]:!(preferences[key]??(key==='downloadDirectMedia'))});setPreferences(next);prefs.current=next;if(next.sendPlayedReceipts)for(const audio of document.querySelectorAll('audio'))if(!audio.paused){const id=audio.closest<HTMLElement>('[data-message-id]')?.dataset.messageId;if(id)played.current.add(id+':'+next.revision);}}
    catch{setPreferenceError('Não foi possível salvar a preferência. Tente novamente.');}finally{setBusy(false);}
  }
  return <section className={`inbox ${selected?'has-selection':''}`} aria-label="Conversas">
    {renderSettings?.(<><MediaSettings account={account} preferences={preferences} busy={busy} online={online} onToggle={key=>void togglePreference(key)}/><section className="receipt-settings" aria-labelledby="receipt-settings-title"><h3 id="receipt-settings-title" className="settings-section-title"><Icon name="checks"/>Confirmações no WhatsApp</h3><p>Abrir conversas e ouvir áudios não envia confirmações por padrão.</p>
      <label><input type="checkbox" checked={preferences?.sendReadReceipts??false} disabled={!preferences?.receiptsAvailable||busy||!online} onChange={()=>void togglePreference('sendReadReceipts')}/>Confirmar novas visualizações</label>
      <label><input type="checkbox" checked={preferences?.sendPlayedReceipts??false} disabled={!preferences?.receiptsAvailable||busy||!online} onChange={()=>void togglePreference('sendPlayedReceipts')}/>Confirmar reprodução e leitura daquele áudio</label>
      {!preferences?.receiptsAvailable&&<p>O envio de confirmações ainda não está disponível.</p>}
      {!online&&<p>Conecte-se à internet para alterar as confirmações.</p>}
      {preferenceError&&<p className="error" role="alert">{preferenceError}</p>}
    </section></>,<section className="history-settings" aria-labelledby="history-settings-title"><h3 id="history-settings-title" className="settings-section-title"><Icon name="clock"/>Histórico</h3><p className="hint">As mensagens novas chegam automaticamente. Use esta opção se faltarem conversas ou mensagens, ou para tentar novamente após uma falha. A busca respeita os limites atuais de importação.</p><p className="settings-history-status" role={online&&(syncAction==='failed'||refreshError||syncAction==='idle'&&syncStatus==='failed')?'alert':'status'}>{online&&syncFeedback?syncFeedback:history.label}</p>
      <button className="secondary sync-history" disabled={busy||!online||syncInProgress} onClick={async()=>{if(busy||!online||syncInProgress)return;syncAttempt.current++;setBusy(true);setSyncAction('requesting');try{await request(`/accounts/${account}/sync`,{});syncAttempt.current++;setSyncAction('queued');void refresh();}catch{setSyncAction('failed');}finally{setBusy(false);}}}><Icon name="refresh" className={syncInProgress?'is-spinning':''}/><span>Sincronizar agora</span></button>
    </section>)}
    <aside className="conversation-list" aria-label="Conversas"><div className="conversation-list-body">
      {loading&&<p role="status">Carregando conversas…</p>}
      {!loading&&!conversations.length&&<p className="inbox-empty">Nenhuma conversa no histórico local.</p>}
      <nav ref={conversationList} aria-label="Lista de conversas" aria-busy={loadingMore}>{conversations.map(c=><button ref={selected?.id===c.id?conversationButton:undefined} key={c.id} data-conversation-id={c.id} className={`conversation ${selected?.id===c.id?'active':''}`} onClick={()=>setSelected(c)} aria-current={selected?.id===c.id?'page':undefined}>
        <Avatar account={account} id={c.id} kind={c.kind} name={title(c)}/><span className="conversation-copy"><strong>{title(c)}</strong><small>{c.kind==='group'?'Grupo · ':''}{c.preview??'Sem mensagens'}</small></span><span className="conversation-meta"><time>{time(c.activityAt)}</time>{c.unreadCount>0&&<b aria-label={`${c.unreadCount} não lidas`}>{c.unreadCount}</b>}</span>
      </button>)}{conversationCursor&&<div ref={conversationEnd} className="conversation-pagination">
        {loadingMore?<p role="status"><Icon name="refresh" className="is-spinning"/>Carregando mais conversas…</p>:moreError?<><p role="alert">Não foi possível carregar mais conversas.</p><button className="secondary" disabled={!online||refreshingList} onClick={()=>void moreConversations(true)}>Tentar novamente</button></>:!online?<p>Conecte-se à internet para carregar mais.</p>:null}
      </div>}</nav>
      <button className="new-conversation-fab" aria-label="Nova conversa" title="Nova conversa" disabled={!online||!sendCapabilities.newConversation||connectionStatus!=='connected'} onClick={()=>setNewConversation(true)}><Icon name="more"/></button>
      </div><div className="conversation-list-status" aria-label="Estado das conversas">
        <p className={`connection-state ${online&&connectionStatus==='connected'&&!syncFeedback&&syncStatus!=='failed'?'is-online':'needs-attention'}`} role={online&&(syncAction==='failed'||refreshError||syncAction==='idle'&&syncStatus==='failed')?'alert':'status'}><span className="status-dot" aria-hidden="true"/><span className="connection-copy">{(!online||!syncFeedback&&syncStatus!=='pending'&&syncStatus!=='failed')&&<>{!online?'Sem conexão':connectionStatus==='connected'?stream:connectionStatus==='unavailable'?'WhatsApp indisponível':'Verifique o vínculo do WhatsApp'} · </>}<span className="history-status" title={syncHint}>{online&&syncFeedback?syncFeedback:history.label}</span></span></p>
      </div>
    </aside>
    <section className="conversation-view" aria-label={selected?title(selected):'Selecione uma conversa'}>{selected?<>
      <div className="chat-heading"><button className="chat-icon-button back" aria-label="Voltar" title="Voltar às conversas" onClick={()=>{setSelected(null);conversationButton.current?.focus();}}><Icon name="back"/></button><div className="chat-identity"><Avatar account={account} id={selected.id} kind={selected.kind} name={title(selected)} compact/><div><h3 title={title(selected)}>{title(selected)}</h3><span className="chat-subtitle">{!online?'Sem internet':selected.kind==='group'?'Grupo':connectionStatus==='connected'?'WhatsApp conectado':'Histórico local'}</span></div></div>
        <ConversationMenu key={selected.id} canRead={!!preferences?.receiptsAvailable} onSettings={onOpenSettings} onLogout={onLogout} onRead={()=>{const ids=messages.filter(m=>visible.current.has(m.id)&&m.direction==='incoming'&&m.contentState==='available').map(m=>m.id).slice(0,100);if(ids.length&&window.confirm('Enviar confirmação de leitura das mensagens exibidas ao WhatsApp?'))void receipt(ids,'read','explicit');}}/></div>
      <div ref={pane} className="messages" onScroll={()=>{const e=pane.current!;nearBottom.current=e.scrollHeight-e.scrollTop-e.clientHeight<80;if(nearBottom.current)setNewMessages(false);}}>
        {messageCursor&&<div ref={messageStart} className="message-history">
          {loadingOlder?<p role="status"><Icon name="refresh" className="is-spinning"/>Carregando mensagens antigas…</p>:olderError?<><p role="alert">Não foi possível carregar mensagens antigas.</p><button className="secondary" disabled={!online||refreshingList} onClick={()=>void older(true)}>Tentar novamente</button></>:!online?<p>Conecte-se à internet para carregar mensagens antigas.</p>:null}
        </div>}
        {!messages.length&&<p className="inbox-empty">Nenhuma mensagem disponível nesta conversa.</p>}
        {messages.map((m,index)=>{const joinedBefore=together(messages[index-1],m),joinedAfter=together(m,messages[index+1]),inline=m.type==='text'&&!!m.body&&!m.mediaId&&m.contentState==='available';return <Fragment key={m.id}>
          {m.sentAt&&day(messages[index-1]?.sentAt??null)!==day(m.sentAt)&&<div className="date-separator"><time dateTime={m.sentAt}>{dateLabel(m.sentAt)}</time></div>}
          <article tabIndex={-1} data-message-id={m.id} className={`message ${m.direction==='outgoing'?'outgoing':'incoming'} ${joinedBefore?'joined-before':''} ${joinedAfter?'joined-after':''} ${inline?'inline-meta':''} ${m.editedAt?'has-edit':''}`}>
          <div className="message-content">
          {selected.kind==='group'&&m.direction!=='outgoing'&&m.participant&&!joinedBefore&&<p className="participant">{m.participantName??m.participant}</p>}
          {m.replyTo&&!['reaction','comment'].includes(m.type)&&<MessageQuote message={m} messages={messages} account={account}/>}
          {m.contentState==='revoked'?<><p className="muted">{m.mediaArchived?'Mensagem apagada no WhatsApp · Mídia preservada':'Mensagem apagada'}</p>{m.mediaArchived&&m.mediaId&&<>{m.type==='image'?<ImageMessage account={account} mediaId={m.mediaId}/>:m.type==='audio'?<AudioMessage message={m} account={account} playbackConsent={()=>null} onPlayed={()=>{}}/>:<a href={`/api/accounts/${account}/media/${m.mediaId}`} target="_blank" rel="noopener noreferrer">Baixar mídia preservada</a>}</>}</>:['reaction','comment'].includes(m.type)?<>
            <p>{m.type==='reaction'?(m.body===null?'Reação a uma publicação':m.body===''?'Reação removida':`Reação ${m.body}`):'Comentário em uma publicação'}</p>
            {m.type==='comment'&&m.body!==null&&<p className="message-body">{m.body}</p>}
            {m.body===null&&<p className="muted">{m.type==='reaction'?'Emoji indisponível.':'Texto do comentário indisponível.'}</p>}
            <Publication message={m} loaded={messages.some(original=>original.id===m.publication?.id)} onOpen={()=>{const target=Array.from(pane.current?.querySelectorAll<HTMLElement>('[data-message-id]')??[]).find(el=>el.dataset.messageId===m.publication?.id);target?.scrollIntoView({behavior:'smooth',block:'center'});target?.focus({preventScroll:true});}}/>
          </>:m.type==='unsupported'?<p>Mensagem não suportada</p>:<>
            {m.body&&<p className={`message-body ${m.type==='album'?'album-summary':''}`}>{m.type==='album'&&<Icon name="images"/>}{m.body}{inline&&<span className="message-meta-space" aria-hidden="true"/>}</p>}
            {m.type==='audio'&&m.mediaId&&<AudioMessage key={m.mediaId} message={m} account={account} playbackConsent={()=>prefs.current?.sendPlayedReceipts?prefs.current.revision:null} onPlayed={(id,revision)=>{const p=prefs.current;if(m.direction==='incoming'&&p?.sendPlayedReceipts&&p.revision===revision&&!played.current.has(id+':'+p.revision)){played.current.add(id+':'+p.revision);void receipt([id],'played','playback');}}}/>}
            {m.mediaId&&m.type==='image'&&<ImageMessage key={m.mediaId} account={account} mediaId={m.mediaId}/>}
            {m.mediaId&&!['audio','image'].includes(m.type)&&<a href={`/api/accounts/${account}/media/${m.mediaId}`} target="_blank" rel="noopener noreferrer">Baixar arquivo</a>}
          </>}
          <MessageStatus message={m}/></div>
          {sendCapabilities.text&&m.contentState==='available'&&!['unsupported','reaction','comment'].includes(m.type)&&<button className="reply-action" title="Responder" aria-label={`Responder à mensagem ${m.body?.slice(0,40)??m.type}`} onClick={()=>{const id=selected.id;setDrafts(old=>({...old,[id]:{text:old[id]?.text??'',reply:m}}));}}><Icon name="reply"/></button>}
          <div className="message-addons">{!!m.reactions?.length&&<button className="reaction-summary" aria-label={`Ver ${m.reactions.length} ${m.reactions.length===1?'reação':'reações'}`} onClick={()=>setReactionMessage(m.id)}><span aria-hidden="true">{[...new Set(m.reactions.map(r=>r.emoji??'?'))].slice(0,3).join(' ')}</span><span className="reaction-total">{m.reactions.length}</span></button>}
          {!!m.comments?.length&&<button className="reaction-summary comment-summary" aria-label={`Ver ${m.comments.length} ${m.comments.length===1?'comentário':'comentários'}`} onClick={()=>setCommentMessage(m.id)}><span aria-hidden="true">💬</span><span>{m.comments.length} {m.comments.length===1?'comentário':'comentários'}</span></button>}</div>
        </article></Fragment>;})}
        {commands.filter(c=>c.status!=='sent').map(c=><div key={c.id} className={`outbound-command ${c.status==='unknown'?'is-uncertain':''}`} data-command-id={c.id}>
          <p className="message-body">{c.text}</p><p className="command-state" role="status">{{queued:'Aguardando envio',sending:'Enviando…',failed:'Falhou',unknown:'Resultado incerto: pode ter sido enviada. Não reenviamos automaticamente.',cancelled:'Cancelada',sent:'Enviada'}[c.status]}</p>
          {c.lastError&&c.status!=='unknown'&&<p className="composer-error">{sendErrors[c.lastError]??'Não foi possível concluir o envio.'}</p>}
          {c.status==='queued'&&<button className="secondary" onClick={async()=>{try{await request(`/accounts/${account}/send-commands/${c.id}/cancel`,{});void refresh();}catch{setError('O envio já pode ter começado. Atualize o estado.');}}}>Cancelar envio</button>}
          {c.status==='unknown'&&<button className="secondary" disabled={!online} onClick={async()=>{try{await request(`/accounts/${account}/send-commands/${c.id}/reconcile`,{});setNotice('Verificação solicitada. Confira o histórico; não houve reenvio.');void refresh();}catch{setError('Não foi possível verificar o resultado.');}}}>Verificar resultado</button>}
          {['failed','cancelled','unknown'].includes(c.status)&&<button className="secondary" onClick={()=>{if(c.status==='unknown'&&!window.confirm('Esta mensagem pode já ter sido enviada. Preparar outro envio pode causar duplicação. Deseja continuar?'))return;setDrafts(old=>({...old,[selected.id]:{text:c.text,reply:c.replyTo?messages.find(m=>m.id===c.replyTo)??{id:c.replyTo,direction:null,type:'text',contentState:'unavailable',body:'Mensagem citada fora desta página. Será verificada antes do envio.'}:null}}));}}>Preparar novo envio</button>}
        </div>)}
      </div>{newMessages&&<button className="new-messages" onClick={()=>{pane.current?.scrollTo({top:pane.current.scrollHeight,behavior:'smooth'});setNewMessages(false);}}>Novas mensagens ↓</button>}
      <Composer key={selected.id} account={account} conversation={selected.id} enabled={sendCapabilities.text&&connectionStatus==='connected'} online={online} draft={drafts[selected.id]??{text:'',reply:null}} onDraft={draft=>{const id=selected.id;setDrafts(old=>({...old,[id]:draft}));}} onAccepted={()=>{nearBottom.current=true;void refresh();}}/>
    </>:<div className="choose-conversation"><span className="brand">m<span>z</span></span><h2>Suas conversas, no seu ritmo.</h2><p>Escolha uma conversa para consultar o histórico.</p></div>}</section>
    {error&&<p className="error inbox-feedback" role="alert">{error}</p>}{notice&&<p className="notice inbox-feedback" role="status">{notice}</p>}
    {reactionMessage&&messages.find(m=>m.id===reactionMessage)&&<ReactionDetails message={messages.find(m=>m.id===reactionMessage)!} onClose={()=>setReactionMessage(null)}/>}
    {commentMessage&&messages.find(m=>m.id===commentMessage)&&<CommentDetails message={messages.find(m=>m.id===commentMessage)!} onClose={()=>setCommentMessage(null)} onSeen={markCommentsSeen}/>}
    {newConversation&&<NewConversation account={account} capabilities={sendCapabilities} onClose={()=>setNewConversation(false)} onOpen={c=>{setConversations(old=>old.some(o=>o.id===c.id)?old:[c,...old]);setSelected(c);setNewConversation(false);}}/>}
  </section>;
}
