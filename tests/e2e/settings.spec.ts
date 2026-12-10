import {test,expect} from '@playwright/test';

test('unified settings preserve receipt choices, explain save errors and require audio consent',async({page,context})=>{
  let preferences={sendReadReceipts:false,sendPlayedReceipts:false,revision:1,receiptsAvailable:true},fail=true,saves=0;
  await page.route('**/api/preferences',async route=>{
    if(route.request().method()==='POST'){
      saves++;
      if(fail)return route.fulfill({status:503,json:{error:'Synthetic unavailable'}});
      preferences={...preferences,...route.request().postDataJSON(),revision:preferences.revision+1};
    }
    return route.fulfill({json:preferences});
  });
  await page.goto('/');await page.getByLabel('Email',{exact:true}).fill('inbox@example.test');await page.getByLabel('Senha',{exact:true}).fill('synthetic inbox password');await page.getByRole('button',{name:'Entrar',exact:true}).click();
  await expect(page.getByRole('button',{name:'Preferências',exact:true})).toHaveCount(0);
  await page.getByRole('button',{name:'Configurações',exact:true}).click();
  const settings=page.getByRole('dialog',{name:'Configurações',exact:true}),read=settings.getByRole('checkbox',{name:'Confirmar novas visualizações'}),played=settings.getByRole('checkbox',{name:'Confirmar reprodução e leitura daquele áudio'});
  await expect(read).toBeEnabled();await expect(read).not.toBeChecked();await read.click();
  await expect(settings.getByRole('alert')).toHaveText('Não foi possível salvar a preferência. Tente novamente.');await expect(read).not.toBeChecked();
  fail=false;await read.click();await expect(read).toBeChecked();await expect(settings.getByRole('alert')).toHaveCount(0);
  page.once('dialog',dialog=>dialog.dismiss());await played.click();await expect(played).not.toBeChecked();expect(saves).toBe(2);
  page.once('dialog',dialog=>dialog.accept());await played.click();await expect(played).toBeChecked();expect(saves).toBe(3);
  await context.setOffline(true);await expect(read).toBeDisabled();await expect(played).toBeDisabled();await context.setOffline(false);
  await page.getByRole('button',{name:'Fechar configurações'}).click();await page.reload();await page.getByRole('button',{name:'Configurações',exact:true}).click();
  await expect(read).toBeChecked();await expect(played).toBeChecked();await expect(settings.getByRole('heading',{name:'Instalar o MyZap'})).toBeVisible();
  await page.screenshot({path:'test-results/unified-settings-mobile.png'});
});
