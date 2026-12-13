import { originOf, normalizeUrl, originPattern } from '../lib/url.js';
import {
  addSite, removeSite, dismissPage, undismissPage, isTracked, getPage, getIndex, savePage, setPageStatus, forgetPage, exportAll, hashBlocks,
  getSettings, setSettings, getHighlights, removeHighlight, getSectionMarks, setSectionMark,
  getReadLater, setReadLater, toggleReadLater,
} from '../lib/store.js';
import { extractFromTab } from '../lib/extract.js';
import { diffBlocks, buildView, collapse } from '../lib/diff.js';
import { setBadge } from '../lib/badge.js';
import { splitSections, sectionStatuses, markSectionsInTab } from '../lib/sections.js';
import { applyHighlights, scrollToHighlight, highlightSelection } from '../lib/highlights.js';

// ?tabId=N pins the panel to one tab (used by the automated tests).
const params = new URLSearchParams(location.search);
const pinnedTabId = params.has('tabId') ? Number(params.get('tabId')) : null;

const $ = (id) => document.getElementById(id);
const dateFmt = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });
const shortFmt = new Intl.DateTimeFormat(undefined, { dateStyle: 'short' });

let state = { tab: null, origin: null, key: null, content: null, hash: null, rec: null };
let seq = 0;
let pendingScroll = null; // { url, item }: scroll to a highlight once that page loads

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
  $('hl-section').hidden = true;
  $('sec-section').hidden = true;
  $('later-section').hidden = true;
  $('later-toggle').hidden = true;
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
  renderHighlights();
  renderLater();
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
  if (rec?.status === 'dismissed') {
    setStatus('dismissed', 'Dismissed · not interested', `Dismissed: ${dateFmt.format(rec.dismissedAt)}`,
      [button('Undo dismiss', onUndismiss)]);
    setBadge(state.tab.id, 'dismissed');
    return;
  }
  if (!content.blocks.length) {
    setStatus('', 'No content found on this page');
    return;
  }
  if (!rec || rec.hash === hash) renderSections();
  if (!rec) {
    renderUnread(0);
    return;
  }

  const when = dateFmt.format(rec.readAt);
  const times = rec.readCount > 1 ? ` · read ${rec.readCount} times` : '';
  if (rec.hash === hash) {
    setStatus('read', 'Read · no changes', `Last read: ${when}${times}`,
      [button('Dismiss (not interested)', onDismiss), button('Forget this page', onForget)]);
    if (rec.status !== 'read') setPageStatus(state.key, 'read');
    setBadge(state.tab.id, 'read');
    return;
  }

  renderSections();
  setStatus('changed', 'Changed since your last read', `Last read: ${when}${times}`,
    [button('Mark changes as read', onMarkRead, true), button('Dismiss (not interested)', onDismiss),
      button('Forget this page', onForget)]);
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

/** Not read yet, or partly read when some of its sections are marked (marked = number of marked sections). */
function renderUnread(marked, done = 0, total = 0) {
  const actions = [button('Mark as read', onMarkRead, true), button('Dismiss (not interested)', onDismiss)];
  if (marked) {
    const detail = total ? `${done} of ${total} sections read` : `${marked} section${marked > 1 ? 's' : ''} marked`;
    setStatus('partial', 'Partly read', `${detail}. Mark it as read when you finish it.`, actions);
    setBadge(state.tab.id, 'partial');
  } else {
    setStatus('', 'Not read yet', 'When you finish it, mark it as read to save a snapshot, or tick its sections as you go.', actions);
    setBadge(state.tab.id, 'unread');
  }
}

async function renderSiteList() {
  const idx = await getIndex(state.origin);
  // Dismissed pages go last; otherwise most recent first.
  const entries = Object.entries(idx).sort((a, b) => (a[1].status === 'dismissed') - (b[1].status === 'dismissed')
    || b[1].readAt - a[1].readAt);
  const count = (s) => entries.filter(([, v]) => v.status === s).length;
  const read = count('read') + count('changed');
  const parts = [`${read} read`];
  if (count('changed')) parts.push(`${count('changed')} changed`);
  if (count('partial')) parts.push(`${count('partial')} partly read`);
  if (count('dismissed')) parts.push(`${count('dismissed')} dismissed`);
  $('site-heading').textContent = `Pages on this site (${parts.join(' · ')})`;
  $('pages').replaceChildren(...entries.map(([url, v]) => {
    const link = el('a', { href: url, title: url }, v.title || new URL(url).pathname);
    link.addEventListener('click', (e) => {
      e.preventDefault();
      chrome.tabs.update(state.tab.id, { url });
    });
    const partly = v.total ? `Partly read: ${v.sections} of ${v.total} sections` : `Partly read: ${v.sections} sections`;
    const titles = { changed: 'Changed', dismissed: 'Dismissed', read: 'No changes', partial: partly };
    return el('li', { class: [url === state.key ? 'current' : '', v.status === 'dismissed' ? 'dismissed' : ''].join(' ').trim() },
      el('span', { class: `dot ${v.status}`, title: titles[v.status] ?? '' }),
      link,
      v.status === 'partial' && v.total ? el('span', { class: 'frac', title: partly }, `${v.sections}/${v.total}`) : null,
      el('time', { datetime: new Date(v.readAt).toISOString() }, shortFmt.format(v.readAt)));
  }));
  $('site-section').hidden = entries.length === 0;
}

// --- sections --------------------------------------------------------------

async function renderSections() {
  const my = seq;
  const { tab, key, content } = state;
  const sections = splitSections(content.blocks);
  if (sections.length < 2) {
    if (!state.rec) renderUnread(Object.keys(await getSectionMarks(key)).length);
    return;
  }
  const [hashes, marks] = await Promise.all([
    Promise.all(sections.map((s) => hashBlocks(s.blocks))), getSectionMarks(key),
  ]);
  if (my !== seq) return;
  const statuses = sectionStatuses(sections, hashes, marks);
  const done = statuses.filter((s) => s === 'read').length;
  const changed = statuses.filter((s) => s === 'changed').length;
  $('sec-heading').textContent = `Sections (${done} of ${sections.length} read${changed ? ` · ${changed} changed` : ''})`;
  if (!state.rec) renderUnread(Object.keys(marks).length, done, sections.length);
  const minLevel = Math.min(...sections.map((s) => s.level));
  $('secs').replaceChildren(...sections.map((s, i) => {
    const box = el('input', { type: 'checkbox' });
    box.checked = statuses[i] === 'read';
    box.addEventListener('change', () => setSectionMark(key, s.id, box.checked ? hashes[i] : null,
      { title: content.title, total: sections.length }));
    const target = { title: s.title, occurrence: s.occurrence };
    return el('li', { class: statuses[i], style: `padding-inline-start: ${(s.level - minLevel) * 14}px` },
      el('label', { title: s.title }, box, el('span', {}, s.title)),
      statuses[i] === 'changed' ? el('span', { class: 'tag' }, 'Changed') : null,
      s.occurrence ? el('button', {
        type: 'button', class: 'link', onclick: () => markSectionsInTab(tab.id, currentMarks(sections, statuses), target),
      }, 'Go to') : null);
  }));
  $('sec-section').hidden = false;
}

const currentMarks = (sections, statuses) => sections
  .map((s, i) => ({ title: s.title, occurrence: s.occurrence, status: statuses[i] }))
  .filter((s) => s.status !== 'unread' && s.occurrence);

// --- read later --------------------------------------------------------------

/** The current page's toggle, and the site's read-later list (shown first on every visit). */
async function renderLater() {
  const my = seq;
  const { origin, key } = state;
  const [all, idx] = await Promise.all([getReadLater(origin), getIndex(origin)]);
  if (my !== seq) return;

  const on = Boolean(all[key]);
  const toggle = $('later-toggle');
  toggle.setAttribute('aria-pressed', String(on));
  $('later-toggle-text').textContent = on ? 'In Read later · remove' : 'Read later';
  toggle.hidden = false;

  // Oldest first: the longest-pending items stay on top.
  const entries = Object.entries(all).sort((a, b) => a[1].addedAt - b[1].addedAt);
  $('later-heading').textContent = `Read later on this site (${entries.length})`;
  $('later').replaceChildren(...entries.map(([url, v]) => {
    const status = idx[url]?.status ?? '';
    const link = el('a', { href: url, title: url }, v.title || new URL(url).pathname);
    link.addEventListener('click', (e) => {
      e.preventDefault();
      chrome.tabs.update(state.tab.id, { url });
    });
    const note = el('input', {
      type: 'text', class: 'note', placeholder: 'Note: what you need first (optional)', 'aria-label': `Note for ${v.title || url}`,
    });
    note.value = v.note || '';
    note.addEventListener('change', () => setReadLater(url, true, { note: note.value.trim() }));
    return el('li', { class: url === key ? 'current' : '' },
      el('div', { class: 'row' },
        el('span', { class: `dot ${status}`, title: status ? `Status: ${status}` : 'Not read yet' }),
        link,
        el('time', { datetime: new Date(v.addedAt).toISOString(), title: 'Flagged on' }, shortFmt.format(v.addedAt)),
        el('button', { type: 'button', class: 'link', onclick: () => setReadLater(url, false), 'aria-label': `Remove ${v.title || url} from Read later` }, 'Remove')),
      note);
  }));
  $('later-section').hidden = entries.length === 0;
}

$('later-toggle').addEventListener('click', () => toggleReadLater(state.key, state.content?.title || state.tab.title));

// --- highlights --------------------------------------------------------------

async function renderHighlights() {
  const my = seq;
  const { tab, key, origin } = state;
  const all = await getHighlights(origin);
  const items = all[key]?.items ?? [];
  const found = items.length ? await applyHighlights(tab.id, items).catch(() => null) : {};
  if (my !== seq) return;

  if (pendingScroll && pendingScroll.url === key) {
    scrollToHighlight(tab.id, pendingScroll.item).catch(() => {});
    pendingScroll = null;
  }

  // Page order first; highlights whose text is gone go last.
  const pos = (h) => found?.[h.id] ?? Infinity;
  const sorted = [...items].sort((a, b) => pos(a) - pos(b) || a.createdAt - b.createdAt);
  $('hl-heading').textContent = `Highlights on this page${items.length ? ` (${items.length})` : ''}`;
  $('hls').replaceChildren(...sorted.map((h) => {
    const missing = found && !(h.id in found);
    return el('li', { class: missing ? 'hl missing' : 'hl' },
      el('q', {}, h.text),
      el('div', { class: 'meta' },
        el('time', { datetime: new Date(h.createdAt).toISOString() }, shortFmt.format(h.createdAt)),
        missing ? el('span', { class: 'warn' }, 'Not found on the current page') : null,
        missing ? null : el('button', { type: 'button', class: 'link', onclick: () => scrollToHighlight(tab.id, h) }, 'Go to'),
        el('button', { type: 'button', class: 'link', onclick: () => removeHighlight(key, h.id) }, 'Delete')));
  }));

  const others = Object.entries(all).filter(([url]) => url !== key);
  const count = others.reduce((n, [, v]) => n + v.items.length, 0);
  $('hl-other').hidden = count === 0;
  $('hl-other-heading').textContent = `Highlights on other pages of this site (${count})`;
  $('hl-other-list').replaceChildren(...others.flatMap(([url, v]) => {
    const go = (item) => (e) => {
      e.preventDefault();
      pendingScroll = item ? { url, item } : null;
      chrome.tabs.update(tab.id, { url });
    };
    return [
      el('h3', {}, el('a', { href: url, title: url, onclick: go(null) }, v.title || new URL(url).pathname)),
      el('ul', { class: 'hls' }, ...v.items.map((h) => el('li', { class: 'hl' },
        el('q', {}, h.text),
        el('div', { class: 'meta' },
          el('time', {}, shortFmt.format(h.createdAt)),
          el('button', { type: 'button', class: 'link', onclick: go(h) }, 'Go to'))))),
    ];
  }));
  $('hl-section').hidden = false;
}

async function renderHint(message) {
  const [cmd] = (await chrome.commands.getAll()).filter((c) => c.name === 'highlight-selection');
  const hint = $('hl-hint');
  if (message) {
    hint.textContent = message;
    return;
  }
  hint.replaceChildren('Select text on the page, then click Highlight selection',
    ...(cmd?.shortcut ? [', press ', el('kbd', {}, cmd.shortcut)] : []),
    ' or right-click it and choose Highlight selection.');
}

$('hl-add').addEventListener('click', async () => {
  const res = await highlightSelection(state.tab);
  renderHint(res.ok ? '' : 'Select some text on the page first.');
});

chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && state.origin && `hl:${state.origin}` in changes) renderHighlights();
  if (area === 'local' && state.origin && `index:${state.origin}` in changes && state.content) renderSiteList();
  if (area === 'local' && state.origin && (`later:${state.origin}` in changes || `index:${state.origin}` in changes)
    && !$('untrack').hidden) {
    // Don't rebuild the list under the cursor while a note is being typed.
    if (!document.activeElement?.classList.contains('note')) renderLater();
  }
  if (area === 'local' && state.key && `sec:${state.key}` in changes && state.content
    && state.rec?.status !== 'dismissed') renderSections();
});

renderHint();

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

async function onDismiss() {
  await dismissPage(state.key, state.content?.title || state.tab.title);
  await refresh();
}

async function onUndismiss() {
  await undismissPage(state.key);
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
