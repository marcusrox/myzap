import { test, expect } from '@playwright/test';
import { readFile } from 'node:fs/promises';
test('invitation, registration, login, empty account list and logout on mobile', async ({ page }) => {
  await page.route('**/*', route => {
    const url = new URL(route.request().url());
    return url.hostname === '127.0.0.1' ? route.continue() : route.abort();
  });
  const { token } = JSON.parse(await readFile('test-results/e2e-invite.json', 'utf8'));
  await page.goto('/#invite=' + token);
  await expect(page).toHaveURL('/');
  await expect(page.getByRole('heading', { name: 'Crie sua senha' })).toBeVisible();
  await page.getByLabel('Senha', { exact: true }).fill('my browser password 123');
  await page.getByRole('button', { name: 'Criar cadastro' }).click();
  await expect(page.getByRole('status')).toContainText('Cadastro concluído');
  await page.getByLabel('Email', { exact: true }).fill('browser@example.test');
  await page.getByLabel('Senha', { exact: true }).fill('my browser password 123');
  await page.getByRole('button', { name: 'Entrar', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Suas conversas começam aqui' })).toBeVisible();
  await page.getByRole('button', { name: 'Configurações', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Nenhuma conta vinculada' })).toBeVisible();
  await page.getByRole('button', { name: 'Fechar configurações' }).click();
  await page.screenshot({ path: 'test-results/stage1-mobile.png', fullPage: true });
  await page.reload(); await expect(page.getByRole('heading', { name: 'Suas conversas começam aqui' })).toBeVisible();
  await page.getByRole('button', { name: 'Configurações', exact: true }).click();
  await page.getByRole('dialog', { name: 'Configurações', exact: true }).getByRole('button', { name: 'Sair', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Entre no MyZap' })).toBeVisible();
  await expect.poll(() => page.evaluate(() => ({ local: localStorage.length, session: sessionStorage.length, cookie: document.cookie }))).toEqual({ local: 0, session: 0, cookie: '' });
  await page.reload(); await expect(page.getByRole('heading', { name: 'Entre no MyZap' })).toBeVisible();
});
