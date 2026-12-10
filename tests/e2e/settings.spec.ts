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

test('settings use an icon in the toolbar, keep connection status geometry stable and contain logout',async({page})=>{
  // Isolate connection geometry from the independent, asynchronously loaded archive summary.
  await page.route('**/api/accounts/*/media-archive',route=>route.fulfill({json:{stored:3,bytes:1024,pending:0,running:0,unavailable:0,storageFull:false,retrying:0}}));
  let release!:()=>void,gate:Promise<void>;
  await page.route(/\/api\/accounts\/[^/]+\/connection$/,async route=>{const response=await route.fetch();await gate;await route.fulfill({response});});
  await page.goto('/');await page.getByLabel('Email',{exact:true}).fill('inbox@example.test');await page.getByLabel('Senha',{exact:true}).fill('synthetic inbox password');await page.getByRole('button',{name:'Entrar',exact:true}).click();
  const trigger=page.locator('.workspace-toolbar').getByRole('button',{name:'Configurações',exact:true});
  await expect(trigger).toHaveText('');await expect(trigger).toHaveAttribute('title','Configurações');await expect(page.locator('.workspace-toolbar').getByRole('button',{name:'Sair',exact:true})).toHaveCount(0);
  try{
    for(const viewport of [{width:390,height:844},{width:1280,height:900}]){
      await page.setViewportSize(viewport);gate=new Promise<void>(resolve=>{release=resolve;});await trigger.click();
      const dialog=page.getByRole('dialog',{name:'Configurações',exact:true}),status=dialog.locator('.connection-panel h3');
      await expect(status).toHaveText('Verificando conexão');
      await expect(dialog.getByText(/3 originais guardados/)).toBeVisible();
      const measure=()=>dialog.evaluate(root=>{const status=root.querySelector('.connection-panel h3')!,panel=root.querySelector('.connection-panel')!,style=getComputedStyle(status);return {dialog:root.getBoundingClientRect().toJSON(),panel:panel.getBoundingClientRect().toJSON(),status:status.getBoundingClientRect().toJSON(),font:style.font,lineHeight:style.lineHeight};});
      const before=await measure();release();await expect(status).toHaveText('WhatsApp conectado');expect(await measure()).toEqual(before);
      await expect(dialog.getByRole('button',{name:'Sair',exact:true})).toBeVisible();await page.screenshot({path:`test-results/settings-stable-${viewport.width}.png`});await dialog.getByRole('button',{name:'Fechar configurações'}).click();
    }
    await trigger.click();await page.getByRole('dialog',{name:'Configurações',exact:true}).getByRole('button',{name:'Sair',exact:true}).click();await expect(page.getByRole('heading',{name:'Entre no MyZap'})).toBeVisible();
  }finally{release?.();}
});
