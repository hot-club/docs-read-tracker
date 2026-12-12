import { originOf, normalizeUrl } from './lib/url.js';
import { isTracked, getPage, setPageStatus, hashBlocks } from './lib/store.js';
import { extractFromTab } from './lib/extract.js';
import { setBadge } from './lib/badge.js';

// Clicking the toolbar icon opens the side panel.
chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(console.error);

// Check tracked pages on load and on SPA navigations (URL change without reload).
chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
  if (changeInfo.status === 'complete' || changeInfo.url) {
    checkTab(tabId, tab.url).catch((e) => console.warn('checkTab', e));
  }
});

async function checkTab(tabId, url) {
  const origin = originOf(url);
  if (!origin || !(await isTracked(origin))) return setBadge(tabId, null);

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
