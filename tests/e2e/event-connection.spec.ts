import {test,expect} from '@playwright/test';

type ControlledStream={emit:(type:'open'|'error')=>void};
test('clears reconnecting on stream open and refreshes without any message event',async({page})=>{
  await page.addInitScript(()=>{
    class ControlledEventSource extends EventTarget{
      static OPEN=1;readyState=0;onopen:((event:Event)=>void)|null=null;onerror:((event:Event)=>void)|null=null;
      constructor(){super();(window as unknown as {testStream:ControlledStream}).testStream=this;}
      close(){this.readyState=2;}
      emit(type:'open'|'error'){this.readyState=type==='open'?1:0;const event=new Event(type);this.dispatchEvent(event);if(type==='open')this.onopen?.(event);else this.onerror?.(event);}
    }
    window.EventSource=ControlledEventSource as unknown as typeof EventSource;
  });
  let overviewRequests=0;page.on('request',r=>{if(/\/accounts\/[^/]+\/overview$/.test(new URL(r.url()).pathname))overviewRequests++;});
  await page.goto('/');await page.getByLabel('Email',{exact:true}).fill('inbox@example.test');await page.getByLabel('Senha',{exact:true}).fill('synthetic inbox password');await page.getByRole('button',{name:'Entrar',exact:true}).click();
  const status=page.locator('.connection-state');await expect(status).toContainText('Conectando…');
  await page.evaluate(()=>(window as unknown as {testStream:ControlledStream}).testStream.emit('open'));await expect(status).toContainText('Conectado');
  await page.evaluate(()=>(window as unknown as {testStream:ControlledStream}).testStream.emit('error'));await expect(status).toContainText('Reconectando…');
  const before=overviewRequests;
  await page.evaluate(()=>(window as unknown as {testStream:ControlledStream}).testStream.emit('open'));await expect(status).toContainText('Conectado');await expect(status).not.toContainText('Reconectando');
  await expect.poll(()=>overviewRequests).toBeGreaterThan(before);await expect(page.locator('.conversation')).not.toHaveCount(0);
});
