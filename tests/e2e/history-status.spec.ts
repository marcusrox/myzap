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
  const status=page.locator('.history-status'),update=page.getByRole('button',{name:'Atualizar histórico',exact:true});
  await expect(status).toHaveText('Histórico ainda não sincronizado');await expect(page.locator('.conversation')).not.toHaveCount(0);
  await update.click();await expect(status).toHaveText('Sincronizando histórico…');await expect(page.getByRole('button',{name:'Atualizar histórico · sincronizando',exact:true})).toBeDisabled();
  for(const [state,coverage,label] of [['done','partial','Histórico parcial'],['done','available','Histórico importado'],['failed','available','Falha na sincronização'],['done','unexpected','Histórico não verificado']] as const){
    sync={...sync,status:state,coverage,lastSuccessAt:'2026-12-10T12:00:00.000Z'};const before=reads;await page.evaluate(()=>window.dispatchEvent(new Event('online')));await expect.poll(()=>reads).toBeGreaterThan(before);await expect(status).toHaveText(label);await expect(update).toBeEnabled();
    if(coverage==='available'&&state==='done')await expect(status).toHaveAttribute('title',/Não garante todas as mensagens antigas/);
  }
  await context.setOffline(true);await expect(status).toHaveText('Histórico local');await expect(update).toBeDisabled();
  sync={...sync,status:'done',coverage:'partial'};await context.setOffline(false);await expect(status).toHaveText('Histórico parcial');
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
    fail=true;await page.evaluate(()=>window.dispatchEvent(new Event('online')));await expect(status).toHaveText('Histórico não verificado');await expect(page.getByRole('button',{name:'Atualizar histórico',exact:true})).toBeEnabled();
  }finally{release?.();}
});
