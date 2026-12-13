import { originOf, normalizeUrl, originPattern } from '../lib/url.js';
import {
  addSite, removeSite, dismissPage, undismissPage, isTracked, getPage, getIndex, savePage, setPageStatus, forgetPage, hashBlocks,
  getSettings, getHighlights, removeHighlight, updateHighlight, getSectionMarks, setSectionMark,
  getReadLater, setReadLater, toggleReadLater,
} from '../lib/store.js';
import { extractFromTab } from '../lib/extract.js';
import { diffBlocks, buildView, collapse } from '../lib/diff.js';
import { setBadge } from '../lib/badge.js';
import { splitSections, sectionStatuses, markSectionsInTab } from '../lib/sections.js';
import { applyHighlights, scrollToHighlight, highlightSelection, paintable, isNoted } from '../lib/highlights.js';
import { parseObsidianLink, isObsidianUri } from '../lib/obsidian.js';
import { siteSuffix, shortTitle } from '../lib/titles.js';
import { DEFAULT_SETTINGS } from '../lib/store.js';

// ?tabId=N pins the panel to one tab (used by the automated tests).
const params = new URLSearchParams(location.search);
const pinnedTabId = params.has('tabId') ? Number(params.get('tabId')) : null;

const $ = (id) => document.getElementById(id);
const dateFmt = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });
// Short, unambiguous dates in the user's locale: "13 Dec", plus the year when it is not this year.
const dayFmt = new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short' });
const dayYearFmt = new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
const relFmt = new Intl.RelativeTimeFormat(undefined, { numeric: 'auto' });
const startOfDay = (t) => new Date(t).setHours(0, 0, 0, 0);
const shortFmt = {
  // "today" and "yesterday" read faster than a column of identical dates.
  format: (t) => {
    const days = Math.round((startOfDay(Date.now()) - startOfDay(t)) / 86_400_000);
    if (days === 0 || days === 1) return relFmt.format(-days, 'day');
    return (new Date(t).getFullYear() === new Date().getFullYear() ? dayFmt : dayYearFmt).format(t);
  },
};
const LATER_VISIBLE = 3; // Read later rows shown before "Show all"
const STATUS_LABEL = {
  read: 'Read, no changes since', changed: 'Changed since you read it', partial: 'Partly read', dismissed: 'Dismissed', unread: 'Not read yet',
};
let laterShowAll = false;
let shortcuts = {}; // command name -> shortcut, e.g. { 'toggle-read-later': '⌥⇧L' }

let state = { tab: null, origin: null, key: null, content: null, hash: null, rec: null, suffix: '' };
let settings = { ...DEFAULT_SETTINGS }; // which features are on (Settings page)
/** A page title without the site's name repeated at the end. */
const nice = (title) => shortTitle(title, state.suffix);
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

function button(label, onClick, primary = false, title = '', cls = '') {
  const props = { type: 'button', class: cls || (primary ? 'btn primary' : 'btn'), onclick: onClick };
  if (title) props.title = title;
  return el('button', props, label);
}

// Rarely used actions are quiet text buttons under the card, so the one main action stands out.
const DISMISS_TITLE = 'Not interested: hide this page from your lists and stop checking it for changes';
const dismissButton = () => button('Dismiss', onDismiss, false, DISMISS_TITLE, 'link');
const forgetButton = () => button('Forget this page', onForget, false, 'Delete what is saved about this page', 'link');

function setStatus(kind, text, detail = '', actions = [], secondary = []) {
  $('status-dot').className = `dot ${kind}`;
  $('status-text').textContent = text;
  $('status-detail').textContent = detail;
  $('actions').replaceChildren(...actions);
  $('secondary').replaceChildren(...secondary.flatMap((b, i) => (i ? [el('span', { 'aria-hidden': 'true' }, '·'), b] : [b])));
  $('secondary').hidden = secondary.length === 0;
}

async function refresh() {
  const my = ++seq;
  const [tab, current] = await Promise.all([targetTab().catch(() => null), getSettings()]);
  if (my !== seq) return;
  settings = current;
  if (state?.key !== normalizeUrl(tab?.url ?? '')) editing = null; // another page: close any open note editor
  applyFeatureVisibility();
  state = { tab, origin: originOf(tab?.url), key: normalizeUrl(tab?.url ?? ''), content: null, hash: null, rec: null, suffix: '' };

  $('diff-section').hidden = true;
  $('site-section').hidden = true;
  $('hl-section').hidden = true;
  $('sec-section').hidden = true;
  $('later-section').hidden = true;
  $('later-toggle').hidden = true;
  $('untrack').hidden = true;
  $('site').textContent = tab?.url && state.origin ? new URL(tab.url).host : '';
  $('tracking').hidden = true;
  $('later-hint').hidden = true;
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
  $('tracking').hidden = false;
  const [idx, later] = await Promise.all([getIndex(state.origin), getReadLater(state.origin)]);
  if (my !== seq) return;
  // One title per page (by URL), so the open page is not counted twice.
  const titles = { ...Object.fromEntries(Object.entries({ ...later, ...idx }).map(([u, v]) => [u, v.title])), [state.key]: tab.title };
  state.suffix = siteSuffix(Object.values(titles));
  $('page-title').textContent = nice(tab.title) || 'Docs Read Tracker';
  setStatus('', 'Reading the page…');
  if (settings.highlights) renderHighlights();
  if (settings.readLater) renderLater();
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
    const back = rec.laterBefore ? ' Undo also puts it back in Read later.' : '';
    setStatus('dismissed', 'Dismissed · not interested', `Dismissed: ${dateFmt.format(rec.dismissedAt)}.${back}`,
      [button('Undo dismiss', onUndismiss, true)]);
    updateLaterHint();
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
    setStatus('read', 'Read · no changes', `Last read: ${when}${times}`, [], [dismissButton(), forgetButton()]);
    if (rec.status !== 'read') setPageStatus(state.key, 'read');
    updateLaterHint();
    setBadge(state.tab.id, 'read');
    return;
  }

  renderSections();
  setStatus('changed', 'Changed since your last read', `Last read: ${when}${times}`,
    [button('Mark changes as read', onMarkRead, true)], [dismissButton(), forgetButton()]);
  updateLaterHint();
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
  // When some sections are ticked, the button reads "Mark all as read": it saves the whole page.
  const actions = [button(marked ? 'Mark all as read' : 'Mark as read', onMarkRead, true)];
  const secondary = [dismissButton()];
  if (marked) {
    const detail = total ? `${done} of ${total} sections read` : `${marked} section${marked > 1 ? 's' : ''} marked`;
    setStatus('partial', 'Partly read', `${detail}. Mark it as read when you finish it.`, actions, secondary);
    setBadge(state.tab.id, 'partial');
  } else {
    setStatus('unread', 'Not read yet', 'Mark it as read when you finish it, or tick its sections below as you go.', actions, secondary);
    setBadge(state.tab.id, 'unread');
  }
}

async function renderSiteList() {
  const idx = await getIndex(state.origin);
  const entries = Object.entries(idx)
    // "Partly read" comes from ticked sections: those pages are not listed while that feature is off.
    .filter(([, v]) => v.status !== 'partial' || settings.sections)
    .sort((a, b) => b[1].readAt - a[1].readAt); // most recent first
  const count = (st) => entries.filter(([, v]) => v.status === st).length;
  const parts = [`${count('read') + count('changed')} read`];
  if (count('changed')) parts.push(`${count('changed')} changed`);
  if (count('partial')) parts.push(`${count('partial')} partly read`);
  if (count('dismissed')) parts.push(`${count('dismissed')} dismissed`);
  $('site-heading').textContent = `Pages on this site (${entries.length})`;
  $('site-summary').textContent = parts.join(' · ');

  const row = ([url, v]) => {
    const name = nice(v.title) || new URL(url).pathname;
    const link = el('a', { href: url, title: v.title ? `${v.title}\n${url}` : url }, name);
    link.addEventListener('click', (e) => {
      e.preventDefault();
      chrome.tabs.update(state.tab.id, { url });
    });
    const partly = v.total ? `Partly read: ${v.sections} of ${v.total} sections` : `Partly read: ${v.sections} sections`;
    const label = v.status === 'partial' ? partly : STATUS_LABEL[v.status] ?? '';
    return el('li', { class: [url === state.key ? 'current' : '', v.status === 'dismissed' ? 'dismissed' : ''].join(' ').trim() },
      el('span', { class: `dot ${v.status}`, title: label, role: 'img', 'aria-label': label }),
      link,
      v.status === 'partial' && v.total ? el('span', { class: 'frac', title: partly }, `${v.sections}/${v.total}`) : null,
      el('time', { datetime: new Date(v.readAt).toISOString(), title: dateFmt.format(v.readAt) }, shortFmt.format(v.readAt)));
  };
  // Dismissed pages are folded away at the end: you said you are not interested in them.
  const active = entries.filter(([, v]) => v.status !== 'dismissed');
  const dismissed = entries.filter(([, v]) => v.status === 'dismissed');
  $('pages').replaceChildren(...active.map(row));
  $('pages-dismissed').replaceChildren(...dismissed.map(row));
  $('dismissed-heading').textContent = `Dismissed (${dismissed.length})`;
  $('dismissed-fold').hidden = dismissed.length === 0;
  $('site-section').hidden = entries.length === 0;
}

// --- sections --------------------------------------------------------------

async function renderSections() {
  const my = seq;
  const { tab, key, content } = state;
  if (!settings.sections) {
    if (!state.rec) renderUnread(0);
    return;
  }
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
  const ticked = Object.keys(marks).length > 0;
  // A page read as a whole with no ticked sections: the list is optional, so it starts folded and
  // says so, instead of a "0 of 7 read" that contradicts "Read".
  const wholeRead = Boolean(state.rec) && !ticked;
  $('sec-heading').textContent = wholeRead
    ? `Sections (${sections.length})`
    : `Sections (${done} of ${sections.length} read${changed ? ` · ${changed} changed` : ''})`;
  $('sec-help').textContent = wholeRead
    ? 'You read this page as a whole. Tick sections only if you want to follow them one by one.'
    : 'Tick a section when you have read it. If it changes later, it is flagged here and in the page.';
  // Reset the fold only when the page or that state changes, not on every re-render (a tick, say).
  const mode = `${key}|${wholeRead}`;
  if ($('sec-section').dataset.mode !== mode) {
    $('sec-section').dataset.mode = mode;
    $('sec-section').open = !wholeRead;
  }
  if (!state.rec) renderUnread(Object.keys(marks).length, done, sections.length);
  const minLevel = Math.min(...sections.map((s) => s.level));
  $('secs').replaceChildren(...sections.map((s, i) => {
    const box = el('input', { type: 'checkbox' });
    box.checked = statuses[i] === 'read';
    box.addEventListener('change', () => setSectionMark(key, s.id, box.checked ? hashes[i] : null,
      { title: content.title, total: sections.length }));
    const target = { title: s.title, occurrence: s.occurrence };
    return el('li', { class: statuses[i], style: `--indent: ${s.level - minLevel}` },
      el('label', { title: s.title }, box, el('span', {}, s.title)),
      statuses[i] === 'changed' ? el('span', { class: 'tag', title: 'Its content changed after you ticked it' }, 'Changed since read') : null,
      s.occurrence ? el('button', {
        type: 'button', class: 'icon-btn', title: 'Scroll to this section', 'aria-label': `Go to ${s.title}`,
        onclick: () => markSectionsInTab(tab.id, currentMarks(sections, statuses), target),
      }, '↓') : null);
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
  const [all, idx] = await Promise.all([getReadLater(origin), getIndex(origin), shortcutsReady]);
  if (my !== seq || !settings.readLater) return;

  state.later = Boolean(all[key]);
  const toggle = $('later-toggle');
  toggle.setAttribute('aria-pressed', String(state.later));
  toggle.title = state.later ? 'In Read later. Click to remove it.' : 'Flag this page to come back to it';
  toggle.hidden = false;
  updateLaterHint();

  // Oldest first: the longest-pending items stay on top.
  const entries = Object.entries(all).sort((a, b) => a[1].addedAt - b[1].addedAt);
  $('later-heading').textContent = `Read later on this site (${entries.length})`;
  const shown = laterShowAll ? entries : entries.slice(0, LATER_VISIBLE);
  $('later').replaceChildren(...shown.map(([url, v]) => {
    const status = idx[url]?.status ?? 'unread';
    const statusLabel = idx[url]?.status === 'partial' ? 'Partly read' : STATUS_LABEL[status];
    const name = nice(v.title) || new URL(url).pathname;
    const link = el('a', { href: url, title: url }, name);
    link.addEventListener('click', (e) => {
      e.preventDefault();
      chrome.tabs.update(state.tab.id, { url });
    });
    const note = el('input', { type: 'text', class: 'note', placeholder: 'Add a note…', 'aria-label': `Note for ${name}` });
    note.value = v.note || '';
    note.addEventListener('change', () => setReadLater(url, true, { note: note.value.trim() }));
    return el('li', { class: url === key ? 'current' : '' },
      el('div', { class: 'row' },
        el('span', { class: `dot ${status}`, title: statusLabel, role: 'img', 'aria-label': statusLabel }),
        link,
        el('time', { datetime: new Date(v.addedAt).toISOString(), title: `Flagged on ${dateFmt.format(v.addedAt)}` },
          shortFmt.format(v.addedAt)),
        el('button', {
          type: 'button', class: 'icon-btn remove', title: 'Remove from Read later', 'aria-label': `Remove ${name} from Read later`,
          onclick: () => setReadLater(url, false),
        }, '✕')),
      note);
  }));

  const more = $('later-more');
  more.hidden = entries.length <= LATER_VISIBLE;
  more.textContent = laterShowAll ? 'Show fewer' : `Show all (${entries.length})`;

  const shortcut = shortcuts['toggle-read-later'];
  const keys = shortcut ? [' Press ', el('kbd', {}, shortcut), ' to flag the page you are on.'] : [];
  $('later-help').replaceChildren(...(entries.length
    ? ['Add more: right-click a link in the site\'s menu › ', el('strong', {}, 'Read later'), '.', ...keys]
    : ['No pages flagged yet. Use the ', el('strong', {}, '⚑ Read later'), ' button below, or right-click a link in the site\'s menu › ',
      el('strong', {}, 'Read later'), '.', ...keys]));
  $('later-section').hidden = false;
}

/** Reading a page does not take it off Read later: say so, since you may still need to apply it. */
function updateLaterHint() {
  const status = state.rec?.status;
  const show = state.later && (status === 'read' || status === 'changed');
  $('later-hint').hidden = !show;
  $('later-hint').textContent = show ? 'You have read it, and it stays in Read later until you remove it.' : '';
}

$('later-more').addEventListener('click', () => {
  laterShowAll = !laterShowAll;
  renderLater();
});

// Remember whether the Read later list is open or folded.
$('later-section').open = localStorage.getItem('laterOpen') !== 'false';
$('later-section').addEventListener('toggle', () => localStorage.setItem('laterOpen', String($('later-section').open)));

$('later-toggle').addEventListener('click', () => toggleReadLater(state.key, state.content?.title || state.tab.title));

// --- highlights --------------------------------------------------------------

// Which highlight has its note editor or link box open: { id, kind: 'note'|'link' }, or null.
let editing = null;
let noteTimer = 0;

async function renderHighlights() {
  const my = seq;
  const { tab, key, origin } = state;
  const [all, { pendingNote } = {}] = await Promise.all([getHighlights(origin), chrome.storage.session.get('pendingNote')]);
  const items = all[key]?.items ?? [];
  const found = items.length ? await applyHighlights(tab.id, paintable(items, settings)).catch(() => null) : {};
  if (my !== seq || !settings.highlights) return;

  if (pendingScroll && pendingScroll.url === key) {
    scrollToHighlight(tab.id, pendingScroll.item).catch(() => {});
    pendingScroll = null;
  }
  // Right-click › Highlight and add a note: open the editor of that highlight once it is listed.
  let focusNote = null;
  if (pendingNote?.url === key && settings.notes && items.some((h) => h.id === pendingNote.id)) {
    editing = { id: pendingNote.id, kind: 'note' };
    focusNote = pendingNote.id;
    chrome.storage.session.remove('pendingNote');
  }

  // Page order first; highlights whose text is gone go last.
  const pos = (h) => found?.[h.id] ?? Infinity;
  const sorted = [...items].sort((a, b) => pos(a) - pos(b) || a.createdAt - b.createdAt);
  $('hl-heading').textContent = `Highlights${items.length ? ` (${items.length})` : ''}`;
  $('hls').replaceChildren(...sorted.map((h) => {
    const missing = found && !(h.id in found);
    const noted = isNoted(h, settings);
    const editNote = settings.notes && editing?.id === h.id && editing.kind === 'note';
    const addLink = settings.obsidianLinks && editing?.id === h.id && editing.kind === 'link';
    const cls = ['hl', missing && 'missing', noted && 'noted'].filter(Boolean).join(' ');
    return el('li', { class: cls, 'data-id': h.id },
      el('q', {}, h.text),
      settings.notes && h.note && !editNote ? noteView(h, () => openEditor(h.id, 'note')) : null,
      editNote ? noteEditor(key, h) : null,
      settings.obsidianLinks && h.links?.length ? linkList(h, (link) => removeLink(key, h, link)) : null,
      addLink ? linkForm(key, h) : null,
      el('div', { class: 'meta' },
        noted ? el('span', { class: 'noted-mark', title: 'Has a note or links' }, '📝') : null,
        el('time', { datetime: new Date(h.createdAt).toISOString() }, shortFmt.format(h.createdAt)),
        missing ? el('span', { class: 'warn' }, 'Not found on the current page') : null,
        missing ? null : el('button', { type: 'button', class: 'link', onclick: () => scrollToHighlight(tab.id, h) }, 'Go to'),
        settings.notes && !editNote
          ? el('button', { type: 'button', class: 'link', onclick: () => openEditor(h.id, 'note') }, h.note ? 'Edit note' : 'Add note') : null,
        settings.obsidianLinks && !addLink
          ? el('button', { type: 'button', class: 'link', onclick: () => openEditor(h.id, 'link') }, 'Link Obsidian note') : null,
        el('button', { type: 'button', class: 'link', onclick: () => removeHighlight(key, h.id) }, 'Delete')));
  }));
  if (focusNote) $('hls').querySelector(`[data-id="${focusNote}"] textarea`)?.focus();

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
      el('h3', {}, el('a', { href: url, title: url, onclick: go(null) }, nice(v.title) || new URL(url).pathname)),
      el('ul', { class: 'hls' }, ...v.items.map((h) => el('li', { class: isNoted(h, settings) ? 'hl noted' : 'hl' },
        el('q', {}, h.text),
        settings.notes && h.note ? noteView(h) : null,
        settings.obsidianLinks && h.links?.length ? linkList(h) : null,
        el('div', { class: 'meta' },
          isNoted(h, settings) ? el('span', { class: 'noted-mark', title: 'Has a note or links' }, '📝') : null,
          el('time', {}, shortFmt.format(h.createdAt)),
          el('button', { type: 'button', class: 'link', onclick: go(h) }, 'Go to'))))),
    ];
  }));
  $('hl-section').hidden = false;
}

function openEditor(id, kind) {
  editing = { id, kind };
  renderHighlights().then(() => $('hls').querySelector(`[data-id="${id}"] ${kind === 'note' ? 'textarea' : 'input'}`)?.focus());
}

function closeEditor() {
  editing = null;
  renderHighlights();
}

const excerpt = (text) => (text.length > 60 ? `${text.slice(0, 57)}…` : text);

/** The note as written (Markdown source), clamped. Clicking it opens the editor. */
function noteView(h, onEdit) {
  const props = { class: 'hl-note' };
  if (onEdit) Object.assign(props, { role: 'button', tabindex: '0', title: 'Edit note', onclick: onEdit,
    onkeydown: (e) => { if (e.key === 'Enter') onEdit(); } });
  return el('div', props, h.note);
}

/** Note editor: saves as you type; Done or Escape closes it. An empty note is removed. */
function noteEditor(key, h) {
  const save = (value) => updateHighlight(key, h.id, { note: value });
  const status = el('span', { class: 'saved', role: 'status', 'aria-live': 'polite' });
  const area = el('textarea', {
    class: 'note-edit', rows: '4', placeholder: 'Write a note… Markdown works.', 'aria-label': `Note on “${excerpt(h.text)}”`,
    oninput: () => {
      clearTimeout(noteTimer);
      status.textContent = '';
      noteTimer = setTimeout(() => save(area.value).then(() => { status.textContent = 'Saved'; }), 400);
    },
    onkeydown: (e) => {
      if (e.key === 'Escape') { e.preventDefault(); done(); }
    },
  });
  area.value = h.note ?? '';
  const done = async () => {
    clearTimeout(noteTimer);
    await save(area.value);
    closeEditor();
  };
  return el('div', { class: 'editor' }, area,
    el('div', { class: 'editor-row' }, status, el('button', { type: 'button', class: 'btn small-btn', onclick: done }, 'Done')));
}

/** Links to Obsidian notes. They open the note in the Obsidian app. */
function linkList(h, onRemove) {
  return el('ul', { class: 'ob-links' }, ...h.links.filter((l) => isObsidianUri(l.url)).map((l) => el('li', {},
    el('a', { href: l.url, class: 'ob-link', title: l.path ? `Open ${l.path} in Obsidian` : 'Open in Obsidian' },
      el('span', { class: 'ob-icon', 'aria-hidden': 'true' }, '◆'), l.title),
    onRemove ? el('button', { type: 'button', class: 'icon-btn small', 'aria-label': `Remove link to ${l.title}`, onclick: () => onRemove(l) }, '✕') : null)));
}

const LINK_ERRORS = {
  empty: 'Paste a link to a note first.',
  format: 'Paste an obsidian:// link (in Obsidian, right-click a note › Copy Obsidian URL) or a [[Note name]].',
  vault: null, // built in linkForm: it has a button to open Settings
};

/** Box to paste an obsidian:// link or a [[wikilink]]. */
function linkForm(key, h) {
  const error = el('p', { class: 'form-error', role: 'alert' });
  const input = el('input', {
    type: 'text', class: 'link-input', placeholder: 'obsidian://… or [[Note name]]', 'aria-label': `Link an Obsidian note to “${excerpt(h.text)}”`,
    onkeydown: (e) => {
      if (e.key === 'Enter') { e.preventDefault(); add(); }
      if (e.key === 'Escape') { e.preventDefault(); closeEditor(); }
    },
  });
  const add = async () => {
    const res = parseObsidianLink(input.value, settings.obsidianVault);
    if (!res.ok) {
      error.replaceChildren(...(res.error === 'vault'
        ? ['To use [[links]], set your vault\'s name in ',
          el('button', { type: 'button', class: 'link', onclick: () => chrome.runtime.openOptionsPage() }, 'Settings'), '.']
        : [LINK_ERRORS[res.error]]));
      input.setAttribute('aria-invalid', 'true');
      input.focus();
      return;
    }
    const links = (h.links ?? []).filter((l) => l.url !== res.link.url);
    await updateHighlight(key, h.id, { links: [...links, res.link] });
    closeEditor();
  };
  return el('div', { class: 'editor' }, input, error,
    el('div', { class: 'editor-row' },
      el('button', { type: 'button', class: 'link', onclick: closeEditor }, 'Cancel'),
      el('button', { type: 'button', class: 'btn small-btn', onclick: add }, 'Add link')));
}

function removeLink(key, h, link) {
  return updateHighlight(key, h.id, { links: (h.links ?? []).filter((l) => l.url !== link.url) });
}

async function loadShortcuts() {
  for (const c of await chrome.commands.getAll()) if (c.shortcut) shortcuts[c.name] = c.shortcut;
}

async function renderHint(message) {
  await shortcutsReady;
  const cmd = { shortcut: shortcuts['highlight-selection'] };
  const hint = $('hl-hint');
  if (message) {
    hint.textContent = message;
    return;
  }
  hint.replaceChildren('Select text on the page, then click the button',
    ...(cmd?.shortcut ? [', press ', el('kbd', {}, cmd.shortcut)] : []),
    ' or right-click it.');
}

$('hl-add').addEventListener('click', async () => {
  const res = await highlightSelection(state.tab);
  renderHint(res.ok ? '' : 'Select some text on the page first.');
});

chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && 'settings' in changes) {
    refresh();
    return;
  }
  // Don't rebuild the list under the cursor while a note or link is being typed (the page is repainted by the worker).
  if (area === 'local' && state.origin && `hl:${state.origin}` in changes && settings.highlights
    && !document.activeElement?.closest('#hls .editor')) renderHighlights();
  if (area === 'session' && changes.pendingNote?.newValue?.url === state.key && settings.highlights) renderHighlights();
  if (area === 'local' && state.origin && `index:${state.origin}` in changes && state.content) renderSiteList();
  if (area === 'local' && state.origin && (`later:${state.origin}` in changes || `index:${state.origin}` in changes)
    && !$('untrack').hidden && settings.readLater) {
    // Don't rebuild the list under the cursor while a note is being typed.
    if (!document.activeElement?.classList.contains('note')) renderLater();
  }
  if (area === 'local' && state.key && `sec:${state.key}` in changes && state.content
    && state.rec?.status !== 'dismissed') renderSections();
});

const shortcutsReady = loadShortcuts();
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

$('open-settings').addEventListener('click', () => chrome.runtime.openOptionsPage());

/** Features switched off in Settings leave no trace in the panel: no section, button or legend row. */
function applyFeatureVisibility() {
  for (const node of document.querySelectorAll('[data-feature]')) node.hidden = !settings[node.dataset.feature];
}

$('only-changes').addEventListener('change', () => state.rec && state.content && renderDiff());

// --- keep in sync with the browser ----------------------------------------

chrome.tabs.onActivated.addListener(() => { if (pinnedTabId === null) refresh(); });
chrome.tabs.onUpdated.addListener((tabId, info) => {
  if ((info.status === 'complete' || info.url) && tabId === state.tab?.id) refresh();
});

refresh();
