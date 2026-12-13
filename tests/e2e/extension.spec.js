import { test, expect, chromium } from '@playwright/test';
import { cp, mkdtemp, readFile, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { startDocsServer } from './fixtures/server.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

let context;
let sw;
let extId;
let server;
let extDir;

// The real extension asks for host permission per site at runtime (permission prompt).
// Prompts cannot be clicked in automation, so the test copy pre-grants 127.0.0.1.
test.beforeAll(async () => {
  server = await startDocsServer();
  extDir = await mkdtemp(path.join(tmpdir(), 'drt-ext-'));
  await cp(path.join(root, 'extension'), extDir, { recursive: true });
  const manifestPath = path.join(extDir, 'manifest.json');
  const manifest = JSON.parse(await readFile(manifestPath, 'utf8'));
  manifest.host_permissions = ['http://127.0.0.1/*'];
  await writeFile(manifestPath, JSON.stringify(manifest, null, 2));

  context = await chromium.launchPersistentContext('', {
    channel: 'chromium',
    args: [`--disable-extensions-except=${extDir}`, `--load-extension=${extDir}`],
  });
  sw = context.serviceWorkers()[0] ?? (await context.waitForEvent('serviceworker'));
  extId = new URL(sw.url()).host;
});

test.afterAll(async () => {
  await context?.close();
  server?.close();
  if (extDir) await rm(extDir, { recursive: true, force: true });
});

const badge = (tabId) => sw.evaluate((id) => chrome.action.getBadgeText({ tabId: id }), tabId);

async function tabIdFor(url) {
  return sw.evaluate(async (u) => (await chrome.tabs.query({})).find((t) => t.url?.startsWith(u))?.id, url);
}

test('untracked site offers to track it', async () => {
  const docs = await context.newPage();
  await docs.goto(`${server.origin}/docs/start/`);
  const tabId = await tabIdFor(`${server.origin}/docs/start/`);
  const panel = await context.newPage();
  await panel.goto(`chrome-extension://${extId}/src/sidepanel/sidepanel.html?tabId=${tabId}`);
  await expect(panel.locator('#status-text')).toHaveText('This site is not tracked');
  await expect(panel.getByRole('button', { name: 'Track this site' })).toBeVisible();
  await docs.close();
  await panel.close();
});

test('mark as read, detect changes and show the diff', async () => {
  await sw.evaluate((origin) => chrome.storage.local.set({ sites: { [origin]: { addedAt: Date.now() } } }), server.origin);
  server.state.version = 1;

  const url = `${server.origin}/docs/start/`;
  const docs = await context.newPage();
  await docs.goto(url);
  const tabId = await tabIdFor(url);
  const panel = await context.newPage();
  await panel.goto(`chrome-extension://${extId}/src/sidepanel/sidepanel.html?tabId=${tabId}`);

  // 1. Unread page.
  await expect(panel.locator('#status-text')).toHaveText('Not read yet');
  await panel.getByRole('button', { name: 'Mark as read' }).click();

  // 2. Read, snapshot saved, listed for the site, badge set.
  await expect(panel.locator('#status-text')).toHaveText('Read · no changes');
  await expect(panel.locator('#pages li')).toHaveCount(1);
  await expect(panel.locator('#pages li a')).toHaveText('Getting started · Example Docs');
  await expect.poll(() => badge(tabId)).toBe('✓');

  // Hash and query variants of the URL count as the same page.
  await docs.goto(`${url}?utm_source=test#install`);
  await expect.poll(() => badge(tabId)).toBe('✓');

  // 3. The docs change: the background check flags it on the next visit.
  server.state.version = 2;
  await docs.reload();
  await expect.poll(() => badge(tabId)).toBe('!');

  await panel.reload();
  await expect(panel.locator('#status-text')).toHaveText('Changed since your last read');
  await expect(panel.locator('#diff-summary')).toHaveText('2 new blocks · 1 modified · 1 removed');
  await expect(panel.locator('.blk.add')).toContainText(['Rate limits', 'Requests are limited to 100 per minute per API key.']);
  await expect(panel.locator('.blk.mod ins')).toHaveText('pnpm add');
  await expect(panel.locator('.blk.mod del')).toHaveText('npm install');
  await expect(panel.locator('.blk.del')).toContainText('Legacy callbacks are still supported.');
  await expect(panel.locator('#pages li .dot.changed')).toHaveCount(1);

  // Optional README screenshot: SCREENSHOT=1 npx playwright test
  if (process.env.SCREENSHOT) {
    await panel.setViewportSize({ width: 380, height: 720 });
    await panel.screenshot({ path: path.join(root, 'docs/sidepanel-changes.png') });
  }

  // Navigation, header and footer text is not part of the snapshot.
  const rec = await sw.evaluate(async (k) => (await chrome.storage.local.get(`page:${k}`))[`page:${k}`], url.replace(/\/$/, ''));
  const texts = rec.blocks.map((b) => b.x).join('\n');
  expect(texts).not.toContain('Copyright');
  expect(texts).not.toContain('Home');

  // 4. Accept the changes.
  await panel.getByRole('button', { name: 'Mark changes as read' }).click();
  await expect(panel.locator('#status-text')).toHaveText('Read · no changes');
  await expect(panel.locator('#diff-section')).toBeHidden();
  await expect.poll(() => badge(tabId)).toBe('✓');
  await expect(panel.locator('#status-detail')).toContainText('read 2 times');

  // 5. Forget the page.
  await panel.getByRole('button', { name: 'Forget this page' }).click();
  await expect(panel.locator('#status-text')).toHaveText('Not read yet');
  await expect(panel.locator('#site-section')).toBeHidden();
  await docs.close();
  await panel.close();
});

test('marks read and changed pages in the site sidebar', async () => {
  await sw.evaluate((origin) => chrome.storage.local.set({ sites: { [origin]: { addedAt: Date.now() } } }), server.origin);
  server.state.version = 1;
  const status = (page, sel) => page.locator(sel).getAttribute('data-drt-status');

  // Read the start page.
  const start = `${server.origin}/docs/start/`;
  const docs = await context.newPage();
  await docs.goto(start);
  const tabId = await tabIdFor(start);
  const panel = await context.newPage();
  await panel.goto(`chrome-extension://${extId}/src/sidepanel/sidepanel.html?tabId=${tabId}`);
  await panel.getByRole('button', { name: 'Mark as read' }).click();
  await expect(panel.locator('#status-text')).toHaveText('Read · no changes');

  // The open page updates right away; unread pages and in-page anchors are not marked.
  await expect.poll(() => status(docs, '#side-start')).toBe('read');
  expect(await status(docs, '#side-api')).toBeNull();
  expect(await status(docs, '#toc-install')).toBeNull();
  const after = await docs.locator('#side-start').evaluate((a) => getComputedStyle(a, '::after').content);
  expect(after).toBe('"✓"');

  // Another page of the site shows the mark, also on links the site renders later.
  await docs.goto(`${server.origin}/docs/api/`);
  await expect.poll(() => status(docs, '#side-start')).toBe('read');
  await docs.evaluate(() => {
    const a = Object.assign(document.createElement('a'), { id: 'late', href: '/docs/start' });
    document.querySelector('aside ul').append(a);
  });
  await expect.poll(() => status(docs, '#late')).toBe('read');

  // The start page changes: the sidebar shows it as changed.
  server.state.version = 2;
  await docs.goto(start);
  await expect.poll(() => badge(tabId)).toBe('!');
  await docs.goto(`${server.origin}/docs/api/`);
  await expect.poll(() => status(docs, '#side-start')).toBe('changed');

  // The setting turns the marks off and on again.
  await panel.reload();
  await panel.getByLabel("Mark read pages in the site's menu").uncheck();
  await expect.poll(() => status(docs, '#side-start')).toBeNull();
  await panel.getByLabel("Mark read pages in the site's menu").check();
  await expect.poll(() => status(docs, '#side-start')).toBe('changed');

  if (process.env.SCREENSHOT) {
    await docs.goto(start);
    await expect.poll(() => status(docs, '#side-start')).toBe('changed');
    await docs.setViewportSize({ width: 640, height: 260 });
    await docs.screenshot({ path: path.join(root, 'docs/sidebar-marks.png') });
  }
  await docs.close();
  await panel.close();
});
