import { chromium } from '@playwright/test';
import { writeFile } from 'node:fs/promises';

// Keep the monogram large while fitting the central safe area of maskable icons.
const browser = await chromium.launch();
try {
  const page = await browser.newPage({ viewport: { width: 512, height: 512 }, deviceScaleFactor: 1 });
  const bounds = await page.evaluate(() => {
    const context = document.createElement('canvas').getContext('2d');
    context.font = '700 220px Arial';
    const m = context.measureText('mz');
    return { left: m.actualBoundingBoxLeft, right: m.actualBoundingBoxRight, ascent: m.actualBoundingBoxAscent, descent: m.actualBoundingBoxDescent };
  });
  const scale = Math.min(368 / (bounds.left + bounds.right), 280 / (bounds.ascent + bounds.descent));
  const x = 256 - (bounds.right - bounds.left) * scale / 2;
  const y = 256 + (bounds.ascent - bounds.descent) * scale / 2;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512"><rect width="512" height="512" fill="#073c36"/><g transform="translate(${x} ${y}) scale(${scale})"><text font-family="Arial,Helvetica,sans-serif" font-size="220" font-weight="700" fill="#fff">m<tspan fill="#b7f39d">z</tspan></text></g></svg>\n`;
  const directory = new URL('../apps/web/public/', import.meta.url);
  await writeFile(new URL('icon.svg', directory), svg);
  for (const [file, size] of [['icon-192.png', 192], ['icon-512.png', 512]]) {
    await page.setViewportSize({ width: size, height: size });
    await page.setContent(`<style>html,body{margin:0;width:100%;height:100%}svg{display:block;width:100%;height:100%}</style>${svg}`);
    await page.screenshot({ path: new URL(file, directory).pathname.replace(/^\/(\w:)/, '$1') });
  }
} finally {
  await browser.close();
}
