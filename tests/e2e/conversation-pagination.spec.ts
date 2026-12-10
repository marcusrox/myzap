import {test,expect,type Page} from '@playwright/test';
import type {ConversationItem,ConversationPage} from '../../packages/contracts/src/index.js';

const conversations:ConversationItem[]=Array.from({length:90},(_,i)=>({id:`10000000-0000-4000-8000-${String(i+1).padStart(12,'0')}`,kind:'direct',name:`Conversa de teste ${String(i+1).padStart(2,'0')}`,activityAt:new Date(Date.now()-i*60000).toISOString(),unreadCount:0,preview:'Mensagem de teste'}));
const response=(items:ConversationItem[],nextCursor:string|null):ConversationPage=>({items,nextCursor,syncStatus:'done',lastSyncedAt:null});
const route=/\/api\/accounts\/[^/]+\/conversations(?:\?.*)?$/;
async function login(page:Page){await page.route('**/events',r=>r.fulfill({status:200,contentType:'text/event-stream',body:': connected\n\n'}));await page.goto('/');await page.getByLabel('Email',{exact:true}).fill('inbox@example.test');await page.getByLabel('Senha',{exact:true}).fill('synthetic inbox password');await page.getByRole('button',{name:'Entrar',exact:true}).click();await expect(page.locator('.conversation')).toHaveCount(30);}
async function end(page:Page){await page.getByRole('navigation',{name:'Lista de conversas'}).evaluate(el=>{el.scrollTop=el.scrollHeight;});}

test('automatically pages once near the list end, preserves scroll, deduplicates and stops at the last page',async({page})=>{
  let release!:()=>void;const pending=new Promise<void>(r=>{release=r;}),pages:string[]=[];
  await page.route(route,async r=>{const cursor=new URL(r.request().url()).searchParams.get('cursor');if(cursor)pages.push(cursor);if(cursor==='second'){await pending;await r.fulfill({json:response(conversations.slice(29,60),'third')});}else await r.fulfill({json:cursor==='third'?response(conversations.slice(59),null):response(conversations.slice(0,30),'second')});});
  try{
    await login(page);expect(pages).toEqual([]);await expect(page.getByRole('button',{name:'Mais conversas',exact:true})).toHaveCount(0);
    await end(page);await expect(page.getByText('Carregando mais conversas…',{exact:true})).toBeVisible();
    await page.getByRole('navigation',{name:'Lista de conversas'}).evaluate(el=>{el.scrollTop=0;});await end(page);
    const before=await page.getByRole('navigation',{name:'Lista de conversas'}).evaluate(el=>el.scrollTop);expect(pages).toEqual(['second']);release();
    await expect(page.locator('.conversation')).toHaveCount(60);expect(await page.getByRole('navigation',{name:'Lista de conversas'}).evaluate(el=>el.scrollTop)).toBeCloseTo(before,0);
    await end(page);await expect(page.locator('.conversation')).toHaveCount(90);await expect(page.locator('.conversation-pagination')).toHaveCount(0);await end(page);expect(pages).toEqual(['second','third']);
    expect(await page.locator('.conversation').evaluateAll(nodes=>new Set(nodes.map(n=>(n as HTMLElement).dataset.conversationId)).size)).toBe(90);
    await page.getByRole('button',{name:'Configurações',exact:true}).click();await expect(page.getByRole('button',{name:'Sincronizar agora',exact:true})).toBeEnabled();await page.getByRole('button',{name:'Fechar configurações'}).click();await page.screenshot({path:'test-results/automatic-conversations-end.png'});
  }finally{release?.();}
});

test('retains existing conversations on a page error, keeps history sync and retries only explicitly',async({page,context})=>{
  let attempts=0,syncs=0;
  await page.route(route,r=>{if(!new URL(r.request().url()).searchParams.has('cursor'))return r.fulfill({json:response(conversations.slice(0,30),'second')});attempts++;return attempts===1?r.fulfill({status:503,json:{error:'Synthetic unavailable'}}):r.fulfill({json:response(conversations.slice(29,60),null)});});
  await page.route(/\/api\/accounts\/[^/]+\/sync$/,r=>{if(r.request().method()==='GET')return r.fulfill({json:{status:'done',coverage:'partial',lastSuccessAt:null,progress:null,lastError:null}});syncs++;return r.fulfill({json:{jobId:'synthetic-sync',status:'pending'}});});
  await login(page);await end(page);await expect(page.getByRole('alert').filter({hasText:'Não foi possível carregar mais conversas.'})).toBeVisible();await expect(page.locator('.conversation')).toHaveCount(30);
  const retry=page.getByRole('button',{name:'Tentar novamente',exact:true});await expect(retry).toBeInViewport();await page.screenshot({path:'test-results/automatic-conversations-retry.png'});
  await page.getByRole('navigation',{name:'Lista de conversas'}).evaluate(el=>{el.scrollTop=0;});await end(page);expect(attempts).toBe(1);
  await page.getByRole('button',{name:'Configurações',exact:true}).click();await page.getByRole('button',{name:'Sincronizar agora',exact:true}).click();await expect(page.locator('.history-status')).toHaveText('Histórico parcial');expect(syncs).toBe(1);await page.getByRole('button',{name:'Fechar configurações'}).click();await expect(page.getByText('Sincronização solicitada.',{exact:true})).toHaveCount(0);
  await expect(retry).toBeVisible();expect(attempts).toBe(1);
  await context.setOffline(true);await expect(retry).toBeDisabled();await context.setOffline(false);await retry.click();await expect(page.locator('.conversation')).toHaveCount(60);await expect(retry).toHaveCount(0);expect(attempts).toBe(2);
});

test('queues revalidation behind pagination and keeps the visible conversation anchored when new activity changes the first page',async({page})=>{
  let release!:()=>void;const pending=new Promise<void>(r=>{release=r;});let attempts=0,inserted=false;
  const fresh={...conversations[0],id:'10000000-0000-4000-8000-999999999999',name:'Nova conversa recebida'};
  await page.route(route,async r=>{const cursor=new URL(r.request().url()).searchParams.get('cursor');if(cursor==='second'){attempts++;if(attempts===1)await pending;return r.fulfill({json:response(conversations.slice(29,60),'third')});}return r.fulfill({json:response(inserted?[fresh,...conversations.slice(0,29)]:conversations.slice(0,30),'second')});});
  try{
    await login(page);await end(page);await expect(page.getByText('Carregando mais conversas…',{exact:true})).toBeVisible();
    const anchor=await page.getByRole('navigation',{name:'Lista de conversas'}).evaluate(nav=>{const top=nav.getBoundingClientRect().top,el=[...nav.querySelectorAll<HTMLElement>('[data-conversation-id]')].find(el=>el.getBoundingClientRect().bottom>top)!;return {id:el.dataset.conversationId!,offset:el.getBoundingClientRect().top-top};});
    inserted=true;await page.evaluate(()=>window.dispatchEvent(new Event('online')));expect(attempts).toBe(1);release();
    await expect(page.locator('.conversation')).toHaveCount(61);
    await expect.poll(()=>page.getByRole('navigation',{name:'Lista de conversas'}).evaluate((nav,saved)=>{const el=[...nav.querySelectorAll<HTMLElement>('[data-conversation-id]')].find(el=>el.dataset.conversationId===saved.id)!;return Math.abs(el.getBoundingClientRect().top-nav.getBoundingClientRect().top-saved.offset);},anchor)).toBeLessThan(2);
    expect(attempts).toBe(2);await expect(page.locator('.conversation-list-status')).toBeVisible();await expect(page.getByRole('button',{name:'Atualizar histórico',exact:true})).toHaveCount(0);
  }finally{release?.();}
});
