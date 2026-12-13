import { originOf, normalizeUrl, originPattern } from '../lib/url.js';
import {
  addSite, removeSite, isTracked, getPage, getIndex, savePage, setPageStatus, forgetPage, exportAll, hashBlocks,
  getSettings, setSettings,
} from '../lib/store.js';
import { extractFromTab } from '../lib/extract.js';
import { diffBlocks, buildView, collapse } from '../lib/diff.js';
import { setBadge } from '../lib/badge.js';

// ?tabId=N pins the panel to one tab (used by the automated tests).
const params = new URLSearchParams(location.search);
const pinnedTabId = params.has('tabId') ? Number(params.get('tabId')) : null;

const $ = (id) => document.getElementById(id);
const dateFmt = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });
const shortFmt = new Intl.DateTimeFormat(undefined, { dateStyle: 'short' });

let state = { tab: null, origin: null, key: null, content: null, hash: null, rec: null };
let seq = 0;

async function targetTab() {
  if (pinnedTabId !== null) return chrome.tabs.get(pinnedTabId);
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  return tab;
}

function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k === 'class') node.className = v;
    else if (k.startsWith('on')) node.addEventListener(k.slice(2), v);
    else node.setAttribute(k, v);
  }
  node.append(...children.filter((c) => c !== null && c !== undefined));
  return node;
}

function button(label, onClick, primary = false) {
  return el('button', { type: 'button', class: primary ? 'btn primary' : 'btn', onclick: onClick }, label);
}

function setStatus(kind, text, detail = '', actions = []) {
  $('status-dot').className = `dot ${kind}`;
  $('status-text').textContent = text;
  $('status-detail').textContent = detail;
  $('actions').replaceChildren(...actions);
}

async function refresh() {
  const my = ++seq;
  const tab = await targetTab().catch(() => null);
  if (my !== seq) return;
  state = { tab, origin: originOf(tab?.url), key: normalizeUrl(tab?.url ?? ''), content: null, hash: null, rec: null };

  $('diff-section').hidden = true;
  $('site-section').hidden = true;
  $('untrack').hidden = true;
  $('site').textContent = state.origin ?? '';
  $('page-title').textContent = tab?.title || 'Docs Read Tracker';

  if (!state.origin) {
    setStatus('', 'Open a web page', 'Docs Read Tracker works on http(s) pages.');
    return;
  }

  if (!(await isTracked(state.origin))) {
    if (my !== seq) return;
    setStatus('', 'This site is not tracked',
      'Track it to mark pages as read and detect changes. Chrome will ask for permission for this site only.',
      [button('Track this site', onTrack, true)]);
    return;
  }

  $('untrack').hidden = false;
  setStatus('', 'Reading the page…');
  try {
    state.content = await extractFromTab(tab.id);
  } catch (e) {
    if (my !== seq) return;
    setStatus('', 'Could not read the page', e.message);
    return;
  }
  if (my !== seq) return;
  state.hash = await hashBlocks(state.content.blocks);
  state.rec = await getPage(state.key);
  if (my !== seq) return;

  renderPage();
  await renderSiteList();
}

function renderPage() {
  const { rec, hash, content } = state;
  if (!content.blocks.length) {
    setStatus('', 'No content found on this page');
    return;
  }
  if (!rec) {
    setStatus('', 'Not read yet', 'When you finish it, mark it as read to save a snapshot.',
      [button('Mark as read', onMarkRead, true)]);
    setBadge(state.tab.id, 'unread');
    return;
  }

  const when = dateFmt.format(rec.readAt);
  const times = rec.readCount > 1 ? ` · read ${rec.readCount} times` : '';
  if (rec.hash === hash) {
    setStatus('read', 'Read · no changes', `Last read: ${when}${times}`,
      [button('Forget this page', onForget)]);
    if (rec.status !== 'read') setPageStatus(state.key, 'read');
    setBadge(state.tab.id, 'read');
    return;
  }

  setStatus('changed', 'Changed since your last read', `Last read: ${when}${times}`,
    [button('Mark changes as read', onMarkRead, true), button('Forget this page', onForget)]);
  if (rec.status !== 'changed') setPageStatus(state.key, 'changed');
  setBadge(state.tab.id, 'changed');
  renderDiff();
}

function renderDiff() {
  const view = buildView(diffBlocks(state.rec.blocks, state.content.blocks));
  const { added, removed, modified } = view.summary;
  const parts = [];
  if (added) parts.push(`${added} ${added === 1 ? 'new block' : 'new blocks'}`);
  if (modified) parts.push(`${modified} ${'modified'}`);
  if (removed) parts.push(`${removed} ${'removed'}`);
  $('diff-summary').textContent = parts.join(' · ') || 'Minor formatting or structure changes';

  const items = $('only-changes').checked ? collapse(view.items, 1) : view.items;
  $('diff').replaceChildren(...items.map(renderItem));
  $('diff-section').hidden = false;
}

function renderItem(item) {
  if (item.type === 'gap') {
    const btn = el('button', { type: 'button', class: 'link gap' },
      `··· ${item.items.length} ${item.items.length === 1 ? 'block' : 'blocks'} unchanged`);
    btn.addEventListener('click', () => btn.replaceWith(...item.items.map(renderItem)));
    return btn;
  }
  const { t, x } = item.block;
  const labels = { add: 'New', del: 'Removed', mod: 'Modified' };
  const tag = labels[item.type] ? el('span', { class: 'tag' }, labels[item.type]) : null;
  const node = el('div', { class: `blk ${item.type} t-${t}` }, tag);
  if (item.type === 'mod') {
    for (const w of item.words) {
      node.append(w.op === 'eq' ? w.text : el(w.op === 'add' ? 'ins' : 'del', {}, w.text));
    }
  } else {
    node.append(x);
  }
  return node;
}

async function renderSiteList() {
  const idx = await getIndex(state.origin);
  const entries = Object.entries(idx).sort((a, b) => b[1].readAt - a[1].readAt);
  const changed = entries.filter(([, v]) => v.status === 'changed').length;
  $('site-heading').textContent = `Pages read on this site (${entries.length}${changed ? ` · ${changed} changed` : ''})`;
  $('pages').replaceChildren(...entries.map(([url, v]) => {
    const link = el('a', { href: url, title: url }, v.title || new URL(url).pathname);
    link.addEventListener('click', (e) => {
      e.preventDefault();
      chrome.tabs.update(state.tab.id, { url });
    });
    return el('li', { class: url === state.key ? 'current' : '' },
      el('span', { class: `dot ${v.status}`, title: v.status === 'changed' ? 'Changed' : 'No changes' }),
      link,
      el('time', { datetime: new Date(v.readAt).toISOString() }, shortFmt.format(v.readAt)));
  }));
  $('site-section').hidden = entries.length === 0;
}

// --- actions ---------------------------------------------------------------

function onTrack() {
  const origin = state.origin;
  // permissions.request must be the first call in the gesture: no await before it.
  chrome.permissions.request({ origins: [originPattern(origin)] }).then(async (granted) => {
    if (!granted) {
      setStatus('', 'Permission denied', 'Without permission for this site its content cannot be read.',
        [button('Track this site', onTrack, true)]);
      return;
    }
    await addSite(origin);
    await refresh();
  });
}

async function onMarkRead(e) {
  e.currentTarget.disabled = true;
  const { key, content, hash } = state;
  await savePage(key, { title: content.title, blocks: content.blocks, hash });
  await refresh();
}

async function onForget() {
  await forgetPage(state.key);
  await refresh();
}

$('untrack').addEventListener('click', async () => {
  const origin = state.origin;
  await removeSite(origin);
  await chrome.permissions.remove({ origins: [originPattern(origin)] }).catch(() => {});
  await refresh();
});

$('export').addEventListener('click', async () => {
  const data = await exportAll();
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
  const a = el('a', { href: URL.createObjectURL(blob), download: `docs-read-tracker-${new Date().toISOString().slice(0, 10)}.json` });
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
});

$('mark-links').addEventListener('change', (e) => setSettings({ markLinks: e.target.checked }));
getSettings().then((s) => { $('mark-links').checked = s.markLinks; });

$('only-changes').addEventListener('change', () => state.rec && state.content && renderDiff());

// --- keep in sync with the browser ----------------------------------------

chrome.tabs.onActivated.addListener(() => { if (pinnedTabId === null) refresh(); });
chrome.tabs.onUpdated.addListener((tabId, info) => {
  if ((info.status === 'complete' || info.url) && tabId === state.tab?.id) refresh();
});

refresh();
