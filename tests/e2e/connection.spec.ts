import {test,expect} from '@playwright/test';
import {readFile} from 'node:fs/promises';
test('creates an exclusive session, presents QR, resumes expired link and connects using simulated code',async({page})=>{
  await page.route('**/*',route=>new URL(route.request().url()).hostname==='127.0.0.1'?route.continue():route.abort());
  const {connectToken}=JSON.parse(await readFile('test-results/e2e-invite.json','utf8'));
  await page.goto('/#invite='+connectToken);await page.getByLabel('Senha',{exact:true}).fill('browser connection password');await page.getByRole('button',{name:'Criar cadastro'}).click();
  await expect(page.getByRole('heading',{name:'Entre no MyZap'})).toBeVisible();
  await page.getByLabel('Email',{exact:true}).fill('connection@example.test');await page.getByLabel('Senha',{exact:true}).fill('browser connection password');await page.getByRole('button',{name:'Entrar',exact:true}).click();
  await page.getByRole('button',{name:'Conectar WhatsApp'}).click();
  await expect(page.getByAltText('QR de vinculação')).toBeVisible();
  await expect(page.getByRole('heading',{name:'Conecte novamente'})).toBeVisible({timeout:10000});
  await page.getByRole('button',{name:'Retomar conexão'}).click();await expect(page.getByAltText('QR de vinculação')).toBeVisible({timeout:10000});
  await page.getByRole('button',{name:'Usar código de vinculação'}).click();await page.getByLabel('Número com código do país').fill('+12345678901');await page.getByRole('button',{name:'Gerar código'}).click();
  await expect(page.getByText('TEST-CODE',{exact:true})).toBeVisible();
  await expect(page.getByRole('heading',{name:'WhatsApp conectado'})).toBeVisible({timeout:10000});await expect(page.getByAltText('QR de vinculação')).toHaveCount(0);await expect(page.getByText('TEST-CODE',{exact:true})).toHaveCount(0);
  expect(await page.evaluate(()=>[localStorage.length,sessionStorage.length])).toEqual([0,0]);
  await page.screenshot({path:'test-results/stage2-connected-mobile.png',fullPage:true});
  await page.getByRole('button',{name:'Sair',exact:true}).click();await expect(page.getByRole('heading',{name:'Entre no MyZap'})).toBeVisible();
});
