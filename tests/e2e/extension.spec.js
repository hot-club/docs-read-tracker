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

  // BROWSER_PATH runs the suite in another Chromium-based browser (e.g. Brave).
  const browser = process.env.BROWSER_PATH ? { executablePath: process.env.BROWSER_PATH } : { channel: 'chromium' };
  context = await chromium.launchPersistentContext('', {
    ...browser,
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
  await expect(docs.locator('#side-start > .drt-mark')).toBeVisible();
  await expect(docs.locator('#side-start > .drt-mark')).toHaveText('✓');
  // Screen readers get a word, not just a glyph.
  await expect(docs.locator('#side-start > .drt-mark')).toHaveAttribute('aria-label', 'Read');
  // On a dark theme (light link text) the marks switch to the lighter palette.
  await expect(docs.locator('#side-start > .drt-mark')).not.toHaveAttribute('data-dark', '');
  await docs.addStyleTag({ content: '.sidebar a { color: #e6edf3 !important; }' });
  await expect(docs.locator('#side-start > .drt-mark')).toHaveAttribute('data-dark', '');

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

  // The setting (on the Settings page) turns the marks off and on again.
  const options = await context.newPage();
  await options.goto(`chrome-extension://${extId}/src/options/options.html`);
  await options.getByRole('checkbox', { name: "Marks in the site's menu" }).uncheck();
  await expect.poll(() => status(docs, '#side-start')).toBeNull();
  await options.getByRole('checkbox', { name: "Marks in the site's menu" }).check();
  await expect.poll(() => status(docs, '#side-start')).toBe('changed');
  await options.close();

  if (process.env.SCREENSHOT) {
    await docs.goto(start);
    await expect.poll(() => status(docs, '#side-start')).toBe('changed');
    await docs.setViewportSize({ width: 640, height: 260 });
    await docs.screenshot({ path: path.join(root, 'docs/sidebar-marks.png') });
  }
  await docs.close();
  await panel.close();
});

test('highlights are saved, restored on the next visit and listed in the side panel', async () => {
  await sw.evaluate((origin) => chrome.storage.local.clear().then(() =>
    chrome.storage.local.set({ sites: { [origin]: { addedAt: Date.now() } } })), server.origin);
  server.state.version = 1;
  const start = `${server.origin}/docs/start/`;
  const docs = await context.newPage();
  await docs.goto(start);
  const tabId = await tabIdFor(start);
  const panel = await context.newPage();
  await panel.goto(`chrome-extension://${extId}/src/sidepanel/sidepanel.html?tabId=${tabId}`);
  await panel.getByRole('button', { name: 'Mark as read' }).click();
  await expect(panel.locator('#status-text')).toHaveText('Read · no changes');

  // Select part of a paragraph (across whitespace the page's HTML may contain).
  const select = (selector, from, to) => docs.evaluate(([s, a, b]) => {
    const node = document.querySelector(s).firstChild;
    const i = node.data.indexOf(a);
    const range = new Range();
    range.setStart(node, i);
    range.setEnd(node, node.data.indexOf(b) + b.length);
    getSelection().removeAllRanges();
    getSelection().addRange(range);
  }, [selector, from, to]);
  // Painted ranges, read from the page's own world: proves the highlight is visible to the page.
  const painted = () => docs.evaluate(() => [...(CSS.highlights.get('drt-highlight') ?? [])].map((r) => r.toString()));

  // Nothing selected: the panel asks for a selection.
  await docs.evaluate(() => getSelection().removeAllRanges());
  await panel.getByRole('button', { name: 'Highlight selection' }).click();
  await expect(panel.locator('#hl-hint')).toHaveText('Select some text on the page first.');

  await select('article > p', 'install the Example SDK', 'first request');
  await panel.getByRole('button', { name: 'Highlight selection' }).click();
  await expect(panel.locator('#hls .hl q')).toHaveText(['install the Example SDK and make your first request']);
  await expect.poll(painted).toEqual(['install the Example SDK and make your first request']);

  await select('article > p:last-of-type', 'Legacy', 'supported.');
  await panel.getByRole('button', { name: 'Highlight selection' }).click();
  await expect(panel.locator('#hl-heading')).toHaveText('Highlights (2)');

  // The page's DOM is untouched, so the page still counts as read with no changes.
  await docs.reload();
  await expect.poll(painted).toHaveLength(2);
  await expect.poll(() => badge(tabId)).toBe('✓');

  if (process.env.SCREENSHOT) {
    await docs.setViewportSize({ width: 640, height: 300 });
    await docs.screenshot({ path: path.join(root, 'docs/page-highlights.png') });
  }

  // The docs change and one highlighted sentence is removed: it is kept but flagged.
  server.state.version = 2;
  await docs.reload();
  await expect.poll(painted).toEqual(['install the Example SDK and make your first request']);
  await panel.reload();
  await expect(panel.locator('#hls .hl.missing q')).toHaveText('Legacy callbacks are still supported.');
  await expect(panel.locator('#hls .hl.missing')).toContainText('Not found on the current page');
  await expect(panel.locator('#hls .hl').first()).toContainText('first request');

  // Go to scrolls to it and flashes it.
  await panel.locator('#hls .hl').first().getByRole('button', { name: 'Go to' }).click();
  await expect.poll(() => docs.evaluate(() => CSS.highlights.has('drt-highlight-focus'))).toBe(true);

  // Delete.
  await panel.locator('#hls .hl.missing').getByRole('button', { name: 'Delete' }).click();
  await expect(panel.locator('#hls .hl')).toHaveCount(1);

  // From another page, the highlight is listed under "other pages" and links back to it.
  await docs.goto(`${server.origin}/docs/api/`);
  await panel.reload();
  await expect(panel.locator('#hl-heading')).toHaveText('Highlights');
  await expect(panel.locator('#hl-other-heading')).toHaveText('Highlights on other pages of this site (1)');
  await expect.poll(painted).toEqual([]);
  await panel.locator('#hl-other summary').click();
  await panel.locator('#hl-other').getByRole('button', { name: 'Go to' }).click();
  await expect(docs).toHaveURL(/\/docs\/start\/?$/);
  await expect.poll(painted).toEqual(['install the Example SDK and make your first request']);

  // Highlights live with the page's site: shortcut and right-click menu are registered.
  const cmds = await sw.evaluate(() => chrome.commands.getAll());
  expect(cmds.find((c) => c.name === 'highlight-selection')?.description).toBe('Highlight the selected text');

  await docs.close();
  await panel.close();
});

test('notes on highlights and links to Obsidian notes', async () => {
  await sw.evaluate((origin) => chrome.storage.local.clear().then(() =>
    chrome.storage.local.set({ sites: { [origin]: { addedAt: Date.now() } } })), server.origin);
  server.state.version = 1;
  const start = `${server.origin}/docs/start/`;
  const docs = await context.newPage();
  await docs.goto(start);
  const tabId = await tabIdFor(start);
  const panel = await context.newPage();
  await panel.goto(`chrome-extension://${extId}/src/sidepanel/sidepanel.html?tabId=${tabId}`);
  await expect(panel.locator('#status-text')).toHaveText('Not read yet');
  const select = (selector, a, b) => docs.evaluate(([s, x, y]) => {
    const node = document.querySelector(s).firstChild;
    const range = new Range();
    range.setStart(node, node.data.indexOf(x));
    range.setEnd(node, node.data.indexOf(y) + y.length);
    getSelection().removeAllRanges();
    getSelection().addRange(range);
  }, [selector, a, b]);
  const painted = (name) => docs.evaluate((n) => [...(CSS.highlights.get(n) ?? [])].map((r) => r.toString()), name);
  const stored = () => sw.evaluate(async ([o, k]) => (await chrome.storage.local.get(`hl:${o}`))[`hl:${o}`]?.[k]?.items ?? [],
    [server.origin, start.replace(/\/$/, '')]);

  await select('article > p', 'install the Example SDK', 'first request');
  await panel.getByRole('button', { name: 'Highlight selection' }).click();
  const item = panel.locator('#hls .hl').first();
  await expect(item).not.toHaveClass(/noted/);
  await expect.poll(() => painted('drt-highlight')).toHaveLength(1);

  // Add a note: it saves as you type, and the highlight turns to the "noted" tone.
  await item.getByRole('button', { name: 'Add note' }).click();
  const area = item.getByRole('textbox', { name: /^Note on “install the Example SDK/ });
  await expect(area).toBeFocused();
  await area.fill('Needs an API key first.\nSee **Auth**.');
  await expect(item.getByRole('status')).toHaveText('Saved');
  await expect.poll(async () => (await stored())[0]?.note).toBe('Needs an API key first.\nSee **Auth**.');
  await expect.poll(() => painted('drt-highlight-noted')).toEqual(['install the Example SDK and make your first request']);
  await expect.poll(() => painted('drt-highlight')).toEqual([]);
  await item.getByRole('button', { name: 'Done' }).click();
  await expect(item.locator('.hl-note')).toHaveText('Needs an API key first.\nSee **Auth**.');
  await expect(item).toHaveClass(/noted/);
  await expect(item.locator('.noted-mark')).toHaveText('📝');
  await expect(item.getByRole('button', { name: 'Edit note' })).toBeVisible();

  // Link a note with a copied obsidian:// URL.
  await item.getByRole('button', { name: 'Link Obsidian note' }).click();
  const linkBox = item.getByRole('textbox', { name: /^Link an Obsidian note to/ });
  await linkBox.fill('https://example.com/not-obsidian');
  await item.getByRole('button', { name: 'Add link' }).click();
  await expect(item.getByRole('alert')).toContainText('Paste an obsidian:// link');
  await linkBox.fill('obsidian://open?vault=ai-brain&file=Docs%2FExample%2FAPI%20keys');
  await linkBox.press('Enter');
  const link = item.getByRole('link', { name: 'API keys' });
  await expect(link).toHaveAttribute('href', 'obsidian://open?vault=ai-brain&file=Docs%2FExample%2FAPI%20keys');

  // A [[wikilink]] needs the vault's name, set in Settings.
  await item.getByRole('button', { name: 'Link Obsidian note' }).click();
  await linkBox.fill('[[Example/Quickstart notes]]');
  await linkBox.press('Enter');
  await expect(item.getByRole('alert')).toContainText("set your vault's name in");
  const [options] = await Promise.all([context.waitForEvent('page'), item.getByRole('alert').getByRole('button', { name: 'Settings' }).click()]);
  await options.getByRole('textbox', { name: 'Vault name' }).fill('ai brain');
  await expect(options.locator('#vault-saved')).toHaveText('Vault name saved');
  // The panel re-renders on the settings change and keeps the link box open.
  await linkBox.fill('[[Example/Quickstart notes]]');
  await linkBox.press('Enter');
  await expect(item.getByRole('link', { name: 'Quickstart notes' }))
    .toHaveAttribute('href', 'obsidian://open?vault=ai%20brain&file=Example%2FQuickstart%20notes');
  await expect(item.locator('.ob-link')).toHaveCount(2);

  if (process.env.SCREENSHOT) {
    await panel.setViewportSize({ width: 380, height: 640 });
    await panel.locator('#hl-section').screenshot({ path: path.join(root, 'docs/sidepanel-notes.png') });
  }

  // Remove a link; remove the note: with neither, the highlight goes back to yellow.
  await item.getByRole('button', { name: 'Remove link to API keys' }).click();
  await expect(item.locator('.ob-link')).toHaveCount(1);
  await item.getByRole('button', { name: 'Remove link to Quickstart notes' }).click();
  await expect(item.locator('.ob-link')).toHaveCount(0);
  await item.locator('.hl-note').click();
  await area.fill('');
  await area.press('Escape');
  await expect(item).not.toHaveClass(/noted/);
  await expect.poll(async () => (await stored())[0]).not.toHaveProperty('note');
  await expect.poll(() => painted('drt-highlight')).toHaveLength(1);

  // Right-click › Highlight and add a note: the panel opens that highlight's note editor.
  await select('article > p:last-of-type', 'Legacy', 'supported.');
  const res = await sw.evaluate(async (id) => globalThis.__drtTest.highlightWithNote(await chrome.tabs.get(id)), tabId);
  expect(res.ok).toBe(true);
  const second = panel.locator(`#hls .hl[data-id="${res.id}"]`);
  await expect(second.getByRole('textbox', { name: /^Note on “Legacy callbacks/ })).toBeFocused();
  await second.getByRole('textbox').fill('Migrate before v3.');
  await second.getByRole('button', { name: 'Done' }).click();
  await expect(second.locator('.hl-note')).toHaveText('Migrate before v3.');
  expect(await sw.evaluate(() => chrome.storage.session.get('pendingNote'))).toEqual({});

  // From another page the note and links are shown read-only.
  await docs.goto(`${server.origin}/docs/api/`);
  await panel.reload();
  await panel.locator('#hl-other summary').click();
  await expect(panel.locator('#hl-other .hl-note')).toHaveText('Migrate before v3.');
  await expect(panel.locator('#hl-other').getByRole('button', { name: 'Edit note' })).toHaveCount(0);
  await docs.goto(start);
  await panel.reload();

  // Features off in Settings hide the UI but keep the data.
  const feature = (name) => options.getByRole('checkbox', { name, exact: true });
  await feature('Notes on highlights').uncheck();
  await expect(panel.locator('#hls .hl-note')).toHaveCount(0);
  await expect(panel.getByRole('button', { name: /Add note|Edit note/ })).toHaveCount(0);
  await expect.poll(() => painted('drt-highlight-noted')).toEqual([]);
  await feature('Links to Obsidian notes').uncheck();
  await expect(panel.getByRole('button', { name: 'Link Obsidian note' })).toHaveCount(0);
  await expect(options.locator('#vault-section')).toBeHidden();
  await feature('Notes on highlights').check();
  await feature('Links to Obsidian notes').check();
  await expect(panel.locator('#hls .hl-note')).toHaveText(['Migrate before v3.']);
  await expect(options.getByRole('textbox', { name: 'Vault name' })).toHaveValue('ai brain');

  await options.close();
  await docs.close();
  await panel.close();
});

test('dismiss a page as not interesting, and undo it', async () => {
  await sw.evaluate((origin) => chrome.storage.local.clear().then(() =>
    chrome.storage.local.set({ sites: { [origin]: { addedAt: Date.now() } } })), server.origin);
  server.state.version = 1;
  const status = (page, sel) => page.locator(sel).getAttribute('data-drt-status');

  const api = `${server.origin}/docs/api/`;
  const docs = await context.newPage();
  await docs.goto(api);
  const tabId = await tabIdFor(api);
  const panel = await context.newPage();
  await panel.goto(`chrome-extension://${extId}/src/sidepanel/sidepanel.html?tabId=${tabId}`);

  await expect(panel.locator('#status-text')).toHaveText('Not read yet');
  await panel.getByRole('button', { name: 'Dismiss', exact: true }).click();
  await expect(panel.locator('#status-text')).toHaveText('Dismissed · not interested');
  await expect.poll(() => badge(tabId)).toBe('✗');
  await expect(panel.locator('#site-heading')).toHaveText('Pages on this site (1)');
  await expect(panel.locator('#site-summary')).toHaveText('0 read · 1 dismissed');
  await expect(panel.locator('#pages-dismissed li.dismissed .dot.dismissed')).toHaveCount(1);

  // The site's sidebar marks it with ✗, also after navigating to another page.
  await expect.poll(() => status(docs, '#side-api')).toBe('dismissed');
  await docs.goto(`${server.origin}/docs/start/`);
  await expect.poll(() => status(docs, '#side-api')).toBe('dismissed');
  await expect(docs.locator('#side-api > .drt-mark')).toBeVisible();
  await expect(docs.locator('#side-api > .drt-mark')).toHaveText('✗');

  // Coming back: still dismissed, and content changes are not reported.
  server.state.version = 2;
  await docs.goto(api);
  await expect.poll(() => badge(tabId)).toBe('✗');
  await panel.reload();
  await expect(panel.locator('#status-text')).toHaveText('Dismissed · not interested');
  await expect(panel.locator('#diff-section')).toBeHidden();

  // Undo: a page that was never read goes back to "Not read yet".
  await panel.getByRole('button', { name: 'Undo dismiss' }).click();
  await expect(panel.locator('#status-text')).toHaveText('Not read yet');
  await expect.poll(() => status(docs, '#side-api')).toBeNull();

  // A read page can be dismissed too; undo brings it back as read.
  await panel.getByRole('button', { name: 'Mark as read' }).click();
  await panel.getByRole('button', { name: 'Dismiss', exact: true }).click();
  await expect(panel.locator('#status-text')).toHaveText('Dismissed · not interested');
  await panel.getByRole('button', { name: 'Undo dismiss' }).click();
  await expect(panel.locator('#status-text')).toHaveText('Read · no changes');
  await expect.poll(() => status(docs, '#side-api')).toBe('read');

  await docs.close();
  await panel.close();
});

test('mark single sections of a page as read and flag the ones that change', async () => {
  await sw.evaluate((origin) => chrome.storage.local.clear().then(() =>
    chrome.storage.local.set({ sites: { [origin]: { addedAt: Date.now() } } })), server.origin);
  server.state.version = 1;
  const start = `${server.origin}/docs/start/`;
  const docs = await context.newPage();
  await docs.goto(start);
  const tabId = await tabIdFor(start);
  const panel = await context.newPage();
  await panel.goto(`chrome-extension://${extId}/src/sidepanel/sidepanel.html?tabId=${tabId}`);
  const mark = (title) => docs.locator('h2', { hasText: title }).getAttribute('data-drt-section');

  await expect(panel.locator('#sec-heading')).toHaveText('Sections (0 of 3 read)');
  await expect(panel.locator('#secs label')).toHaveText(['Introduction', 'Install', 'Usage']);

  await panel.locator('#secs label', { hasText: 'Install' }).locator('input').check();
  await panel.locator('#secs label', { hasText: 'Introduction' }).locator('input').check();
  await expect(panel.locator('#sec-heading')).toHaveText('Sections (2 of 3 read)');
  await expect.poll(() => mark('Install')).toBe('read');
  expect(await mark('Usage')).toBeNull();
  const after = await docs.locator('h2', { hasText: 'Install' }).evaluate((h) => getComputedStyle(h, '::after').content);
  expect(after).toBe('"✓ read"');
  // Marking sections does not mark the whole page as read: it is partly read.
  await expect(panel.locator('#status-text')).toHaveText('Partly read');

  // Restored on the next visit.
  await docs.reload();
  await expect.poll(() => mark('Install')).toBe('read');

  // The Install section changes: only that section is flagged.
  server.state.version = 2;
  await docs.reload();
  await expect.poll(() => mark('Install')).toBe('changed');
  await panel.reload();
  await expect(panel.locator('#sec-heading')).toHaveText('Sections (1 of 4 read · 1 changed)');
  await expect(panel.locator('#secs li.changed')).toContainText('Install');
  await expect(panel.locator('#secs li.read')).toContainText('Introduction');

  if (process.env.SCREENSHOT) {
    await panel.setViewportSize({ width: 380, height: 520 });
    await panel.screenshot({ path: path.join(root, 'docs/sidepanel-sections.png') });
  }

  // Read it again; then untick it.
  const install = panel.locator('#secs label', { hasText: 'Install' }).locator('input');
  await install.check();
  await expect.poll(() => mark('Install')).toBe('read');
  await expect(panel.locator('#sec-heading')).toHaveText('Sections (2 of 4 read)');
  await install.uncheck();
  await expect.poll(() => mark('Install')).toBeNull();

  await docs.close();
  await panel.close();
});

test('a page with sections marked is partly read until it is marked as read', async () => {
  await sw.evaluate((origin) => chrome.storage.local.clear().then(() =>
    chrome.storage.local.set({ sites: { [origin]: { addedAt: Date.now() } } })), server.origin);
  server.state.version = 1;
  const start = `${server.origin}/docs/start/`;
  const docs = await context.newPage();
  await docs.goto(start);
  const tabId = await tabIdFor(start);
  const panel = await context.newPage();
  await panel.goto(`chrome-extension://${extId}/src/sidepanel/sidepanel.html?tabId=${tabId}`);
  const sideMark = () => docs.locator('#side-start').getAttribute('data-drt-status');
  const box = (title) => panel.locator('#secs label', { hasText: title }).locator('input');

  await expect(panel.locator('#status-text')).toHaveText('Not read yet');
  await expect(panel.locator('#sec-heading')).toHaveText('Sections (0 of 3 read)');

  // Ticking one section is enough: the page becomes partly read everywhere.
  await box('Install').check();
  await expect(panel.locator('#status-text')).toHaveText('Partly read');
  await expect(panel.locator('#status-detail')).toContainText('1 of 3 sections read');
  await expect(panel.locator('#status-dot')).toHaveClass(/partial/);
  await expect.poll(() => badge(tabId)).toBe('◐');
  await expect(panel.locator('#site-heading')).toHaveText('Pages on this site (1)');
  await expect(panel.locator('#site-summary')).toHaveText('0 read · 1 partly read');
  await expect(panel.locator('#pages li .frac')).toHaveText('1/3');
  await expect.poll(sideMark).toBe('partial');
  await expect(docs.locator('#side-start > .drt-mark')).toBeVisible();
  await expect(docs.locator('#side-start > .drt-mark')).toHaveText('◐');
  // The theme's own ::after on the active item does not hide it, and the current item without a real link gets it too.
  await expect(docs.locator('#side-current > .drt-mark')).toHaveText('◐');

  await box('Usage').check();
  await expect(panel.locator('#status-detail')).toContainText('2 of 3 sections read');
  await expect(panel.locator('#pages li .frac')).toHaveText('2/3');

  // Still partly read on the next visit (badge set by the background check).
  await docs.reload();
  await expect.poll(() => badge(tabId)).toBe('◐');
  await expect.poll(sideMark).toBe('partial');

  // Unticking every section: back to not read.
  await box('Install').uncheck();
  await box('Usage').uncheck();
  await expect(panel.locator('#status-text')).toHaveText('Not read yet');
  await expect.poll(() => badge(tabId)).toBe('');
  await expect.poll(sideMark).toBeNull();
  await expect(docs.locator('.drt-mark')).toHaveCount(0);
  await expect(panel.locator('#site-section')).toBeHidden();

  // Mark as read wins over partly read; forgetting the page brings partly read back.
  await box('Install').check();
  await expect(panel.locator('#status-text')).toHaveText('Partly read');
  await panel.getByRole('button', { name: 'Mark all as read' }).click();
  await expect(panel.locator('#status-text')).toHaveText('Read · no changes');
  await expect.poll(sideMark).toBe('read');
  await panel.getByRole('button', { name: 'Forget this page' }).click();
  await expect(panel.locator('#status-text')).toHaveText('Partly read');
  await expect.poll(sideMark).toBe('partial');

  if (process.env.SCREENSHOT) {
    await panel.setViewportSize({ width: 380, height: 520 });
    await panel.screenshot({ path: path.join(root, 'docs/sidepanel-partial.png') });
    await panel.emulateMedia({ colorScheme: 'dark' });
    await panel.screenshot({ path: path.join(root, 'docs/sidepanel-partial-dark.png') });
    await panel.emulateMedia({ colorScheme: 'light' });
  }

  await docs.close();
  await panel.close();
});

test('flag pages as read later from the panel or a menu link, with a note', async () => {
  await sw.evaluate((origin) => chrome.storage.local.clear().then(() =>
    chrome.storage.local.set({ sites: { [origin]: { addedAt: Date.now() } } })), server.origin);
  server.state.version = 1;
  const start = `${server.origin}/docs/start/`;
  const docs = await context.newPage();
  await docs.goto(start);
  const tabId = await tabIdFor(start);
  const panel = await context.newPage();
  await panel.goto(`chrome-extension://${extId}/src/sidepanel/sidepanel.html?tabId=${tabId}`);
  const later = (sel) => docs.locator(`${sel} > .drt-mark[data-k="later"]`);
  const toggle = panel.locator('#later-toggle');
  const rows = panel.locator('#later li');

  // Empty list: still shown, saying how to flag pages.
  await expect(toggle).toHaveAttribute('aria-pressed', 'false');
  await expect(panel.locator('#later-section')).toBeVisible();
  await expect(panel.locator('#later-heading')).toHaveText('Read later on this site (0)');
  await expect(panel.locator('#later-help')).toContainText('No pages flagged yet');
  await expect(panel.locator('#later-help')).toContainText(/Alt\+Shift\+L|Shift\+Alt\+L/);

  // The current page, from the panel. The label stays the same; aria-pressed carries the state.
  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-pressed', 'true');
  await expect(toggle).toHaveText(/^\s*⚑\s*Read later\s*$/);
  await expect(panel.locator('#later-help')).not.toContainText('No pages flagged yet');
  await expect(panel.locator('#later-heading')).toHaveText('Read later on this site (1)');
  await expect(rows.first().locator('a')).toHaveText('Getting started · Example Docs');
  await expect(later('#side-start')).toHaveText('⚑');
  await expect(later('#side-current')).toHaveText('⚑');
  await expect(later('#side-api')).toHaveCount(0);

  // Another page, from its link in the site's menu (what the right-click item does), without opening it.
  const linkUrl = `${server.origin}/docs/api/`;
  await sw.evaluate(async ([id, u]) => globalThis.__drtTest.toggleLaterFromLink(await chrome.tabs.get(id), u), [tabId, linkUrl]);
  await expect(panel.locator('#later-heading')).toHaveText('Read later on this site (2)');
  await expect(rows.nth(1).locator('a')).toHaveText('API reference');
  await expect(later('#side-api')).toHaveText('⚑');

  // A note on why it is pending is kept.
  await rows.nth(1).locator('.note').fill('Needs a staging API key first');
  await rows.nth(1).locator('.note').press('Enter');
  await panel.reload();
  await expect(panel.locator('#later li').nth(1).locator('.note')).toHaveValue('Needs a staging API key first');

  // Independent of the read status: partly read and read later at once, status mark first.
  await panel.locator('#secs label', { hasText: 'Install' }).locator('input').check();
  await expect.poll(() => docs.locator('#side-start > .drt-mark').allTextContents()).toEqual(['◐', '⚑']);
  await expect(rows.first().locator('.dot')).toHaveClass(/partial/);

  // Long lists show the first 3 (oldest first) and a Show all button.
  const extra = ['/docs/extra-1/', '/docs/extra-2/'].map((p) => `${server.origin}${p}`);
  for (const u of extra) {
    await sw.evaluate(async ([id, x]) => globalThis.__drtTest.toggleLaterFromLink(await chrome.tabs.get(id), x), [tabId, u]);
  }
  await expect(panel.locator('#later-heading')).toHaveText('Read later on this site (4)');
  await expect(rows).toHaveCount(3);
  await panel.locator('#later-more').click();
  await expect(rows).toHaveCount(4);
  await panel.locator('#later-more').click();
  await expect(rows).toHaveCount(3);
  for (const u of extra) {
    await sw.evaluate(async ([id, x]) => globalThis.__drtTest.toggleLaterFromLink(await chrome.tabs.get(id), x), [tabId, u]);
  }
  await expect(panel.locator('#later-more')).toBeHidden();

  // The list folds, and stays folded after a reload.
  await panel.locator('#later-section > summary').click();
  await expect(rows.first()).toBeHidden();
  await expect.poll(() => panel.evaluate(() => localStorage.getItem('laterOpen'))).toBe('false');
  await panel.reload();
  await expect(panel.locator('#later li').first()).toBeHidden();
  await panel.locator('#later-section > summary').click();
  await expect(rows.first()).toBeVisible();

  // The right-click item toggles: a second time removes it.
  await sw.evaluate(async ([id, u]) => globalThis.__drtTest.toggleLaterFromLink(await chrome.tabs.get(id), u), [tabId, linkUrl]);
  await expect(panel.locator('#later-heading')).toHaveText('Read later on this site (1)');
  await expect(later('#side-api')).toHaveCount(0);

  // Still flagged on the next visit to the site.
  await docs.goto(linkUrl);
  await expect(later('#side-start')).toHaveText('⚑');
  await docs.goto(start);
  await expect(later('#side-start')).toHaveText('⚑');

  if (process.env.SCREENSHOT) {
    await sw.evaluate(async ([id, u]) => globalThis.__drtTest.toggleLaterFromLink(await chrome.tabs.get(id), u), [tabId, linkUrl]);
    await panel.reload();
    await panel.locator('#later li').nth(1).locator('.note').fill('Needs a staging API key first');
    await panel.locator('#later li').nth(1).locator('.note').press('Enter');
    await expect(panel.locator('#status-text')).toHaveText('Partly read');
    await panel.locator('#later li').nth(1).locator('.note').blur();
    await panel.setViewportSize({ width: 380, height: 640 });
    await panel.screenshot({ path: path.join(root, 'docs/sidepanel-later.png') });
    await docs.setViewportSize({ width: 480, height: 300 });
    await docs.locator('aside').screenshot({ path: path.join(root, 'docs/sidebar-later.png') });
    await sw.evaluate(async ([id, u]) => globalThis.__drtTest.toggleLaterFromLink(await chrome.tabs.get(id), u), [tabId, linkUrl]);
  }

  // Reading a flagged page keeps it in Read later, and the panel says so.
  await panel.reload();
  await panel.getByRole('button', { name: 'Mark all as read' }).click();
  await expect(panel.locator('#status-text')).toHaveText('Read · no changes');
  await expect(panel.locator('#later-hint')).toHaveText('You have read it, and it stays in Read later until you remove it.');
  await expect(later('#side-start')).toHaveText('⚑');

  // Dismissing a page takes it off the list; Undo dismiss brings it back with its note.
  await rows.first().locator('.note').fill('Set up the CI runner');
  await rows.first().locator('.note').press('Enter');
  await panel.getByRole('button', { name: 'Dismiss', exact: true }).click();
  await expect(panel.locator('#status-detail')).toContainText('Undo also puts it back in Read later');
  await expect(panel.locator('#later-heading')).toHaveText('Read later on this site (0)');
  await expect(later('#side-start')).toHaveCount(0);
  await panel.getByRole('button', { name: 'Undo dismiss' }).click();
  await expect(panel.locator('#later-heading')).toHaveText('Read later on this site (1)');
  await expect(rows.first().locator('.note')).toHaveValue('Set up the CI runner');
  await expect(later('#side-start')).toHaveText('⚑');

  // The keyboard shortcut toggles the open page.
  await sw.evaluate(async (id) => globalThis.__drtTest.toggleLaterForTab(await chrome.tabs.get(id)), tabId);
  await expect(toggle).toHaveAttribute('aria-pressed', 'false');
  await expect(later('#side-start')).toHaveCount(0);
  await sw.evaluate(async (id) => globalThis.__drtTest.toggleLaterForTab(await chrome.tabs.get(id)), tabId);
  await expect(toggle).toHaveAttribute('aria-pressed', 'true');

  // The legend explains every mark.
  await panel.locator('#legend summary').click();
  await expect(panel.locator('#legend li')).toHaveCount(6);
  if (process.env.SCREENSHOT) await panel.locator('.bottom').screenshot({ path: path.join(root, 'docs/sidepanel-legend.png') });

  await docs.close();
  await panel.close();
});

test('panel layout: quiet secondary actions, folded sections on a read page, short titles', async () => {
  await sw.evaluate((origin) => chrome.storage.local.clear().then(() =>
    chrome.storage.local.set({ sites: { [origin]: { addedAt: Date.now() } } })), server.origin);
  server.state.version = 1;
  const start = `${server.origin}/docs/start/`;
  const docs = await context.newPage();
  await docs.goto(start);
  const tabId = await tabIdFor(start);
  const panel = await context.newPage();
  await panel.goto(`chrome-extension://${extId}/src/sidepanel/sidepanel.html?tabId=${tabId}`);

  // Not read yet: one main action; Dismiss is a quiet link under it. Sections are open to tick.
  await expect(panel.locator('#status-text')).toHaveText('Not read yet');
  await expect(panel.locator('#actions button')).toHaveText(['Mark as read']);
  await expect(panel.locator('#secondary button')).toHaveText(['Dismiss']);
  await expect(panel.locator('#sec-section')).toHaveAttribute('open', '');

  // Read as a whole: no "0 of 3 read", the optional list starts folded.
  await panel.getByRole('button', { name: 'Mark as read' }).click();
  await expect(panel.locator('#status-text')).toHaveText('Read · no changes');
  await expect(panel.locator('#actions button')).toHaveCount(0);
  await expect(panel.locator('#secondary button')).toHaveText(['Dismiss', 'Forget this page']);
  await expect(panel.locator('#sec-heading')).toHaveText('Sections (3)');
  await expect(panel.locator('#sec-help')).toContainText('You read this page as a whole');
  await expect(panel.locator('#sec-section')).not.toHaveAttribute('open', '');
  await expect(panel.locator('#secs')).toBeHidden();

  // With a second page of the same site, the shared " · Example Docs" is dropped from the titles.
  await expect(panel.locator('#page-title')).toHaveText('Getting started · Example Docs');
  await sw.evaluate(async (origin) => {
    const key = `index:${origin}`;
    const idx = (await chrome.storage.local.get(key))[key];
    idx[`${origin}/docs/api`] = { title: 'API reference · Example Docs', readAt: Date.now() - 86_400_000 * 3, status: 'read' };
    await chrome.storage.local.set({ [key]: idx });
  }, server.origin);
  await panel.reload();
  await expect(panel.locator('#page-title')).toHaveText('Getting started');
  await expect(panel.locator('#pages li a')).toHaveText(['Getting started', 'API reference']);
  await expect(panel.locator('#pages li a').first()).toHaveAttribute('title', /Getting started · Example Docs/);
  // Recent dates read as words.
  await expect(panel.locator('#pages li time').first()).toHaveText('today');
  await expect(panel.locator('#site-heading')).toHaveText('Pages on this site (2)');
  await expect(panel.locator('#site-summary')).toHaveText('2 read');

  if (process.env.SCREENSHOT) {
    await panel.setViewportSize({ width: 380, height: 760 });
    await panel.screenshot({ path: path.join(root, 'docs/sidepanel-layout.png') });
  }
  await docs.close();
  await panel.close();
});

test('the Settings page turns features off and on without losing their data', async () => {
  await sw.evaluate((origin) => chrome.storage.local.clear().then(() =>
    chrome.storage.local.set({ sites: { [origin]: { addedAt: Date.now() } } })), server.origin);
  server.state.version = 1;
  const start = `${server.origin}/docs/start/`;
  const docs = await context.newPage();
  await docs.goto(start);
  const tabId = await tabIdFor(start);
  const panel = await context.newPage();
  await panel.goto(`chrome-extension://${extId}/src/sidepanel/sidepanel.html?tabId=${tabId}`);
  const painted = () => docs.evaluate(() => (CSS.highlights.get('drt-highlight')?.size ?? 0));
  const sideMark = () => docs.locator('#side-start').getAttribute('data-drt-status');

  // Some data for every feature: a ticked section (partly read), a highlight, a Read later flag.
  await panel.locator('#secs label', { hasText: 'Install' }).locator('input').check();
  await expect(panel.locator('#status-text')).toHaveText('Partly read');
  await docs.evaluate(() => {
    const node = document.querySelector('article > p').firstChild;
    const range = new Range();
    range.setStart(node, node.data.indexOf('install the Example SDK'));
    range.setEnd(node, node.data.indexOf('install the Example SDK') + 'install the Example SDK'.length);
    getSelection().removeAllRanges();
    getSelection().addRange(range);
  });
  await panel.getByRole('button', { name: 'Highlight selection' }).click();
  await expect.poll(painted).toBe(1);
  await panel.locator('#later-toggle').click();
  await expect(panel.locator('#later li')).toHaveCount(1);

  // The panel's footer opens the Settings page.
  const [options] = await Promise.all([context.waitForEvent('page'), panel.getByRole('button', { name: 'Settings' }).click()]);
  await expect(options).toHaveURL(new RegExp(`chrome-extension://${extId}/src/options/options.html`));
  await expect(options.getByRole('heading', { name: 'Docs Read Tracker settings' })).toBeVisible();
  const feature = (name) => options.getByRole('checkbox', { name, exact: true });
  for (const name of ["Marks in the site's menu", 'Sections', 'Highlights', 'Read later']) await expect(feature(name)).toBeChecked();
  await expect(options.locator('#sites li')).toHaveCount(1);
  await expect(options.locator('#sites li')).toContainText('127.0.0.1');
  await expect(options.locator('#shortcuts li')).toHaveCount(2);

  if (process.env.SCREENSHOT) {
    await options.setViewportSize({ width: 760, height: 900 });
    await options.screenshot({ path: path.join(root, 'docs/options.png'), fullPage: true });
  }

  // Highlights off: not painted, no section in the panel.
  await feature('Highlights').uncheck();
  await expect(options.locator('#saved')).toHaveText('Highlights: off');
  await expect.poll(painted).toBe(0);
  await expect(panel.locator('#hl-section')).toBeHidden();

  // Read later off: no list, no button, no legend row; no ⚑ in the site's menu.
  await feature('Read later').uncheck();
  await expect(panel.locator('#later-section')).toBeHidden();
  await expect(panel.locator('#later-toggle')).toBeHidden();
  await expect(panel.locator('#legend li[data-feature="readLater"]')).toBeHidden();

  // Sections off: no list; the page is not read yet rather than partly read, everywhere.
  await feature('Sections').uncheck();
  await expect(panel.locator('#sec-section')).toBeHidden();
  await expect(panel.locator('#status-text')).toHaveText('Not read yet');
  await expect(panel.locator('#site-section')).toBeHidden();
  await expect.poll(sideMark).toBeNull();
  await docs.reload();
  await expect.poll(() => badge(tabId)).toBe('');
  await expect(docs.locator('[data-drt-section]')).toHaveCount(0);

  // Everything back on: the data was kept.
  await feature('Highlights').check();
  await feature('Read later').check();
  await feature('Sections').check();
  await expect(panel.locator('#status-text')).toHaveText('Partly read');
  await expect(panel.locator('#later li')).toHaveCount(1);
  await expect(panel.locator('#hls .hl')).toHaveCount(1);
  await expect.poll(painted).toBe(1);
  await expect.poll(sideMark).toBe('partial');
  await expect(panel.locator('#legend li[data-feature="readLater"]')).toBeAttached();
  await expect(panel.locator('#legend li[data-feature="readLater"]')).not.toHaveAttribute('hidden', '');

  // Settings persist across reloads of the page.
  await feature('Read later').uncheck();
  await options.reload();
  await expect(feature('Read later')).not.toBeChecked();
  await feature('Read later').check();

  // Stop tracking from Settings.
  await options.getByRole('button', { name: 'Stop tracking 127.0.0.1' }).click();
  await expect(options.locator('#sites li')).toHaveText('No sites tracked yet.');
  await panel.reload();
  await expect(panel.locator('#status-text')).toHaveText('This site is not tracked');

  await options.close();
  await docs.close();
  await panel.close();
});
