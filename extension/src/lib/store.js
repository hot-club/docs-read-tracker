// Persistence in chrome.storage.local.
//   sites            -> { [origin]: { addedAt } }
//   index:<origin>   -> { [pageKey]: { title, readAt, status } }   (small, for lists)
//   page:<pageKey>   -> full snapshot { url, title, blocks, hash, readAt, firstReadAt, readCount, status, checkedAt }
//   settings         -> { markLinks }
import { originPattern } from './url.js';

const pageKey = (url) => `page:${url}`;
const indexKey = (origin) => `index:${origin}`;

export async function getSites() {
  const { sites = {} } = await chrome.storage.local.get('sites');
  return sites;
}

export async function addSite(origin) {
  const sites = await getSites();
  sites[origin] = { addedAt: sites[origin]?.addedAt ?? Date.now() };
  await chrome.storage.local.set({ sites });
}

export async function removeSite(origin) {
  const sites = await getSites();
  delete sites[origin];
  await chrome.storage.local.set({ sites });
}

/** A site is tracked when the user opted in AND the host permission is still granted. */
export async function isTracked(origin) {
  const sites = await getSites();
  if (!sites[origin]) return false;
  return chrome.permissions.contains({ origins: [originPattern(origin)] });
}

export async function getPage(url) {
  const k = pageKey(url);
  const r = await chrome.storage.local.get(k);
  return r[k] ?? null;
}

export async function getIndex(origin) {
  const k = indexKey(origin);
  const r = await chrome.storage.local.get(k);
  return r[k] ?? {};
}

async function updateIndex(url, rec) {
  const origin = new URL(url).origin;
  const idx = await getIndex(origin);
  if (rec) idx[url] = { title: rec.title, readAt: rec.readAt, status: rec.status };
  else delete idx[url];
  await chrome.storage.local.set({ [indexKey(origin)]: idx });
}

/** Save (or replace) the snapshot of a page the user has just read. */
export async function savePage(url, { title, blocks, hash }) {
  const prev = await getPage(url);
  const now = Date.now();
  const rec = {
    url, title, blocks, hash,
    readAt: now,
    firstReadAt: prev?.firstReadAt ?? now,
    readCount: (prev?.readCount ?? 0) + 1,
    status: 'read',
    checkedAt: now,
  };
  await chrome.storage.local.set({ [pageKey(url)]: rec });
  await updateIndex(url, rec);
  return rec;
}

/** Record the result of comparing the live page with the snapshot ('read' | 'changed'). */
export async function setPageStatus(url, status) {
  const rec = await getPage(url);
  if (!rec) return null;
  rec.status = status;
  rec.checkedAt = Date.now();
  await chrome.storage.local.set({ [pageKey(url)]: rec });
  await updateIndex(url, rec);
  return rec;
}

export async function forgetPage(url) {
  await chrome.storage.local.remove(pageKey(url));
  await updateIndex(url, null);
}

export async function exportAll() {
  return chrome.storage.local.get(null);
}

/** SHA-256 of the block list, used to detect changes cheaply. */
export async function hashBlocks(blocks) {
  const data = new TextEncoder().encode(blocks.map((b) => `${b.t}\u0001${b.x}`).join('\u0002'));
  const digest = await crypto.subtle.digest('SHA-256', data);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

// settings -> { markLinks: boolean }
const DEFAULT_SETTINGS = { markLinks: true };

export async function getSettings() {
  const { settings = {} } = await chrome.storage.local.get('settings');
  return { ...DEFAULT_SETTINGS, ...settings };
}

export async function setSettings(patch) {
  const settings = { ...(await getSettings()), ...patch };
  await chrome.storage.local.set({ settings });
  return settings;
}
