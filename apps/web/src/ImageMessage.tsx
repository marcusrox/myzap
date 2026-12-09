import { useEffect, useRef, useState } from 'react';

function ImageViewer({ src, onClose }: { src: string; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [zoom, setZoom] = useState(1), [loaded, setLoaded] = useState(false), [failed, setFailed] = useState(false), [attempt, setAttempt] = useState(0);
  const changeZoom = (delta: number) => setZoom(value => Math.max(1, Math.min(4, Math.round((value + delta) * 2) / 2)));
  useEffect(() => {
    const element = dialog.current!;
    element.showModal();
    return () => element.close();
  }, []);
  return <dialog ref={dialog} className="image-viewer" aria-label="Visualizar imagem" onClose={onClose} onKeyDown={event => {
    if (event.key === '+' || event.key === '=') { event.preventDefault(); changeZoom(.5); }
    if (event.key === '-') { event.preventDefault(); changeZoom(-.5); }
    if (event.key === '0') setZoom(1);
  }}>
    <div className="image-viewer-toolbar"><strong>Imagem</strong><div className="image-zoom-controls">
      <button aria-label="Diminuir zoom" disabled={zoom === 1 || !loaded} onClick={() => changeZoom(-.5)}>−</button>
      <button aria-label="Restaurar zoom" onClick={() => setZoom(1)}>{Math.round(zoom * 100)}%</button>
      <button aria-label="Aumentar zoom" disabled={zoom === 4 || !loaded} onClick={() => changeZoom(.5)}>+</button>
    </div><button className="image-viewer-close" aria-label="Fechar imagem" onClick={() => dialog.current?.close()}>×</button></div>
    {!loaded && !failed && <p className="image-viewer-status" role="status">Carregando imagem…</p>}
    {failed ? <div className="image-viewer-status" role="alert"><p>Não foi possível carregar a imagem.</p><button onClick={() => { setFailed(false); setLoaded(false); setAttempt(value => value + 1); }}>Tentar novamente</button></div> :
      <div className="image-viewer-stage" tabIndex={0} aria-label="Imagem ampliada; use a rolagem para explorar" onDoubleClick={() => setZoom(value => value === 1 ? 2 : 1)}>
        <div className="image-viewer-canvas" style={{ width: `${zoom * 100}%`, height: `${zoom * 100}%` }}><img key={attempt} src={src} alt="Imagem da conversa em tamanho completo" onLoad={() => setLoaded(true)} onError={() => { setFailed(true); setLoaded(false); }}/></div>
      </div>}
  </dialog>;
}

export function ImageMessage({ account, mediaId, compact = false }: { account: string; mediaId: string; compact?: boolean }) {
  const [open, setOpen] = useState(false), [failed, setFailed] = useState(false), [attempt, setAttempt] = useState(0);
  const src = `/api/accounts/${account}/media/${mediaId}`;
  return <div className={`image-message ${compact?'quoted-image':''}`}>
    {failed ? <div className="image-preview-error"><p>Prévia indisponível.</p><button className="secondary" onClick={() => { setFailed(false); setAttempt(value => value + 1); }}>Tentar novamente</button><button className="secondary" onClick={() => setOpen(true)}>Abrir imagem</button></div> :
      <button className="image-preview" aria-label={compact?'Ampliar foto citada':'Ampliar imagem'} onClick={() => setOpen(true)}><img key={attempt} src={`${src}?format=thumbnail`} loading="lazy" decoding="async" alt={compact?'Miniatura da foto citada':'Miniatura da imagem recebida'} onError={() => setFailed(true)}/><span className="image-preview-hint" aria-hidden="true">⤢</span></button>}
    {open && <ImageViewer src={src} onClose={() => setOpen(false)}/>}
  </div>;
}
