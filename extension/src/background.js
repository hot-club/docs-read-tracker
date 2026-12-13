import { originOf, normalizeUrl, originPattern } from './lib/url.js';
import {
  isTracked, getSites, getPage, getIndex, getSettings, getHighlights, getSectionMarks, setPageStatus, hashBlocks, syncPartial,
  getReadLater, toggleReadLater,
} from './lib/store.js';
import { extractFromTab } from './lib/extract.js';
import { setBadge } from './lib/badge.js';
import { markTab } from './lib/marks.js';
import { applyHighlights, highlightSelection, paintable } from './lib/highlights.js';
import { splitSections, sectionStatuses, markSectionsInTab } from './lib/sections.js';

const MENU_ID = 'highlight-selection';
const LATER_MENU_ID = 'read-later-link';
const NOTE_MENU_ID = 'highlight-with-note';

// Clicking the toolbar icon opens the side panel.
chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(console.error);

// Check tracked pages on load and on SPA navigations (URL change without reload).
chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
  if (changeInfo.status === 'complete' || changeInfo.url) {
    checkTab(tabId, tab.url).catch((e) => console.warn('checkTab', e));
  }
});

chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== 'local') return;
  if ('sites' in changes) syncMenu();
  // Read/changed pages or the setting changed: refresh the menu marks in open tabs of that site.
  if ('settings' in changes) {
    syncMenu();
    refreshTabs(null, markSiteLinks);
    refreshTabs(null, paintHighlights);
    refreshTabs(null, (tabId, url) => paintSections(tabId, url));
  }
  for (const k of Object.keys(changes)) {
    if (k.startsWith('index:')) refreshTabs(k.slice(6), markSiteLinks);
    if (k.startsWith('later:')) refreshTabs(k.slice(6), markSiteLinks);
    if (k.startsWith('hl:')) refreshTabs(k.slice(3), paintHighlights);
    if (k.startsWith('sec:')) refreshTabs(originOf(k.slice(4)), (tabId, url) => (normalizeUrl(url) === k.slice(4) ? paintSections(tabId, url) : Promise.resolve()));
  }
});

// Highlighting: right-click menu on tracked sites, and a keyboard shortcut.
chrome.runtime.onInstalled.addListener(() => syncMenu());
chrome.contextMenus.onClicked.addListener((info, tab) => {
  if (info.menuItemId === MENU_ID && tab) highlightSelection(tab).catch((e) => console.warn('highlight', e));
  if (info.menuItemId === NOTE_MENU_ID && tab) {
    // Opening the side panel needs the user's click: call it before anything is awaited.
    chrome.sidePanel.open({ tabId: tab.id }).catch((e) => console.warn('open panel', e));
    highlightSelection(tab, { withNote: true }).catch((e) => console.warn('highlight', e));
  }
  if (info.menuItemId === LATER_MENU_ID && tab) toggleLaterFromLink(tab, info.linkUrl).catch((e) => console.warn('read later', e));
});

/** Right-click on a link of a tracked site: flag (or unflag) the linked page as "read later". */
// Exposed for the end-to-end tests: right-click menus cannot be clicked in automation.
globalThis.__drtTest = {
  toggleLaterFromLink: (tab, linkUrl) => toggleLaterFromLink(tab, linkUrl),
  toggleLaterForTab: (tab) => toggleLaterForTab(tab),
  highlightWithNote: (tab) => highlightSelection(tab, { withNote: true }),
};

async function toggleLaterFromLink(tab, linkUrl) {
  const url = normalizeUrl(linkUrl);
  if (!url || !(await isTracked(originOf(url)))) return;
  // The link's own text is the best title we have for a page that may never have been opened.
  const [{ result: title } = {}] = await chrome.scripting.executeScript({
    target: { tabId: tab.id },
    // Several links can point to the same page (top bar "API", sidebar "API reference"): keep the most descriptive text.
    func: (href) => [...document.querySelectorAll('a[href]')]
      .filter((x) => x.href === href)
      .map((a) => [...a.childNodes].filter((n) => !n.classList?.contains('drt-mark')).map((n) => n.textContent).join('')
        .replace(/\s+/g, ' ').trim())
      .reduce((best, t) => (t.length > best.length ? t : best), ''),
    args: [linkUrl],
  }).catch(() => []);
  await toggleReadLater(url, title || '');
}
chrome.commands.onCommand.addListener(async (command, tab) => {
  if (!tab) return;
  const settings = await getSettings();
  if (command === 'highlight-selection' && settings.highlights) highlightSelection(tab).catch((e) => console.warn('highlight', e));
  if (command === 'toggle-read-later' && settings.readLater) toggleLaterForTab(tab).catch((e) => console.warn('read later', e));
});

/** Keyboard shortcut: flag (or unflag) the page open in the tab. */
async function toggleLaterForTab(tab) {
  const url = normalizeUrl(tab.url ?? '');
  if (!url || !(await isTracked(originOf(url)))) return;
  await toggleReadLater(url, tab.title || '');
}

/** Right-click menu items, only on tracked sites and only for the features that are on. */
let menuSync = Promise.resolve();
function syncMenu() {
  menuSync = menuSync.then(async () => {
    const [sites, settings] = await Promise.all([getSites(), getSettings()]);
    const patterns = Object.keys(sites).map(originPattern);
    await chrome.contextMenus.removeAll();
    if (!patterns.length) return;
    if (settings.highlights) {
      await chrome.contextMenus.create({
        id: MENU_ID, title: 'Highlight selection', contexts: ['selection'], documentUrlPatterns: patterns,
      });
      if (settings.notes) {
        await chrome.contextMenus.create({
          id: NOTE_MENU_ID, title: 'Highlight and add a note', contexts: ['selection'], documentUrlPatterns: patterns,
        });
      }
    }
    if (settings.readLater) {
      await chrome.contextMenus.create({
        id: LATER_MENU_ID, title: 'Read later: flag / unflag this page', contexts: ['link'],
        documentUrlPatterns: patterns, targetUrlPatterns: patterns,
      });
    }
  }).catch((e) => console.warn('syncMenu', e));
  return menuSync;
}

async function checkTab(tabId, url) {
  const origin = originOf(url);
  if (!origin || !(await isTracked(origin))) return setBadge(tabId, null);

  markSiteLinks(tabId, url).catch((e) => console.warn('markSiteLinks', e));
  paintHighlights(tabId, url).catch((e) => console.warn('paintHighlights', e));

  const key = normalizeUrl(url);
  const [rec, secMarks, settings] = await Promise.all([getPage(key), getSectionMarks(key), getSettings()]);
  if (rec?.status === 'dismissed') return setBadge(tabId, 'dismissed');
  const hasSections = settings.sections && Object.keys(secMarks).length > 0;
  if (!rec) await setBadge(tabId, hasSections ? 'partial' : 'unread');
  if (!rec && !hasSections) return;

  const content = await extractFromTab(tabId);
  // Ignore stale results if the tab navigated while we were extracting.
  if (!content || normalizeUrl(content.url) !== key) return;
  if (hasSections) {
    const total = await paintSections(tabId, url, content.blocks, secMarks);
    // Also fills in the "partly read" entry for sections marked before that status existed.
    if (!rec) await syncPartial(key, { title: content.title, total, marks: secMarks });
  }
  if (!rec) return;

  const hash = await hashBlocks(content.blocks);
  const status = hash === rec.hash ? 'read' : 'changed';
  await setPageStatus(key, status);
  await setBadge(tabId, status);
  chrome.runtime.sendMessage({ type: 'status-updated', tabId, url: key }).catch(() => {});
}

/** Mark read/changed pages in the navigation of one tab. */
async function markSiteLinks(tabId, url) {
  const settings = await getSettings();
  const statuses = {};
  const later = {};
  if (settings.markLinks) {
    const origin = originOf(url);
    const [idx, lat] = await Promise.all([getIndex(origin), settings.readLater ? getReadLater(origin) : {}]);
    for (const [u, v] of Object.entries(idx)) {
      // "Partly read" comes from ticked sections: hidden while that feature is off.
      if (v.status !== 'partial' || settings.sections) statuses[u] = v.status;
    }
    for (const u of Object.keys(lat)) later[u] = true;
  }
  await markTab(tabId, statuses, later);
}

/** Paint the saved highlights of the page open in a tab. */
async function paintHighlights(tabId, url) {
  const [all, settings] = await Promise.all([getHighlights(originOf(url)), getSettings()]);
  await applyHighlights(tabId, settings.highlights ? paintable(all[normalizeUrl(url)]?.items ?? [], settings) : []);
}

/** Mark the sections read (or changed since marked) next to their headings in the page. */
async function paintSections(tabId, url, blocks = null, marks = null) {
  const key = normalizeUrl(url);
  if (!(await getSettings()).sections) {
    await markSectionsInTab(tabId, []);
    return 0;
  }
  marks ??= await getSectionMarks(key);
  blocks ??= (await extractFromTab(tabId))?.blocks ?? [];
  const sections = splitSections(blocks);
  const hashes = await Promise.all(sections.map((s) => hashBlocks(s.blocks)));
  const statuses = sectionStatuses(sections, hashes, marks);
  const list = sections
    .map((s, i) => ({ title: s.title, occurrence: s.occurrence, status: statuses[i], intro: s.occurrence === 0 }))
    .filter((s) => s.status !== 'unread' && !s.intro);
  await markSectionsInTab(tabId, list);
  return sections.length;
}

/** Run fn on every open tab of a tracked site (or of all tracked sites if origin is null). */
async function refreshTabs(origin, fn) {
  for (const tab of await chrome.tabs.query({})) {
    const o = originOf(tab.url);
    if (!o || (origin && o !== origin) || tab.discarded) continue;
    if (!(await isTracked(o))) continue;
    fn(tab.id, tab.url).catch(() => {});
  }
}
