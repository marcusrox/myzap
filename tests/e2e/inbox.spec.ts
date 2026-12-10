import {test,expect} from '@playwright/test';

test('group messages display the participant name instead of an internal LID',async({page})=>{
  await page.route('**/*',route=>new URL(route.request().url()).hostname==='127.0.0.1'?route.continue():route.abort());
  const receipts:string[]=[];page.on('request',r=>{if(r.method()==='POST'&&r.url().endsWith('/receipts'))receipts.push(r.url());});
  await page.goto('/');await page.getByLabel('Email',{exact:true}).fill('inbox@example.test');await page.getByLabel('Senha',{exact:true}).fill('synthetic inbox password');await page.getByRole('button',{name:'Entrar',exact:true}).click();
  await expect(page.getByRole('button',{name:/Conversa provisória/})).toHaveCount(0);
  await page.getByRole('button',{name:/Grupo sintético/}).click();
  await expect(page.getByText('Participante sintético',{exact:true}).first()).toBeVisible();
  await expect(page.getByText('fixture-sender@lid',{exact:true})).toHaveCount(0);
  await expect(page.getByText('Texto sintético no grupo',{exact:true}).first()).toBeVisible();
  await expect(page.getByText('Reação a uma publicação',{exact:true})).toHaveCount(0);
  await expect(page.getByText('Comentário em uma publicação',{exact:true})).toHaveCount(0);
  await expect(page.getByText('Reação 👍',{exact:true})).toHaveCount(0);
  await expect(page.getByText('Comentário recuperado sintético',{exact:true})).toHaveCount(0);
  await expect(page.getByText('Mensagem não suportada',{exact:true})).toHaveCount(0);
  await expect(page.getByText('Publicação original',{exact:true})).toHaveCount(0);
  const summary=page.getByRole('button',{name:'Ver 2 reações',exact:true});
  await expect(summary).toBeVisible();
  await expect(page.locator('article').filter({has:summary}).getByText('Texto sintético no grupo',{exact:true})).toBeVisible();
  await page.locator('article').filter({has:summary}).scrollIntoViewIfNeeded();
  await page.screenshot({path:'test-results/stage4-group-addons.png',fullPage:true});
  await summary.click();const dialog=page.getByRole('dialog',{name:'Reações (2)',exact:true});
  await expect(dialog.getByText('Participante sintético',{exact:true})).toBeVisible();
  await expect(dialog.getByText('Outra pessoa sintética',{exact:true})).toBeVisible();
  await expect(dialog.getByRole('listitem')).toHaveCount(2);
  await page.screenshot({path:'test-results/stage4-reaction-details.png',fullPage:true});
  await page.request.post('/__e2e/reactions');
  const updated=page.getByRole('dialog',{name:'Reações (1)',exact:true});
  await expect(updated.getByRole('listitem')).toHaveCount(1);await expect(updated.getByText('💚',{exact:true})).toBeVisible();
  await page.keyboard.press('Escape');await expect(updated).not.toBeVisible();
  await expect(page.getByRole('button',{name:'Ver 1 reação',exact:true})).toBeFocused();
  const commentsButton=page.getByRole('button',{name:'Ver 2 comentários',exact:true});await commentsButton.click();
  const comments=page.getByRole('dialog',{name:'Comentários (2)',exact:true});
  await expect(comments.getByRole('listitem')).toHaveCount(2);await expect(comments.getByText('Participante sintético',{exact:true})).toHaveCount(2);
  await expect(comments.getByText('Comentário recuperado sintético',{exact:true})).toBeVisible();
  await expect(comments.getByText('Texto do comentário indisponível.',{exact:true})).toBeVisible();
  await page.screenshot({path:'test-results/stage4-comment-details.png',fullPage:true});
  await page.request.post('/__e2e/comments');const updatedComments=page.getByRole('dialog',{name:'Comentários (3)',exact:true});
  await expect(updatedComments.getByRole('listitem')).toHaveCount(3);await expect(updatedComments.getByText('Novo comentário sintético',{exact:true})).toBeVisible();
  await expect(updatedComments.getByText('Comentário apagado',{exact:true})).toBeVisible();
  await updatedComments.getByRole('button',{name:'Fechar comentários',exact:true}).click();await expect(updatedComments).not.toBeVisible();
  await expect(page.getByRole('button',{name:'Ver 3 comentários',exact:true})).toBeFocused();expect(receipts).toEqual([]);
});

test('mobile inbox paginates, plays private audio without receipts and clears its state on logout',async({page})=>{
  await page.route('**/*',route=>new URL(route.request().url()).hostname==='127.0.0.1'?route.continue():route.abort());
  const receipts:string[]=[];page.on('request',r=>{if(r.method()==='POST'&&r.url().endsWith('/receipts'))receipts.push(r.url());});
  await page.goto('/');await page.getByLabel('Email',{exact:true}).fill('inbox@example.test');await page.getByLabel('Senha',{exact:true}).fill('synthetic inbox password');await page.getByRole('button',{name:'Entrar',exact:true}).click();
  await page.getByRole('button',{name:/Conversa sintética/}).click();
  await page.request.post('/__e2e/message');await expect(page.getByText('Nova mensagem sintética',{exact:true})).toBeVisible();
  await expect(page.getByRole('button',{name:'Mensagens anteriores'})).toHaveCount(0);
  await page.locator('.messages').evaluate(el=>{el.scrollTop=0;});
  await expect(page.getByText('Mensagem sintética 0',{exact:true})).toHaveCount(1);
  const audio=page.getByLabel('Áudio recebido');await audio.scrollIntoViewIfNeeded();
  await audio.evaluate(async element=>{await (element as HTMLAudioElement).play();});
  await expect.poll(()=>audio.evaluate(element=>(element as HTMLAudioElement).currentTime)).toBeGreaterThan(0);
  expect(receipts).toEqual([]);
  await page.screenshot({path:'test-results/stage4-inbox-mobile.png',fullPage:true});
  await page.getByRole('button',{name:'Opções da conversa',exact:true}).click();await page.getByRole('button',{name:'Sair',exact:true}).click();
  await expect(page.getByRole('heading',{name:'Entre no MyZap'})).toBeVisible();
  await expect(page.getByText('Mensagem sintética 0',{exact:true})).toHaveCount(0);
  await expect.poll(()=>page.evaluate(()=>({local:localStorage.length,session:sessionStorage.length}))).toEqual({local:0,session:0});
});

test('playback opt-in warns about reading and sends only the selected audio command',async({page})=>{
  await page.route('**/*',route=>new URL(route.request().url()).hostname==='127.0.0.1'?route.continue():route.abort());
  await page.goto('/');await page.getByLabel('Email',{exact:true}).fill('inbox@example.test');await page.getByLabel('Senha',{exact:true}).fill('synthetic inbox password');await page.getByRole('button',{name:'Entrar',exact:true}).click();
  await expect(page.getByRole('button',{name:'Preferências',exact:true})).toHaveCount(0);
  await page.getByRole('button',{name:'Configurações',exact:true}).click();
  const read=page.getByRole('checkbox',{name:'Confirmar novas visualizações'}),played=page.getByRole('checkbox',{name:'Confirmar reprodução e leitura daquele áudio'});
  await expect(read).not.toBeChecked();await expect(played).not.toBeChecked();
  page.once('dialog',async dialog=>{expect(dialog.message()).toContain('também confirma a leitura');await dialog.accept();});await played.click();
  await expect(played).toBeChecked();await expect(read).not.toBeChecked();
  await page.getByRole('button',{name:'Fechar configurações'}).click();
  await page.getByRole('button',{name:/Conversa sintética/}).click();
  const command=page.waitForRequest(r=>r.method()==='POST'&&r.url().endsWith('/receipts'));
  const audio=page.getByLabel('Áudio recebido');await audio.scrollIntoViewIfNeeded();await audio.evaluate(async el=>{await(el as HTMLAudioElement).play();});
  const payload=(await command).postDataJSON();expect(payload.type).toBe('played');expect(payload.reason).toBe('playback');expect(payload.messageIds).toHaveLength(1);
  await expect(page.getByRole('status').filter({hasText:'Confirmação enviada.'})).toBeVisible();
  await page.getByRole('button',{name:'Voltar',exact:true}).click();await page.getByRole('button',{name:'Configurações',exact:true}).click();await expect(played).toBeChecked();await played.click();await expect(played).not.toBeChecked();
});

test('PWA caches its public shell and never private API responses',async({page})=>{
  await page.goto('/');await page.evaluate(()=>navigator.serviceWorker.ready);
  await page.request.get('/api/auth/me');
  const paths=await page.evaluate(async()=>{const keys=await caches.keys();const urls:string[]=[];for(const key of keys){const cache=await caches.open(key);for(const request of await cache.keys())urls.push(new URL(request.url).pathname);}return urls;});
  expect(paths).toContain('/index.html');expect(paths.some(path=>path.startsWith('/api/')||path.startsWith('/integrations/'))).toBe(false);
  const manifest=await (await page.request.get('/manifest.webmanifest')).json();expect(manifest.display).toBe('standalone');
});

test('SSE removes merged aliases from the list and opens the complete unified history',async({page})=>{
  await page.route('**/*',route=>new URL(route.request().url()).hostname==='127.0.0.1'?route.continue():route.abort());
  await page.goto('/');await page.getByLabel('Email',{exact:true}).fill('inbox@example.test');await page.getByLabel('Senha',{exact:true}).fill('synthetic inbox password');await page.getByRole('button',{name:'Entrar',exact:true}).click();
  await expect(page.getByRole('button',{name:/Contato de teste/})).toHaveCount(2);
  await page.request.post('/__e2e/merge');
  await expect(page.getByRole('button',{name:/Contato de teste/})).toHaveCount(0);
  await expect(page.getByRole('button',{name:/Contato unificado/})).toHaveCount(1);
  await page.getByRole('button',{name:/Contato unificado/}).click();
  const history=page.getByRole('region',{name:'Contato unificado',exact:true});
  await expect(history.getByText('Trecho PN',{exact:true})).toBeVisible();await expect(history.getByText('Trecho LID',{exact:true})).toBeVisible();
});
