import { useEffect, useRef, type ReactNode } from 'react';
import { Icon } from './Icon.js';

export type Theme = 'light' | 'dark';

export function readTheme(userId?: string): Theme {
  try {
    const saved = userId ? localStorage.getItem(`myzap-theme:${userId}`) : null;
    if (saved === 'light' || saved === 'dark') return saved;
  } catch { /* Appearance remains usable when browser storage is unavailable. */ }
  return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

export function Settings({ email, theme, onTheme, onClose, children, receipts, history, onLogout, logoutBusy }: {
  email: string; theme: Theme; onTheme: (theme: Theme) => void; onClose: () => void; children: ReactNode; receipts?: ReactNode; history?: ReactNode; onLogout: () => void; logoutBusy: boolean;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const element = dialog.current!;
    element.showModal();
    element.querySelector<HTMLElement>('#settings-title')?.focus({ preventScroll: true });
    return () => element.close();
  }, []);
  return <dialog ref={dialog} className="reaction-dialog settings-dialog" aria-labelledby="settings-title" onClose={onClose}>
    <div className="reaction-dialog-heading"><h2 id="settings-title" tabIndex={-1}><Icon name="sliders"/>Configurações</h2><button className="settings-close" onClick={() => dialog.current?.close()} aria-label="Fechar configurações"><Icon name="close"/></button></div>
    <div className="settings-body">
      <section><h3>Aparência</h3><p className="hint">Escolha o tema do MyZap neste navegador.</p>
        <fieldset className="theme-picker"><legend className="sr-only">Tema da interface</legend>
          <label><input type="radio" name="theme" value="light" checked={theme === 'light'} onChange={() => onTheme('light')}/><Icon name="sun"/>Claro</label>
          <label><input type="radio" name="theme" value="dark" checked={theme === 'dark'} onChange={() => onTheme('dark')}/><Icon name="moon"/>Escuro</label>
        </fieldset>
      </section>
      {receipts}
      {history}
      <section><h3 className="settings-section-title"><Icon name="user"/>Sua conta</h3><p className="identity">{email}</p>{children}<button className="secondary settings-logout" onClick={onLogout} disabled={logoutBusy}><Icon name="logout"/>Sair</button></section>
      <section><h3 className="settings-section-title"><Icon name="download"/>Instalar o MyZap</h3><p className="hint">No iPhone: Compartilhar → Adicionar à Tela de Início. No Android: use a opção Instalar do navegador.</p></section>
    </div>
  </dialog>;
}
