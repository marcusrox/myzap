import React, { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import type { PublicAccount, PublicUser } from '@myzap/contracts';
import './style.css';
import './conversation.css';
import { api } from './api.js';
import { ConnectionPanel } from './ConnectionPanel.js';
import { Inbox } from './Inbox.js';
import { PwaControls } from './PwaControls.js';
import { Icon } from './Icon.js';
import { Settings, readTheme, type Theme } from './Settings.js';

const fragment = new URLSearchParams(location.hash.slice(1));
const initialInvite = fragment.get('invite');
function clearSendKeys(){try{for(const key of Object.keys(sessionStorage))if(key.startsWith('myzap-send:'))sessionStorage.removeItem(key);}catch{/* Session storage may be disabled. */}}
if (location.hash) history.replaceState(null, '', location.pathname + location.search);

function App() {
  const [invite, setInvite] = useState(initialInvite);
  const [user, setUser] = useState<PublicUser | null>(null);
  const [accounts, setAccounts] = useState<PublicAccount[]>([]);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [conversationOpen,setConversationOpen]=useState(false);
  const [theme, setTheme] = useState<Theme>(() => readTheme());
  useEffect(()=>{
    if(!user)return;const viewport=window.visualViewport;
    const resize=()=>{if(viewport&&Math.abs(viewport.scale-1)<.01)document.documentElement.style.setProperty('--workspace-height',`${viewport.height}px`);};
    resize();viewport?.addEventListener('resize',resize);window.addEventListener('resize',resize);
    return()=>{viewport?.removeEventListener('resize',resize);window.removeEventListener('resize',resize);document.documentElement.style.removeProperty('--workspace-height');};
  },[user?.id]);
  useEffect(() => { setTheme(readTheme(user?.id)); setSettingsOpen(false);setConversationOpen(false); }, [user?.id]);
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', theme === 'dark' ? '#1c1c1e' : '#ffffff');
  }, [theme]);
  function changeTheme(next: Theme) {
    setTheme(next);
    try { if (user) localStorage.setItem(`myzap-theme:${user.id}`, next); } catch { /* Keep the selected theme for this session. */ }
  }
  const [email, setEmail] = useState(''); const [password, setPassword] = useState('');
  const [error, setError] = useState(''); const [notice, setNotice] = useState('');
  const [loading, setLoading] = useState(true); const [busy, setBusy] = useState(false);
  const authVersion=useRef(0),currentUser=useRef(user);currentUser.current=user;
  useEffect(() => {
    let active = true;const controller=new AbortController(),version=authVersion.current;
    const channel=typeof BroadcastChannel!=='undefined'?new BroadcastChannel('myzap-auth'):null;
    const clear=()=>{authVersion.current++;clearSendKeys();setUser(null);setAccounts([]);setPassword('');setEmail('');setInvite(null);for(const el of document.querySelectorAll('audio'))el.pause();};
    const expired=()=>clear();const broadcast=()=>clear();
    window.addEventListener('myzap:expired',expired);channel?.addEventListener('message',broadcast);
    const finishLogout=async()=>{if(localStorage.getItem('myzap-logout-pending')){await api('/auth/logout',{},controller.signal);localStorage.removeItem('myzap-logout-pending');}};
    const online=()=>{void finishLogout().catch(()=>{});};window.addEventListener('online',online);
    finishLogout().then(()=>api<{ user: PublicUser }>('/auth/me',undefined,controller.signal)).then(async result => {
      const data = await api<{ accounts: PublicAccount[] }>('/accounts');
      if (active&&version===authVersion.current) { setUser(result.user); setAccounts(data.accounts); }
    }).catch(error => {if(active&&error instanceof TypeError)setNotice('Sem acesso ao servidor. Verifique sua conexão para entrar.');}).finally(() => { if (active) setLoading(false); });
    return () => { active = false;controller.abort();channel?.close();window.removeEventListener('myzap:expired',expired);window.removeEventListener('online',online); };
  }, []);
  async function submit(event: FormEvent) {
    event.preventDefault(); if (busy) return;
    setBusy(true); setError(''); setNotice('');
    const version=authVersion.current;
    try {
      if(localStorage.getItem('myzap-logout-pending')){await api('/auth/logout',{});localStorage.removeItem('myzap-logout-pending');}
      if (invite) {
        await api('/auth/register', { token: invite, password });
        setInvite(null); setPassword(''); setNotice('Cadastro concluído. Entre com seu email e senha.');
      } else {
        const result = await api<{ user: PublicUser }>('/auth/login', { email, password });
        setPassword('');
        const data = await api<{ accounts: PublicAccount[] }>('/accounts');
        if(version===authVersion.current){setAccounts(data.accounts); setUser(result.user);}
      }
    } catch (e) { setError(e instanceof Error ? e.message : 'Não foi possível concluir.'); }
    finally { setBusy(false); }
  }
  async function logout() {
    clearSendKeys();
    authVersion.current++;
    setBusy(true); setError('');
    setUser(null);setAccounts([]);setEmail('');setPassword('');setInvite(null);setNotice('');
    const channel=typeof BroadcastChannel!=='undefined'?new BroadcastChannel('myzap-auth'):null;channel?.postMessage('logout');channel?.close();
    try {
      localStorage.setItem('myzap-logout-pending','1');await api('/auth/logout', {});localStorage.removeItem('myzap-logout-pending');
    } catch { setNotice('Saída local concluída. Reconecte à rede para encerrar a sessão no servidor.'); }
    finally { setBusy(false); }
  }
  const renderSettings=(receipts?:ReactNode,history?:ReactNode)=>settingsOpen&&user?<Settings email={user.email} theme={theme} onTheme={changeTheme} onClose={()=>setSettingsOpen(false)} receipts={receipts} history={history} onLogout={()=>{void logout();}} logoutBusy={busy}><div className="account-connection"><h3>Conexão do WhatsApp</h3><ConnectionPanel accounts={accounts} onAccountChange={()=>{const owner=user.id;void api<{accounts:PublicAccount[]}>('/accounts').then(data=>{if(currentUser.current?.id===owner)setAccounts(data.accounts);}).catch(()=>{});}}/></div></Settings>:null;
  return <main className={`shell ${user?'workspace':''} ${conversationOpen?'has-conversation':''}`}><header><div className="brand">m<span>z</span></div><p className="eyebrow">MYZAP</p><h1>Sua outra conta.<br/><span>Seu jeito de conversar.</span></h1><p className="intro">Um espaço para acompanhar suas conversas no celular.</p></header>
    <section className="card" aria-busy={loading || busy}>
      {loading ? <p role="status">Carregando…</p> : user ? <>
        <div className="workspace-toolbar"><a className="workspace-brand" href="/" aria-label="MyZap, início"><span className="brand-mark"><Icon name="chat"/></span>myzap<span aria-hidden="true">.</span></a><div className="toolbar-actions"><button className="secondary settings-trigger" aria-label="Configurações" title="Configurações" onClick={()=>setSettingsOpen(true)}><Icon name="settings"/></button></div></div>
        {!accounts.length&&renderSettings()}
        {!accounts.length&&<div className="connect-prompt"><h2>Suas conversas começam aqui</h2><p className="hint">Vincule seu WhatsApp para consultar o histórico.</p><button onClick={()=>setSettingsOpen(true)}>Conectar WhatsApp</button></div>}
        {accounts[0]&&<Inbox renderSettings={renderSettings} key={user.id+accounts[0].id} account={accounts[0].id} onConversationChange={setConversationOpen} onOpenSettings={()=>setSettingsOpen(true)} onLogout={()=>{void logout();}}/>}
      </> : <>
        <p className="eyebrow">{invite ? 'VOCÊ RECEBEU UM CONVITE' : 'BEM-VINDO DE VOLTA'}</p><h2>{invite ? 'Crie sua senha' : 'Entre no MyZap'}</h2>
        <p className="hint">{invite ? 'Use entre 12 e 128 caracteres para proteger seu acesso.' : 'Use o email cadastrado pelo seu convite.'}</p>
        <form onSubmit={submit}>
          {!invite && <label>Email<input name="email" type="email" autoComplete="username" value={email} onChange={e => setEmail(e.target.value)} required maxLength={254}/></label>}
          <label>Senha<input name="password" type="password" autoComplete={invite ? 'new-password' : 'current-password'} value={password} onChange={e => setPassword(e.target.value)} required minLength={12} maxLength={128}/></label>
          <button type="submit" disabled={busy}>{busy ? 'Aguarde…' : invite ? 'Criar cadastro' : 'Entrar'}</button>
        </form>
        {!invite && <p className="footnote">O acesso é por convite. Para recuperar sua senha, procure o administrador.</p>}
      </>}
      {error && <p className="error" role="alert">{error}</p>}{notice && <p className="notice" role="status">{notice}</p>}
    </section><footer>Conexões que cabem na sua rotina.</footer><PwaControls/></main>;
}
createRoot(document.getElementById('root')!).render(<React.StrictMode><App/></React.StrictMode>);
