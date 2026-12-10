import { test,expect } from '@playwright/test';
import { fakePng } from '../../apps/api/test/fake-gateway.js';

for(const available of [true,false])test(`contact and group avatars ${available?'show photos':'keep initials and icons when unavailable'}`,async({page})=>{
  await page.route('**/avatar?*',route=>available?
    route.fulfill({contentType:'image/png',body:Buffer.from(fakePng,'base64')}):route.fulfill({status:404,body:''}));
  await page.goto('/');await page.getByLabel('Email',{exact:true}).fill('inbox@example.test');await page.getByLabel('Senha',{exact:true}).fill('synthetic inbox password');await page.getByRole('button',{name:'Entrar',exact:true}).click();
  for(const name of ['Conversa sintética','Grupo sintético']){
    const row=page.getByRole('button',{name:new RegExp(name)}),avatar=row.locator('.avatar');
    await row.scrollIntoViewIfNeeded();
    if(available){
      await expect(avatar.locator('img')).toBeVisible();
      await expect.poll(()=>avatar.locator('img').evaluate((img:HTMLImageElement)=>img.naturalWidth)).toBeGreaterThan(0);
    }else{
      await expect(avatar.locator('img')).toHaveCount(0);
      if(name==='Conversa sintética')await expect(avatar).toHaveText('C');else await expect(avatar.locator('svg')).toBeVisible();
    }
    await row.click();const header=page.locator('.chat-avatar');
    if(available){
      await expect(header.locator('img')).toBeVisible();
      await expect.poll(()=>header.locator('img').evaluate((img:HTMLImageElement)=>img.naturalWidth)).toBeGreaterThan(0);
    }else{
      await expect(header.locator('img')).toHaveCount(0);
      if(name==='Conversa sintética')await expect(header).toHaveText('C');else await expect(header.locator('svg')).toBeVisible();
    }
    if(name==='Grupo sintético')await page.screenshot({path:`test-results/avatars-${available?'photo':'fallback'}.png`,fullPage:true});
    await page.getByRole('button',{name:'Voltar',exact:true}).click();
  }
});
