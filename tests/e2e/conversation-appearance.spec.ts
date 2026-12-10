import {test,expect} from '@playwright/test';
import type {MessageItem,MessagePage} from '../../packages/contracts/src/index.js';

test.use({hasTouch:true,isMobile:true});

test('compact conversation keeps short bubbles, inline status, reply access and a growing composer in both themes',async({page})=>{
  const texts=['Oi! Tudo certo por aí?','Tudo certo 🙂','Conseguiu conferir o documento?','Conferi sim.','Só preciso ajustar o último trecho.','Pode ser ainda hoje?','Pode sim!','Combinado.','Vou organizar os detalhes e enviar uma atualização no fim da tarde.','Perfeito, obrigado!','Te aviso quando terminar.','Sem pressa.','A reunião continua às 17h?','Sim, mantemos o horário.'];
  const outgoing=new Set([1,2,5,7,9,11,12]);
  const items:MessageItem[]=texts.map((body,i)=>({id:`00000000-0000-4000-8000-${String(i+1).padStart(12,'0')}`,direction:outgoing.has(i)?'outgoing':'incoming',participant:outgoing.has(i)?null:'fixture-person@lid',participantName:outgoing.has(i)?'Você':'Pessoa de teste',type:'text',contentState:'available',body,sentAt:new Date(Date.now()-(texts.length-i)*60000).toISOString(),editedAt:i===8?new Date().toISOString():null,revokedAt:null,ack:outgoing.has(i)?3:null,ackError:false,replyTo:null,mediaId:null,mimeType:null,seenAt:null}));
  items[13].replyTo=items[12].id;items[13].quotedMessage={id:items[12].id,type:'text',body:items[12].body,contentState:'available',mediaId:null};
  await page.route(/\/api\/accounts\/[^/]+\/conversations\/[^/]+\/messages(?:\?.*)?$/,async route=>{const response=await route.fetch(),data=await response.json() as MessagePage;await route.fulfill({response,json:{...data,items:[...items].reverse(),nextCursor:null}});});
  await page.route(/\/local-read$/,route=>route.fulfill({status:204}));
  await page.goto('/');await page.getByLabel('Email',{exact:true}).fill('inbox@example.test');await page.getByLabel('Senha',{exact:true}).fill('synthetic inbox password');await page.getByRole('button',{name:'Entrar',exact:true}).click();await page.getByRole('button',{name:/Grupo sintético/}).click();
  await expect(page.locator('article.message')).toHaveCount(texts.length);
  await expect(page.locator('.workspace-toolbar')).toBeHidden();
  const field=page.getByRole('textbox',{name:'Mensagem',exact:true}),send=page.getByRole('button',{name:'Enviar',exact:true});
  expect((await field.boundingBox())!.height).toBeLessThanOrEqual(46);
  expect((await page.locator('article').filter({hasText:'Combinado.'}).boundingBox())!.height).toBeLessThan(50);
  const visible=await page.locator('article.message').evaluateAll(nodes=>{const pane=document.querySelector('.messages')!.getBoundingClientRect();return nodes.filter(n=>{const b=n.getBoundingClientRect();return b.top>=pane.top&&b.bottom<=pane.bottom;}).length;});expect(visible).toBeGreaterThanOrEqual(10);
  await expect(page.getByRole('img',{name:'Lida',exact:true}).first()).toBeVisible();
  const short=page.locator('article').filter({hasText:'Combinado.'});await short.getByRole('button',{name:/Responder à mensagem/}).click();await expect(page.locator('.composer-quote')).toContainText('Combinado.');await expect(field).toBeFocused();await page.getByRole('button',{name:'Cancelar resposta'}).click();
  await page.screenshot({path:'test-results/compact-conversation-group-light.png'});
  const options=page.getByRole('button',{name:'Opções da conversa'});await options.click();await page.keyboard.press('Escape');await expect(options).toBeFocused();await expect(page.getByRole('group',{name:'Ações da conversa'})).toHaveCount(0);
  await options.click();await page.getByRole('group',{name:'Ações da conversa'}).getByRole('button',{name:'Configurações',exact:true}).click();await page.getByRole('radio',{name:'Escuro',exact:true}).check();await page.getByRole('button',{name:'Fechar configurações'}).click();await expect(options).toBeFocused();
  await page.screenshot({path:'test-results/compact-conversation-group-dark.png'});
  await field.fill('Uma mensagem um pouco mais longa para verificar a expansão automática do campo.\nSegunda linha.\nTerceira linha.');expect((await field.boundingBox())!.height).toBeGreaterThan(46);await expect(send).toBeInViewport();await field.fill('');expect((await field.boundingBox())!.height).toBeLessThanOrEqual(46);
  await page.setViewportSize({width:320,height:640});expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);await expect(send).toBeInViewport();await page.screenshot({path:'test-results/compact-conversation-small.png'});
  await page.getByRole('button',{name:'Voltar',exact:true}).click();await expect(page.locator('.workspace-toolbar')).toBeVisible();await page.getByRole('button',{name:/Conversa sintética/}).click();await page.setViewportSize({width:390,height:844});await expect(page.locator('article.message')).toHaveCount(texts.length);await page.screenshot({path:'test-results/compact-conversation-direct-dark.png'});
  await page.setViewportSize({width:1280,height:900});await expect(page.locator('.workspace-toolbar')).toBeVisible();expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);await page.screenshot({path:'test-results/compact-conversation-desktop.png'});
});
