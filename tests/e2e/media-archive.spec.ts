import {test,expect} from '@playwright/test';

test('media download preferences persist independently and storage failures explain preservation',async({page,context})=>{
  // The synthetic server uses the same preference API and archive routes as production.
  await page.goto('/');await page.getByLabel('Email',{exact:true}).fill('inbox@example.test');await page.getByLabel('Senha',{exact:true}).fill('synthetic inbox password');await page.getByRole('button',{name:'Entrar',exact:true}).click();
  await page.getByRole('button',{name:'Configurações',exact:true}).click();
  const dialog=page.getByRole('dialog',{name:'Configurações',exact:true});
  const direct=dialog.getByRole('checkbox',{name:'Baixar automaticamente mídias de conversas individuais'}),group=dialog.getByRole('checkbox',{name:'Baixar automaticamente mídias de grupos'});
  // Explicitly establish defaults: other E2E tests can share this synthetic user.
  await page.request.post('/api/preferences',{headers:{origin:'http://127.0.0.1:4179'},data:{sendReadReceipts:false,sendPlayedReceipts:false,downloadDirectMedia:true,downloadGroupMedia:false}});
  await expect(direct).toBeChecked();await expect(group).not.toBeChecked();
  await direct.click();await expect(direct).not.toBeChecked();await group.click();await expect(group).toBeChecked();
  const saved=await (await page.request.get('/api/preferences')).json();expect(saved).toMatchObject({downloadDirectMedia:false,downloadGroupMedia:true,sendReadReceipts:false,sendPlayedReceipts:false});
  await dialog.getByRole('button',{name:'Fechar configurações'}).click();await page.reload();await page.getByRole('button',{name:'Configurações',exact:true}).click();
  await expect(direct).not.toBeChecked();await expect(group).toBeChecked();
  await context.setOffline(true);await expect(direct).toBeDisabled();await expect(group).toBeDisabled();await context.setOffline(false);
  await dialog.getByRole('button',{name:'Fechar configurações'}).click();
  await page.route('**/media-archive',route=>route.fulfill({json:{stored:12,bytes:1048576,pending:2,running:0,unavailable:1,storageFull:true,retrying:2}}));
  await page.getByRole('button',{name:'Configurações',exact:true}).click();
  await expect(dialog.getByText(/Sem espaço para guardar novas mídias/)).toBeVisible();
  await expect(dialog.getByText(/12 originais guardados/)).toBeVisible();
  await dialog.locator('#media-settings-title').scrollIntoViewIfNeeded();
  await page.screenshot({path:'test-results/media-archive-settings.png'});
  // Restore defaults for the remaining browser scenarios.
  await page.request.post('/api/preferences',{headers:{origin:'http://127.0.0.1:4179'},data:{sendReadReceipts:false,sendPlayedReceipts:false,downloadDirectMedia:true,downloadGroupMedia:false}});
});
