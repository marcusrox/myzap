import {test,expect,type Page} from '@playwright/test';
import type {MessageItem,MessagePage} from '../../packages/contracts/src/index.js';

const messages:MessageItem[]=Array.from({length:90},(_,i)=>({id:`20000000-0000-4000-8000-${String(i+1).padStart(12,'0')}`,direction:i%3===0?'outgoing':'incoming',participant:null,type:'text',contentState:'available',body:`Mensagem de teste ${String(i+1).padStart(3,'0')}${i%7===0?'\nUma segunda linha para variar a altura.\nE mais um detalhe.':''}`,sentAt:new Date(Date.now()-(100-i)*60000).toISOString(),editedAt:i%11===0?new Date().toISOString():null,revokedAt:null,ack:i%3===0?3:null,ackError:false,replyTo:null,mediaId:null,mimeType:null,seenAt:null}));
const route=/\/api\/accounts\/[^/]+\/conversations\/([^/?]+)\/messages(?:\?.*)?$/;
const response=(items:MessageItem[],nextCursor:string|null,id:string,group=false):MessagePage=>({items:[...items].reverse(),nextCursor,coverage:'partial',conversation:{id,kind:group?'group':'direct',name:group?'Grupo sintético':'Conversa sintética'}});
const middle=[...messages.slice(30,60),{...messages[60],body:'Snapshot antigo que não deve substituir a mensagem atual'}];
async function setup(page:Page){await page.route('**/events',r=>r.fulfill({status:200,contentType:'text/event-stream',body:': connected\n\n'}));await page.route(/\/local-read$/,r=>r.fulfill({status:204}));await page.goto('/');await page.getByLabel('Email',{exact:true}).fill('inbox@example.test');await page.getByLabel('Senha',{exact:true}).fill('synthetic inbox password');await page.getByRole('button',{name:'Entrar',exact:true}).click();await page.getByRole('button',{name:/Conversa sintética/}).click();await expect(page.locator('article.message')).toHaveCount(30);await expect(page.getByRole('button',{name:'Mensagens anteriores'})).toHaveCount(0);}
async function top(page:Page){await page.locator('.messages').evaluate(el=>{el.scrollTop=0;});}
async function anchor(page:Page){return page.locator('.messages').evaluate(root=>{const y=root.getBoundingClientRect().top,el=[...root.querySelectorAll<HTMLElement>('[data-message-id]')].find(n=>n.getBoundingClientRect().bottom>y)!;return {id:el.dataset.messageId!,offset:el.getBoundingClientRect().top-y};});}
async function preserved(page:Page,saved:{id:string;offset:number}){await expect.poll(()=>page.locator('.messages').evaluate((root,a)=>{const el=[...root.querySelectorAll<HTMLElement>('[data-message-id]')].find(n=>n.dataset.messageId===a.id);return el?Math.abs(el.getBoundingClientRect().top-root.getBoundingClientRect().top-a.offset):9999;},saved)).toBeLessThan(2);}

test('opens at recent messages and prepends older pages once while preserving the visible message and current content',async({page})=>{
  let release!:()=>void;const gate=new Promise<void>(r=>{release=r;}),pages:string[]=[];
  await page.route(route,async r=>{const url=new URL(r.request().url()),id=url.pathname.split('/').at(-2)!,cursor=url.searchParams.get('cursor');if(cursor)pages.push(cursor);if(cursor==='middle'){await gate;return r.fulfill({json:response(middle,'oldest',id)});}return r.fulfill({json:cursor==='oldest'?response(messages.slice(0,31),null,id):response(messages.slice(60),'middle',id)});});
  try{
    await setup(page);await expect(page.locator(`[data-message-id="${messages[89].id}"]`)).toBeInViewport();expect(pages).toEqual([]);
    await top(page);await expect(page.getByText('Carregando mensagens antigas…',{exact:true})).toBeVisible();const saved=await anchor(page);await top(page);expect(pages).toEqual(['middle']);release();
    await expect(page.locator('article.message')).toHaveCount(60);await preserved(page,saved);await expect(page.getByText('Snapshot antigo que não deve substituir a mensagem atual',{exact:true})).toHaveCount(0);
    expect(await page.locator('article.message').evaluateAll(nodes=>new Set(nodes.map(n=>(n as HTMLElement).dataset.messageId)).size)).toBe(60);
    await top(page);await expect(page.locator('article.message')).toHaveCount(90);await expect(page.locator('.message-history')).toHaveCount(0);await top(page);await expect(page.locator(`[data-message-id="${messages[0].id}"]`)).toBeInViewport();expect(pages).toEqual(['middle','oldest']);await page.screenshot({path:'test-results/automatic-message-history-start.png'});
  }finally{release?.();}
});

test('keeps messages on failure and requires an explicit retry, with offline recovery',async({page,context})=>{
  let attempts=0;
  await page.route(route,r=>{const url=new URL(r.request().url()),id=url.pathname.split('/').at(-2)!;if(!url.searchParams.has('cursor'))return r.fulfill({json:response(messages.slice(60),'middle',id)});attempts++;return attempts===1?r.fulfill({status:503,json:{error:'Synthetic unavailable'}}):r.fulfill({json:response(middle,null,id)});});
  await setup(page);await top(page);await expect(page.getByRole('alert').filter({hasText:'Não foi possível carregar mensagens antigas.'})).toBeVisible();await expect(page.locator('article.message')).toHaveCount(30);
  const retry=page.getByRole('button',{name:'Tentar novamente',exact:true});await expect(retry).toBeInViewport();await page.locator('.messages').evaluate(el=>{el.scrollTop=el.scrollHeight;});await top(page);expect(attempts).toBe(1);await page.screenshot({path:'test-results/automatic-message-history-retry.png'});
  await context.setOffline(true);await expect(retry).toBeDisabled();await context.setOffline(false);await retry.click();await expect(page.locator('article.message')).toHaveCount(60);await expect(retry).toHaveCount(0);expect(attempts).toBe(2);
});

test('cancels a pending history page when switching conversations and ignores its late response after returning',async({page})=>{
  let release!:()=>void;const gate=new Promise<void>(r=>{release=r;});let primary:string|null=null,attempts=0;
  await page.route(route,async r=>{const url=new URL(r.request().url()),id=url.pathname.split('/').at(-2)!,cursor=url.searchParams.get('cursor');primary??=id;if(id!==primary)return r.fulfill({json:response([{...messages[0],id:'20000000-0000-4000-8000-999999999999',body:'Mensagem de outra conversa'}],null,id,true)});if(cursor){attempts++;await gate;return r.fulfill({json:response(middle,null,id)}).catch(()=>{});}return r.fulfill({json:response(messages.slice(60),'middle',id)});});
  try{
    await setup(page);await top(page);await expect(page.getByText('Carregando mensagens antigas…',{exact:true})).toBeVisible();await page.getByRole('button',{name:'Voltar',exact:true}).click();await page.getByRole('button',{name:/Grupo sintético/}).click();await expect(page.getByText('Mensagem de outra conversa',{exact:true})).toBeVisible();
    await page.getByRole('button',{name:'Voltar',exact:true}).click();await page.getByRole('button',{name:/Conversa sintética/}).click();await expect(page.locator('article.message')).toHaveCount(30);release();await expect(page.locator(`[data-message-id="${messages[89].id}"]`)).toBeInViewport();await expect(page.locator(`[data-message-id="${messages[30].id}"]`)).toHaveCount(0);expect(attempts).toBe(1);
  }finally{release?.();}
});

test('preserves the loaded history and reading position when a new message arrives during pagination',async({page})=>{
  let release!:()=>void;const gate=new Promise<void>(r=>{release=r;});let newest=false,attempts=0;
  const received={...messages[89],id:'20000000-0000-4000-8000-000000000091',sentAt:new Date().toISOString(),body:'Nova mensagem recebida durante a leitura'};
  await page.route(route,async r=>{const url=new URL(r.request().url()),id=url.pathname.split('/').at(-2)!,cursor=url.searchParams.get('cursor');if(cursor==='middle'){attempts++;await gate;return r.fulfill({json:response(middle,'oldest',id)});}if(cursor==='shifted-middle')return r.fulfill({json:response(messages.slice(31,61),'shifted-oldest',id)});if(cursor==='shifted-oldest')return r.fulfill({json:response(messages.slice(1,31),'start',id)});if(cursor==='start')return r.fulfill({json:response(messages.slice(0,1),null,id)});return r.fulfill({json:response(newest?[...messages.slice(61),received]:messages.slice(60),newest?'shifted-middle':'middle',id)});});
  try{
    await setup(page);await top(page);await expect(page.getByText('Carregando mensagens antigas…',{exact:true})).toBeVisible();const saved=await anchor(page);newest=true;await page.evaluate(()=>window.dispatchEvent(new Event('online')));expect(attempts).toBe(1);release();
    await expect(page.locator(`[data-message-id="${received.id}"]`)).toHaveCount(1);await expect(page.locator(`[data-message-id="${messages[30].id}"]`)).toHaveCount(1);await preserved(page,saved);await expect(page.locator(`[data-message-id="${received.id}"]`)).not.toBeInViewport();
    await page.getByRole('button',{name:'Novas mensagens ↓',exact:true}).click();await expect(page.locator(`[data-message-id="${received.id}"]`)).toBeInViewport();
  }finally{release?.();}
});
