import {test,expect} from '@playwright/test';
import type {HistorySyncState} from '../../packages/contracts/src/index.js';

test('shows server history state and coverage independently of connection and local pagination',async({page,context})=>{
  let sync:HistorySyncState={status:'never',coverage:'partial',lastSuccessAt:null,progress:null,lastError:null},reads=0;
  await page.route('**/events',r=>r.fulfill({contentType:'text/event-stream',body:': connected\n\n'}));
  await page.route(/\/api\/accounts\/[^/]+\/sync$/,r=>{
    if(r.request().method()==='POST'){sync={...sync,status:'pending'};return r.fulfill({json:{jobId:'synthetic-sync',status:'pending'}});}
    reads++;return r.fulfill({json:sync});
  });
  await page.goto('/');await page.getByLabel('Email',{exact:true}).fill('inbox@example.test');await page.getByLabel('Senha',{exact:true}).fill('synthetic inbox password');await page.getByRole('button',{name:'Entrar',exact:true}).click();
  const status=page.locator('.history-status'),update=page.getByRole('button',{name:'Sincronizar agora',exact:true});
  await expect(status).toHaveText('Histórico ainda não sincronizado');await expect(page.locator('.conversation')).not.toHaveCount(0);
  await page.getByRole('button',{name:'Configurações',exact:true}).click();await update.click();await expect(status).toHaveText('Sincronizando histórico…');await expect(update).toBeDisabled();
  for(const [state,coverage,label] of [['done','partial','Histórico parcial'],['done','available','Histórico importado'],['failed','available','Falha ao sincronizar · Tente novamente'],['done','unexpected','Histórico não verificado']] as const){
    sync={...sync,status:state,coverage,lastSuccessAt:'2026-12-10T12:00:00.000Z'};const before=reads;await page.evaluate(()=>window.dispatchEvent(new Event('online')));await expect.poll(()=>reads).toBeGreaterThan(before);await expect(status).toHaveText(label);await expect(update).toBeEnabled();
    if(coverage==='available'&&state==='done')await expect(status).toHaveAttribute('title',/Não garante todas as mensagens antigas/);
  }
  await context.setOffline(true);await expect(status).toHaveText('Histórico local');await expect(update).toBeDisabled();
  sync={...sync,status:'done',coverage:'partial'};await context.setOffline(false);await expect(status).toHaveText('Histórico parcial');
  await page.getByRole('button',{name:'Fechar configurações'}).click();
  await page.screenshot({path:'test-results/history-coverage-mobile.png'});
});

test('a failed coverage request leaves conversations usable and does not claim a partial or complete history',async({page})=>{
  let fail=true,release!:()=>void;const gate=new Promise<void>(resolve=>{release=resolve;});
  await page.route('**/events',r=>r.fulfill({contentType:'text/event-stream',body:': connected\n\n'}));
  await page.route(/\/api\/accounts\/[^/]+\/sync$/,async r=>{await gate;return fail?r.fulfill({status:503,json:{error:'Synthetic unavailable'}}):r.fulfill({json:{status:'done',coverage:'available',lastSuccessAt:null,progress:null,lastError:null}});});
  try{
    await page.goto('/');await page.getByLabel('Email',{exact:true}).fill('inbox@example.test');await page.getByLabel('Senha',{exact:true}).fill('synthetic inbox password');await page.getByRole('button',{name:'Entrar',exact:true}).click();
    const status=page.locator('.history-status');await expect(status).toHaveText('Verificando histórico…');release();await expect(status).toHaveText('Histórico não verificado');await expect(page.locator('.conversation')).not.toHaveCount(0);
    fail=false;await page.evaluate(()=>window.dispatchEvent(new Event('online')));await expect(status).toHaveText('Histórico importado');
    fail=true;await page.evaluate(()=>window.dispatchEvent(new Event('online')));await expect(status).toHaveText('Histórico não verificado');await page.getByRole('button',{name:'Configurações',exact:true}).click();await expect(page.getByRole('button',{name:'Sincronizar agora',exact:true})).toBeEnabled();
  }finally{release?.();}
});

test('keeps list status in the footer and sync feedback with its action in Settings',async({page})=>{
  let releasePost!:()=>void,releaseRead!:()=>void;
  const postGate=new Promise<void>(resolve=>{releasePost=resolve;}),readGate=new Promise<void>(resolve=>{releaseRead=resolve;});
  let sync={status:'done',coverage:'partial',lastSuccessAt:null,progress:null,lastError:null},holdRead=false,fail=false,posts=0;
  await page.route('**/events',r=>r.fulfill({contentType:'text/event-stream',body:': connected\n\n'}));
  await page.route(/\/api\/accounts\/[^/]+\/sync$/,async r=>{
    if(r.request().method()==='POST'){
      posts++;await postGate;
      if(fail)return r.fulfill({status:503,json:{error:'Synthetic unavailable'}});
      sync={...sync,status:'pending'};holdRead=true;return r.fulfill({json:{jobId:'synthetic-sync',status:'pending'}});
    }
    if(holdRead)await readGate;
    return r.fulfill({json:sync});
  });
  try{
    await page.goto('/');await page.getByLabel('Email',{exact:true}).fill('inbox@example.test');await page.getByLabel('Senha',{exact:true}).fill('synthetic inbox password');await page.getByRole('button',{name:'Entrar',exact:true}).click();
    const status=page.locator('.connection-state'),footer=page.locator('.conversation-list-status'),update=page.getByRole('button',{name:'Sincronizar agora',exact:true});
    await expect(status).toContainText('Histórico parcial');await expect(footer.getByRole('button')).toHaveCount(0);await expect(page.getByRole('heading',{name:'Conversas',exact:true})).toHaveCount(0);
    const geometry=await footer.boundingBox();await page.getByRole('button',{name:'Configurações',exact:true}).click();await update.click();await expect(status).toContainText('Solicitando sincronização…');await expect(update).toBeDisabled();await expect(update.locator('.is-spinning')).toHaveCount(1);expect(posts).toBe(1);
    releasePost();await expect(status).toContainText('Sincronização na fila…');await expect(page.getByText('Sincronização solicitada.',{exact:true})).toHaveCount(0);await expect(page.locator('.inbox-feedback')).toHaveCount(0);
    releaseRead();await expect(status).toHaveText('Sincronizando histórico…');expect(await footer.boundingBox()).toEqual(geometry);await expect(page.locator('.settings-history-status')).toHaveText('Sincronizando histórico…');
    sync={...sync,status:'done'};await page.evaluate(()=>window.dispatchEvent(new Event('online')));await expect(update).toBeEnabled();await expect(status).toContainText('Histórico parcial');
    fail=true;await update.click();await expect(status).toHaveAttribute('role','alert');await expect(status).toHaveText('Falha ao sincronizar · Tente novamente');await expect(update).toBeEnabled();await expect(page.locator('.inbox-feedback')).toHaveCount(0);expect(posts).toBe(2);
    await expect(page.locator('.settings-history-status')).toHaveText('Falha ao sincronizar · Tente novamente');await page.getByRole('button',{name:'Fechar configurações'}).click();await page.screenshot({path:'test-results/centralized-sync-failure-light.png'});await page.getByRole('button',{name:'Configurações',exact:true}).click();
    fail=false;await update.click();await expect(status).toHaveText('Sincronizando histórico…');await expect(update).toBeDisabled();expect(posts).toBe(3);
    await page.getByRole('radio',{name:'Escuro',exact:true}).check();await page.getByRole('button',{name:'Fechar configurações'}).click();await page.screenshot({path:'test-results/centralized-sync-pending-dark.png'});
  }finally{releasePost?.();releaseRead?.();}
});
