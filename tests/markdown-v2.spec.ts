import { test, expect } from '@playwright/test';
import { pathToFileURL } from 'url';
import { resolve } from 'path';

// Markdown Studio v2: diagrams, contents, zoom, PDF images, and the linked file (File System Access).
// The file picker is stubbed with a file in the browser's private storage (OPFS), which supports the same handle API.
const DOC = [
  '# Linked doc', '', '## Flow', '', '```mermaid', 'flowchart LR', '  A["Customer ticket<br/>in their repo"] --> B[status-sync]', '  B --> C[Our ticket]', '```', '',
  '## Second', '', '```mermaid', 'sequenceDiagram', '  A->>B: hi', '```', '', '### Notes', '', 'Plain text.', '',
].join('\r\n');  // CRLF on purpose: saving must keep it

async function open(page) {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/markdown-studio-v2.html');
  await page.evaluate(async (doc) => {
    localStorage.clear();
    const dir = await navigator.storage.getDirectory();
    const h = await dir.getFileHandle('linked.md', { create: true });
    const w = await h.createWritable(); await w.write(doc); await w.close();
    (window as any).__h = h;
    (window as any).showOpenFilePicker = async () => [h];
  }, DOC);
  await page.click('#openBtn');
  await expect(page.locator('#fname')).toHaveText('linked.md');
  await expect(page.locator('#out .mermaid svg')).toHaveCount(2);
}
const disk = (page) => page.evaluate(async () => (await (window as any).__h.getFile()).text());
const writeDisk = (page, text) => page.evaluate(async (t) => {
  await new Promise((r) => setTimeout(r, 20));  // lastModified has ms resolution
  const w = await (window as any).__h.createWritable(); await w.write(t); await w.close();
}, text);

test('opens a linked file with diagrams and contents', async ({ page }) => {
  await open(page);
  await expect(page.locator('#fstate')).toHaveText('· linked to the file');
  await expect(page.locator('#toc a')).toHaveText(['Linked doc', 'Flow', 'Second', 'Notes']);
  await expect(page.locator('#out .mermaid .err')).toHaveCount(0);
  await expect(page.locator('#out .mermaid svg').first()).toContainText('in their repo');  // <br/> became a line, not literal text
});

test('Ctrl+S writes back to the same file and keeps CRLF', async ({ page }) => {
  await open(page);
  await page.locator('#ed').click();
  await page.keyboard.press('Control+End');
  await page.keyboard.type('Added here.');
  await expect(page.locator('#fstate')).toHaveText('· unsaved');
  await page.keyboard.press('Control+s');
  await expect(page.locator('#fstate')).toHaveText('· linked to the file');
  const t = await disk(page);
  expect(t).toContain('Added here.');
  expect(t).toContain('# Linked doc\r\n');
  expect(t.replace(/\r\n/g, '')).not.toContain('\n');
});

test('a change made by another app loads when the editor is clean', async ({ page }) => {
  await open(page);
  await writeDisk(page, DOC + '\r\nFrom another app.\r\n');
  await expect(page.locator('#out')).toContainText('From another app.', { timeout: 4000 });
  await expect(page.locator('#fstate')).toHaveText('· linked to the file');
});

test('unsaved edits survive an outside change, and Save asks before overwriting', async ({ page }) => {
  await open(page);
  await page.locator('#ed').click();
  await page.keyboard.press('Control+End');
  await page.keyboard.type('Mine.');
  await writeDisk(page, 'Theirs.');
  await page.waitForTimeout(1600);
  await expect(page.locator('#ed')).toHaveValue(/Mine\.$/);
  page.once('dialog', (d) => d.dismiss());
  await page.keyboard.press('Control+s');
  await page.waitForTimeout(300);
  expect(await disk(page)).toBe('Theirs.');
  page.once('dialog', (d) => d.accept());
  await page.keyboard.press('Control+s');
  await expect.poll(() => disk(page)).toContain('Mine.');
});

test('click a diagram for full screen, Esc closes', async ({ page }) => {
  await open(page);
  await page.locator('#out .mermaid svg').first().click();
  await expect(page.locator('#zoom')).toBeVisible();
  await page.mouse.wheel(0, -300);
  await page.keyboard.press('Escape');
  await expect(page.locator('#zoom')).toBeHidden();
});

test('Contents button hides and shows the sidebar', async ({ page }) => {
  await open(page);
  await expect(page.locator('#toc')).toBeVisible();
  await page.click('#tocBtn');
  await expect(page.locator('#toc')).toBeHidden();
  await page.click('#tocBtn');
  await expect(page.locator('#toc')).toBeVisible();
});

test('the PDF has the diagrams as images', async ({ page }) => {
  await open(page);
  await page.click('#pdfBtn');
  const [dl] = await Promise.all([page.waitForEvent('download'), page.click('#pdfGo')]);
  const buf = require('fs').readFileSync(await dl.path());
  const imgs = (buf.toString('latin1').match(/\/Subtype\s*\/Image/g) || []).length;
  expect(imgs).toBeGreaterThanOrEqual(2);
});

test('works from disk (file://)', async ({ page }) => {
  await page.goto(pathToFileURL(resolve('markdown-studio-v2.html')).href);
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  await expect(page.locator('#out .mermaid svg')).toHaveCount(1);
});
