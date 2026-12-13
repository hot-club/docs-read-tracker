import { originOf, normalizeUrl } from './lib/url.js';
import { isTracked, getPage, getIndex, getSettings, setPageStatus, hashBlocks } from './lib/store.js';
import { extractFromTab } from './lib/extract.js';
import { setBadge } from './lib/badge.js';
import { markTab } from './lib/marks.js';

// Clicking the toolbar icon opens the side panel.
chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(console.error);

// Check tracked pages on load and on SPA navigations (URL change without reload).
chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
  if (changeInfo.status === 'complete' || changeInfo.url) {
    checkTab(tabId, tab.url).catch((e) => console.warn('checkTab', e));
  }
});

// Read/changed pages or the setting changed: refresh the marks in open tabs of that site.
chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== 'local') return;
  const origins = Object.keys(changes).filter((k) => k.startsWith('index:')).map((k) => k.slice(6));
  if ('settings' in changes) refreshMarks(null);
  else for (const origin of origins) refreshMarks(origin);
});

async function checkTab(tabId, url) {
  const origin = originOf(url);
  if (!origin || !(await isTracked(origin))) return setBadge(tabId, null);

  markSiteLinks(tabId, origin).catch((e) => console.warn('markSiteLinks', e));

  const key = normalizeUrl(url);
  const rec = await getPage(key);
  if (!rec) return setBadge(tabId, 'unread');

  const content = await extractFromTab(tabId);
  // Ignore stale results if the tab navigated while we were extracting.
  if (!content || normalizeUrl(content.url) !== key) return;

  const hash = await hashBlocks(content.blocks);
  const status = hash === rec.hash ? 'read' : 'changed';
  await setPageStatus(key, status);
  await setBadge(tabId, status);
  chrome.runtime.sendMessage({ type: 'status-updated', tabId, url: key }).catch(() => {});
}

/** Mark read/changed pages in the navigation of one tab. */
async function markSiteLinks(tabId, origin) {
  const { markLinks } = await getSettings();
  const statuses = {};
  if (markLinks) {
    for (const [url, v] of Object.entries(await getIndex(origin))) statuses[url] = v.status;
  }
  await markTab(tabId, statuses);
}

/** Refresh the marks in every open tab of a tracked site (or of all tracked sites if origin is null). */
async function refreshMarks(origin) {
  for (const tab of await chrome.tabs.query({})) {
    const o = originOf(tab.url);
    if (!o || (origin && o !== origin) || tab.discarded) continue;
    if (!(await isTracked(o))) continue;
    markSiteLinks(tab.id, o).catch(() => {});
  }
}
