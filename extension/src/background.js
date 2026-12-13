import { originOf, normalizeUrl, originPattern } from './lib/url.js';
import {
  isTracked, getSites, getPage, getIndex, getSettings, getHighlights, getSectionMarks, setPageStatus, hashBlocks, syncPartial,
} from './lib/store.js';
import { extractFromTab } from './lib/extract.js';
import { setBadge } from './lib/badge.js';
import { markTab } from './lib/marks.js';
import { applyHighlights, highlightSelection } from './lib/highlights.js';
import { splitSections, sectionStatuses, markSectionsInTab } from './lib/sections.js';

const MENU_ID = 'highlight-selection';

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
  if ('settings' in changes) refreshTabs(null, markSiteLinks);
  for (const k of Object.keys(changes)) {
    if (k.startsWith('index:')) refreshTabs(k.slice(6), markSiteLinks);
    if (k.startsWith('hl:')) refreshTabs(k.slice(3), paintHighlights);
    if (k.startsWith('sec:')) refreshTabs(originOf(k.slice(4)), (tabId, url) => (normalizeUrl(url) === k.slice(4) ? paintSections(tabId, url) : Promise.resolve()));
  }
});

// Highlighting: right-click menu on tracked sites, and a keyboard shortcut.
chrome.runtime.onInstalled.addListener(() => syncMenu());
chrome.contextMenus.onClicked.addListener((info, tab) => {
  if (info.menuItemId === MENU_ID && tab) highlightSelection(tab).catch((e) => console.warn('highlight', e));
});
chrome.commands.onCommand.addListener((command, tab) => {
  if (command === 'highlight-selection' && tab) highlightSelection(tab).catch((e) => console.warn('highlight', e));
});

/** Show "Highlight selection" in the right-click menu only on tracked sites. */
let menuSync = Promise.resolve();
function syncMenu() {
  menuSync = menuSync.then(async () => {
    const patterns = Object.keys(await getSites()).map(originPattern);
    await chrome.contextMenus.removeAll();
    if (!patterns.length) return;
    await chrome.contextMenus.create({
      id: MENU_ID, title: 'Highlight selection', contexts: ['selection'], documentUrlPatterns: patterns,
    });
  }).catch((e) => console.warn('syncMenu', e));
  return menuSync;
}

async function checkTab(tabId, url) {
  const origin = originOf(url);
  if (!origin || !(await isTracked(origin))) return setBadge(tabId, null);

  markSiteLinks(tabId, url).catch((e) => console.warn('markSiteLinks', e));
  paintHighlights(tabId, url).catch((e) => console.warn('paintHighlights', e));

  const key = normalizeUrl(url);
  const [rec, secMarks] = await Promise.all([getPage(key), getSectionMarks(key)]);
  if (rec?.status === 'dismissed') return setBadge(tabId, 'dismissed');
  const hasSections = Object.keys(secMarks).length > 0;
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
  const { markLinks } = await getSettings();
  const statuses = {};
  if (markLinks) {
    for (const [u, v] of Object.entries(await getIndex(originOf(url)))) statuses[u] = v.status;
  }
  await markTab(tabId, statuses);
}

/** Paint the saved highlights of the page open in a tab. */
async function paintHighlights(tabId, url) {
  const all = await getHighlights(originOf(url));
  await applyHighlights(tabId, all[normalizeUrl(url)]?.items ?? []);
}

/** Mark the sections read (or changed since marked) next to their headings in the page. */
async function paintSections(tabId, url, blocks = null, marks = null) {
  const key = normalizeUrl(url);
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
