// Chrome Web Store screenshots (1280x800) and small promo tile (440x280), taken from the real
// extension running on a styled demo docs site. Run: node scripts/store-shots.mjs
import { chromium } from '@playwright/test';
import { cp, mkdtemp, readFile, writeFile, rm, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { startDemoDocs } from './demo-docs.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = path.join(root, 'store-assets');
await mkdir(out, { recursive: true });

const site = await startDemoDocs();
const extDir = await mkdtemp(path.join(tmpdir(), 'drt-store-'));
await cp(path.join(root, 'extension'), extDir, { recursive: true });
const manifest = JSON.parse(await readFile(path.join(extDir, 'manifest.json'), 'utf8'));
const HOST = 'docs.nimbus.example';
manifest.host_permissions = [`http://${HOST}/*`]; // the permission prompt can't be clicked in automation
await writeFile(path.join(extDir, 'manifest.json'), JSON.stringify(manifest));

const browser = process.env.BROWSER_PATH ? { executablePath: process.env.BROWSER_PATH } : { channel: 'chromium' };
const context = await chromium.launchPersistentContext('', {
  ...browser,
  args: [`--disable-extensions-except=${extDir}`, `--load-extension=${extDir}`,
    `--host-resolver-rules=MAP ${HOST} 127.0.0.1:${new URL(site.origin).port}`],
});
const sw = context.serviceWorkers()[0] ?? (await context.waitForEvent('serviceworker'));
const extId = new URL(sw.url()).host;

const H = 710; // 1280x800 minus the caption band
const docs = await context.newPage();
await docs.setViewportSize({ width: 860, height: H });
const origin = `http://${HOST}`;
const url = (slug) => `${origin}/docs/${slug}/`;
await docs.goto(url('getting-started'));
const tabId = await sw.evaluate(async (u) => (await chrome.tabs.query({})).find((t) => t.url?.startsWith(u))?.id, origin);
const panel = await context.newPage();
await panel.setViewportSize({ width: 420, height: H });
const openPanel = () => panel.goto(`chrome-extension://${extId}/src/sidepanel/sidepanel.html?tabId=${tabId}`);
const visit = async (slug) => { await docs.goto(url(slug)); await openPanel(); await panel.waitForSelector('#status-text:not(:empty)'); };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

// Track the site.
await sw.evaluate((o) => chrome.storage.local.set({ sites: { [o]: { addedAt: Date.now() - 20 * 864e5 } } }), origin);

// Read a few pages.
for (const slug of ['getting-started', 'installation', 'authentication', 'tokens', 'errors']) {
  await visit(slug);
  await panel.getByRole('button', { name: 'Mark as read' }).click();
  await panel.locator('#status-text', { hasText: 'Read' }).waitFor();
}
// Spread the read dates over the last weeks.
await sw.evaluate(async () => {
  const all = await chrome.storage.local.get(null);
  const days = { 'getting-started': 18, installation: 18, authentication: 12, tokens: 5, errors: 2 };
  for (const [k, v] of Object.entries(all)) {
    if (!k.startsWith('index:')) continue;
    for (const [u, p] of Object.entries(v)) {
      const d = days[u.split('/').filter(Boolean).pop()];
      if (!d) continue;
      p.readAt = Date.now() - d * 864e5;
      const rec = all[`page:${u}`];
      if (rec) await chrome.storage.local.set({ [`page:${u}`]: { ...rec, readAt: p.readAt, firstReadAt: p.readAt } });
    }
    await chrome.storage.local.set({ [k]: v });
  }
});

// Highlights with a note and links on Access tokens.
await visit('tokens');
const select = (text, nth = 0) => docs.evaluate(([t, n]) => {
  const p = [...document.querySelectorAll('article p')].filter((x) => x.textContent.includes(t))[n];
  const node = p.firstChild;
  const i = node.data.indexOf(t);
  const r = new Range(); r.setStart(node, i); r.setEnd(node, i + t.length);
  getSelection().removeAllRanges(); getSelection().addRange(r);
}, [text, nth]);
await select('the SDK does not refresh them for you');
await panel.getByRole('button', { name: 'Highlight selection' }).click();
await select('Never put a refresh token in local storage or in a URL');
await panel.getByRole('button', { name: 'Highlight selection' }).click();
await panel.locator('#hls .hl').nth(1).waitFor();
const first = panel.locator('#hls .hl').first();
await first.getByRole('button', { name: 'Add note' }).click();
await first.locator('textarea').fill('Add a refresh job before going to production.\nRetry once on 401.');
await first.getByRole('button', { name: 'Done' }).click();
await sw.evaluate((v) => chrome.storage.local.get('settings').then(({ settings }) =>
  chrome.storage.local.set({ settings: { ...settings, obsidianVault: v } })), 'ai-brain');
for (const l of ['[[Auth/Token refresh]]', '[[Projects/api-client]]']) {
  await first.getByRole('button', { name: 'Link Obsidian note' }).click();
  await first.locator('.link-input').fill(l);
  await first.locator('.link-input').press('Enter');
  await first.locator('.ob-link', { hasText: l.slice(2, -2).split('/').pop() }).waitFor();
}

// Read later, with notes.
for (const [slug, note] of [['webhooks', 'Before the Slack integration'], ['client', 'Check retry options']]) {
  await visit(slug);
  await panel.locator('#later-toggle').click();
  await panel.locator('#later li').first().waitFor();
  const box = panel.locator('#later li', { hasText: slug === 'webhooks' ? 'Webhooks' : 'Client API' }).locator('.note');
  await box.fill(note); await box.press('Enter');
}

// Rate limits: partly read, by sections.
await visit('rate-limits');
for (const s of ['Limits per plan', 'Rate limit headers']) await panel.locator('#secs label', { hasText: s }).locator('input').check();
await panel.locator('#status-text', { hasText: 'Partly read' }).waitFor();

// Authentication changes after it was read.
site.state.version = 2;
await visit('authentication');
await panel.locator('#status-text', { hasText: 'Changed' }).waitFor();

// --- captures -----------------------------------------------------------------
async function capture(slug, prep) {
  await visit(slug);
  await wait(400);
  if (prep) await prep();
  await wait(300);
  await docs.evaluate(() => getSelection().removeAllRanges());
  return [(await docs.screenshot()).toString('base64'), (await panel.screenshot()).toString('base64')];
}

const compose = await context.newPage();
await compose.setViewportSize({ width: 1280, height: 800 });
async function shot(file, title, sub, [page, side]) {
  await compose.setContent(`<!doctype html><html><body style="margin:0;width:1280px;height:800px;overflow:hidden;font-family:system-ui,-apple-system,'Segoe UI',Roboto,sans-serif;background:#0b57d0">
  <div style="height:90px;display:flex;flex-direction:column;justify-content:center;padding:0 32px;color:#fff">
    <div style="font-size:28px;font-weight:700;letter-spacing:-.01em">${title}</div>
    <div style="font-size:16px;opacity:.88;margin-top:2px">${sub}</div></div>
  <div style="display:flex;height:710px;background:#fff">
    <img src="data:image/png;base64,${page}" style="width:860px;height:710px;display:block">
    <img src="data:image/png;base64,${side}" style="width:420px;height:710px;display:block;border-left:1px solid #c7c7c7;box-sizing:border-box">
  </div></body></html>`);
  await compose.screenshot({ path: path.join(out, file) });
}

await shot('1-read-and-changed.png', 'Know which docs pages you have read',
  'Marks in the site\'s own menu: ✓ read · ↻ changed · ◐ partly read · ⚑ read later',
  await capture('tokens', () => panel.locator('#sec-section').evaluate((d) => { d.open = false; })));
await shot('2-what-changed.png', 'See exactly what changed since you read it',
  'Come back to a page and get a word-by-word diff against your last read',
  await capture('authentication', () => panel.evaluate(() => document.querySelector('#diff-section').scrollIntoView({ block: 'end' }))));
await shot('3-highlights-notes.png', 'Highlight what matters, add notes, link Obsidian notes',
  'Highlights come back on every visit. Noted ones get a blue tone',
  await capture('tokens', async () => {
    await panel.locator('#hl-section').scrollIntoViewIfNeeded();
    await panel.evaluate(() => document.querySelector('#hl-section').scrollIntoView({ block: 'start' }));
  }));
await shot('4-sections-read-later.png', 'Read long pages section by section, and flag pages for later',
  'Partly read pages show ◐. Read later pages, with your notes, come first every time',
  await capture('rate-limits', () => docs.evaluate(() => scrollTo(0, 0))));

// Settings page.
const options = await context.newPage();
await options.setViewportSize({ width: 1280, height: 710 });
await options.goto(`chrome-extension://${extId}/src/options/options.html`);
await wait(400);
const opt = (await options.screenshot()).toString('base64');
await compose.setContent(`<!doctype html><html><body style="margin:0;width:1280px;height:800px;overflow:hidden;font-family:system-ui,-apple-system,'Segoe UI',Roboto,sans-serif;background:#0b57d0">
  <div style="height:90px;display:flex;flex-direction:column;justify-content:center;padding:0 32px;color:#fff">
    <div style="font-size:28px;font-weight:700">Turn off what you don't use</div>
    <div style="font-size:16px;opacity:.88;margin-top:2px">Everything stays in your browser. No account, no server</div></div>
  <img src="data:image/png;base64,${opt}" style="width:1280px;height:710px;display:block"></body></html>`);
await compose.screenshot({ path: path.join(out, '5-settings.png') });

// Small promo tile 440x280.
const icon = (await readFile(path.join(root, 'extension/icons/icon-128.png'))).toString('base64');
await compose.setViewportSize({ width: 440, height: 280 });
await compose.setContent(`<!doctype html><html><body style="margin:0;width:440px;height:280px;overflow:hidden;font-family:system-ui,-apple-system,'Segoe UI',Roboto,sans-serif;background:linear-gradient(135deg,#0b57d0,#0842a0);color:#fff;display:flex;flex-direction:column;justify-content:center;padding:0 32px;box-sizing:border-box">
  <div style="display:flex;align-items:center;gap:14px"><img src="data:image/png;base64,${icon}" width="56" height="56" style="background:#fff;border-radius:14px;padding:4px">
  <div style="font-size:30px;font-weight:700;line-height:1.1">Docs Read<br>Tracker</div></div>
  <div style="font-size:17px;margin-top:18px;line-height:1.35">Know what you've read in the docs,<br>and what changed since.</div>
  <div style="margin-top:16px;font-size:16px;letter-spacing:.04em;display:flex;gap:16px">
    <span><b style="color:#6dd58c">✓</b> read</span><span><b style="color:#fdba74">↻</b> changed</span><span><b style="color:#a8c7fa">◐</b> partly</span><span><b style="color:#d0bcff">⚑</b> later</span></div>
</body></html>`);
await compose.screenshot({ path: path.join(out, 'promo-small-440x280.png') });

await context.close();
site.close();
await rm(extDir, { recursive: true, force: true });
console.log('Saved to', out);
