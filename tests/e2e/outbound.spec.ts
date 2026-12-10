import {test,expect,type Page} from '@playwright/test';

async function login(page:Page){await page.goto('/');await page.getByLabel('Email',{exact:true}).fill('inbox@example.test');await page.getByLabel('Senha',{exact:true}).fill('synthetic inbox password');await page.getByRole('button',{name:'Entrar',exact:true}).click();await expect(page.getByRole('button',{name:'Nova conversa',exact:true})).toBeEnabled();}
async function sends(page:Page,text:string){return ((await (await page.request.get('/__e2e/sends')).json()).items as {text:string;replyTo:string|null}[]).filter(s=>s.text===text);}

test('sends multiline text and a group reply once, preserving drafts and the compact mobile composer',async({page,context})=>{
  const receipts:string[]=[];page.on('request',r=>{if(r.method()==='POST'&&r.url().endsWith('/receipts'))receipts.push(r.url());});
  await login(page);await page.getByRole('button',{name:/Grupo sintético/}).click();
  const field=page.getByRole('textbox',{name:'Mensagem',exact:true});
  await field.fill('Rascunho do grupo');await page.getByRole('button',{name:'Voltar',exact:true}).click();await page.getByRole('button',{name:/Conversa sintética/}).click();await expect(field).toHaveValue('');await page.getByRole('button',{name:'Voltar',exact:true}).click();await page.getByRole('button',{name:/Grupo sintético/}).click();await expect(field).toHaveValue('Rascunho do grupo');
  await field.fill('');await context.setOffline(true);await field.fill('Texto sem rede');await expect(page.getByRole('button',{name:'Enviar',exact:true})).toBeDisabled();await expect(page.getByText(/nada será enviado automaticamente/)).toBeVisible();await context.setOffline(false);expect(await sends(page,'Texto sem rede')).toHaveLength(0);
  const original=page.locator('article').filter({has:page.getByText('Texto sintético no grupo',{exact:true})});await original.getByRole('button',{name:/Responder à mensagem/}).click();await expect(page.getByRole('button',{name:'Cancelar resposta'})).toBeVisible();
  const text='Envio sintético 5A\nSegunda linha';await field.fill('Envio sintético 5A');await field.press('Enter');await expect(field).toHaveValue('Envio sintético 5A\n');
  await page.setViewportSize({width:390,height:440});await expect(page.getByRole('button',{name:'Enviar',exact:true})).toBeInViewport();expect((await field.boundingBox())!.height).toBeGreaterThan(40);await page.screenshot({path:'test-results/stage5a-compact-viewport.png'});await page.setViewportSize({width:390,height:844});
  await field.fill(text);expect(await sends(page,text)).toHaveLength(0);
  await page.getByRole('button',{name:'Enviar',exact:true}).dblclick();
  await expect(page.locator('article .message-body').filter({hasText:'Envio sintético 5A'})).toHaveCount(1);await expect(field).toHaveValue('');
  const rows=await sends(page,text);expect(rows).toHaveLength(1);expect(rows[0].replyTo).toContain('GROUP-NAME');expect(receipts).toEqual([]);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);await page.screenshot({path:'test-results/stage5a-text-and-quote-mobile.png'});
  await page.getByRole('button',{name:'Opções da conversa',exact:true}).click();await page.getByRole('button',{name:'Configurações',exact:true}).click();await page.getByRole('radio',{name:'Escuro',exact:true}).check();await page.getByRole('button',{name:'Fechar configurações'}).click();await page.screenshot({path:'test-results/stage5a-text-dark.png'});
});

test('opens a conversation by number without sending and reuses it after reload',async({page})=>{
  await login(page);await page.getByRole('button',{name:'Nova conversa',exact:true}).click();const dialog=page.getByRole('dialog',{name:'Nova conversa',exact:true});
  await dialog.getByLabel('Número com código do país').fill('2025550123');await dialog.getByRole('button',{name:'Abrir conversa',exact:true}).click();await expect(dialog.getByRole('alert')).toContainText('código do país');
  await dialog.getByLabel('Número com código do país').fill('+1 (202) 555-0123');await dialog.getByRole('button',{name:'Abrir conversa',exact:true}).click();
  const field=page.getByRole('textbox',{name:'Mensagem',exact:true});await expect(field).toBeVisible();await expect(page.getByText('Nenhuma mensagem disponível nesta conversa.')).toBeVisible();
  await page.screenshot({path:'test-results/stage5a-new-conversation.png'});
  const text='Primeira mensagem sintética por número';expect(await sends(page,text)).toHaveLength(0);await field.fill(text);await field.press('Control+Enter');await expect(page.locator('article').filter({hasText:text})).toHaveCount(1);expect(await sends(page,text)).toHaveLength(1);
  await page.reload();await page.getByRole('button',{name:'Nova conversa',exact:true}).click();await dialog.getByLabel('Número com código do país').fill('+12025550123');await dialog.getByRole('button',{name:'Abrir conversa',exact:true}).click();await expect(page.locator('article').filter({hasText:text})).toHaveCount(1);expect(await sends(page,text)).toHaveLength(1);
});

test('recovers a lost HTTP acceptance by request key after reload without another submission',async({page})=>{
  await login(page);await page.getByRole('button',{name:/Conversa sintética/}).click();const text='Resposta HTTP perdida sintética';let posted=0;
  await page.route('**/send-text',async route=>{posted++;await route.fetch();await route.abort();});
  await page.getByRole('textbox',{name:'Mensagem',exact:true}).fill(text);await page.getByRole('button',{name:'Enviar',exact:true}).click();await expect(page.getByRole('button',{name:'Consultar solicitação'})).toBeVisible();
  expect(await page.evaluate(()=>Object.keys(sessionStorage).some(k=>k.startsWith('myzap-send:')))).toBe(true);
  await page.unroute('**/send-text');await page.reload();await page.getByRole('button',{name:/Conversa sintética/}).click();await expect(page.locator('article').filter({hasText:text})).toHaveCount(1);
  await expect.poll(()=>page.evaluate(()=>Object.keys(sessionStorage).filter(k=>k.startsWith('myzap-send:')).length)).toBe(0);expect(posted).toBe(1);expect(await sends(page,text)).toHaveLength(1);
});
