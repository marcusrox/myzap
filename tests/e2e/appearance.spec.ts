import { test, expect } from '@playwright/test';

test('compact inbox and per-user appearance persist across reload and login', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'light' });
  await page.goto('/');
  async function login() {
    await page.getByLabel('Email', { exact: true }).fill('inbox@example.test');
    await page.getByLabel('Senha', { exact: true }).fill('synthetic inbox password');
    await page.getByRole('button', { name: 'Entrar', exact: true }).click();
    await expect(page.getByRole('button', { name: /Grupo sintético/ })).toBeVisible();
  }
  await login();
  await expect(page.getByText('Carregando conversas…', { exact: true })).toHaveCount(0);
  const firstChat = page.locator('.conversation').first();
  expect((await firstChat.boundingBox())!.y).toBeLessThan(125);
  expect((await firstChat.boundingBox())!.height).toBeLessThanOrEqual(72);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.screenshot({ path: 'test-results/appearance-mobile-light.png' });
  await page.getByRole('button', { name: 'Configurações', exact: true }).click();
  const settings = page.getByRole('dialog', { name: 'Configurações', exact: true });
  await settings.getByRole('radio', { name: 'Escuro', exact: true }).check();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await page.screenshot({ path: 'test-results/appearance-settings-dark.png' });
  await page.keyboard.press('Escape');
  await expect(page.getByRole('button', { name: 'Configurações', exact: true })).toBeFocused();
  await page.reload();
  await expect(firstChat).toBeVisible();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await expect(page.getByText('Carregando conversas…', { exact: true })).toHaveCount(0);
  await page.screenshot({ path: 'test-results/appearance-mobile-dark.png' });
  await page.getByRole('button', { name: /Grupo sintético/ }).click();
  await expect(page.getByText('Texto sintético no grupo', { exact: true })).toBeVisible();
  const messages = await page.locator('.messages').boundingBox();
  expect(messages!.height).toBeGreaterThan(450);
  await page.screenshot({ path: 'test-results/appearance-chat-dark.png' });
  await page.getByRole('button', { name: 'Voltar', exact: true }).click();
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.screenshot({ path: 'test-results/appearance-desktop-dark.png' });
  await page.getByRole('button', { name: 'Configurações', exact: true }).click();
  await page.getByRole('dialog', { name: 'Configurações', exact: true }).getByRole('button', { name: 'Sair', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Entre no MyZap' })).toBeVisible();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  await login();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await page.getByRole('button', { name: 'Configurações', exact: true }).click();
  await settings.getByRole('radio', { name: 'Claro', exact: true }).check();
  await page.getByRole('button', { name: 'Fechar configurações' }).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  await page.screenshot({ path: 'test-results/appearance-desktop-light.png' });
  await page.reload();
  await expect(firstChat).toBeVisible();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  for (const width of [320, 760, 800]) {
    await page.setViewportSize({ width, height: 640 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await page.getByRole('button', { name: 'Configurações', exact: true }).click();
    await expect(settings.getByRole('radio', { name: 'Escuro', exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'Fechar configurações' }).click();
  }
  // Exercise the footer when another conversation page is available.
  await page.route(/\/api\/accounts\/[^/]+\/conversations(?:\?.*)?$/, async route => {
    const url = new URL(route.request().url());
    const nextPage = url.searchParams.has('cursor');
    url.search = '';
    const response = await route.fetch({ url: url.toString() });
    const data = await response.json();
    const items = [...data.items, ...Array.from({ length: Math.max(0, 30 - data.items.length) }, (_, i) => ({ ...data.items[0], id: `appearance-${i}`, name: `Conversa de exemplo ${i + 1}` }))];
    await route.fulfill({ response, json: { ...data, items: nextPage ? [] : items, nextCursor: nextPage ? null : 'appearance-next' } });
  });
  await page.setViewportSize({ width: 320, height: 640 });
  await page.reload();
  const caption = page.locator('.history-caption');
  const sync = page.getByRole('button', { name: 'Atualizar histórico', exact: true });
  await expect(page.getByRole('button', { name: 'Mais conversas', exact: true })).toHaveCount(0);
  await expect(caption).toBeVisible();
  const captionBox = (await caption.boundingBox())!, syncBox = (await sync.boundingBox())!;
  expect(Math.abs(captionBox.y + captionBox.height / 2 - syncBox.y - syncBox.height / 2)).toBeLessThan(2);
  expect(captionBox.x + captionBox.width).toBeLessThan(syncBox.x);
  expect(syncBox.x + syncBox.width).toBeLessThanOrEqual(320);
  await page.screenshot({ path: 'test-results/appearance-footer-small-light.png' });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole('button', { name: 'Configurações', exact: true }).click();
  await settings.getByRole('radio', { name: 'Escuro', exact: true }).check();
  await page.getByRole('button', { name: 'Fechar configurações' }).click();
  await page.screenshot({ path: 'test-results/appearance-footer-dark.png' });
  await page.getByRole('navigation', { name: 'Lista de conversas' }).evaluate(el => { el.scrollTop = el.scrollHeight; });
  await expect(page.locator('.conversation-pagination')).toHaveCount(0);
  await expect(sync).toBeVisible();
});
