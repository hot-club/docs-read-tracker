// Persistence in chrome.storage.local.
//   sites            -> { [origin]: { addedAt } }
//   index:<origin>   -> { [pageKey]: { title, readAt, status, sections?, total? } }
//                     (small, for lists; status read|changed|dismissed|partial — partial = no snapshot, some sections marked)
//   page:<pageKey>   -> full snapshot { url, title, blocks, hash, readAt, firstReadAt, readCount, status, checkedAt }
//   settings         -> feature switches, see DEFAULT_SETTINGS
//   hl:<origin>      -> highlights per page (see below)
//   sec:<pageKey>    -> sections of a page marked as read (see below)
//   later:<origin>   -> pages flagged "read later" (see below)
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

/**
 * Mark a page as dismissed: looked at, not interesting. A snapshot taken earlier
 * (if the page had been read) is kept, so the dismissal can be undone.
 */
export async function dismissPage(url, title) {
  const prev = await getPage(url);
  const now = Date.now();
  // Dismissing takes the page off Read later; keep the entry so Undo dismiss can bring it back.
  const later = (await getReadLater(new URL(url).origin))[url];
  const rec = { ...prev, url, title: title || prev?.title, status: 'dismissed', dismissedAt: now, readAt: prev?.readAt ?? now };
  if (later) rec.laterBefore = later;
  else delete rec.laterBefore;
  await chrome.storage.local.set({ [pageKey(url)]: rec });
  await updateIndex(url, { ...rec, readAt: now });
  await setReadLater(url, false);
  return rec;
}

/** Undo a dismissal: back to read (if it had a snapshot) or to not read. */
export async function undismissPage(url) {
  const rec = await getPage(url);
  const later = rec?.laterBefore;
  if (later) await setReadLater(url, true, later, later.addedAt);
  if (!rec?.hash) return forgetPage(url);
  delete rec.dismissedAt;
  delete rec.laterBefore;
  rec.status = 'read';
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
  const title = (await getIndex(new URL(url).origin))[url]?.title;
  await chrome.storage.local.remove(pageKey(url));
  await updateIndex(url, null);
  // Sections marked as read survive: the page goes back to "partly read".
  await syncPartial(url, { title });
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

// settings -> which features are on. Turning one off hides it everywhere; its data is kept.
export const DEFAULT_SETTINGS = {
  markLinks: true, // marks in the site's own menu
  sections: true, // tick sections one by one; "partly read" pages
  highlights: true, // highlight text on the page
  readLater: true, // flag pages to read later
  notes: true, // a note (Markdown) on each highlight
  obsidianLinks: true, // links from highlights to Obsidian notes
  obsidianVault: '', // vault name, to turn [[wikilinks]] into obsidian:// links (not a switch)
};

export async function getSettings() {
  const { settings = {} } = await chrome.storage.local.get('settings');
  return { ...DEFAULT_SETTINGS, ...settings };
}

export async function setSettings(patch) {
  const settings = { ...(await getSettings()), ...patch };
  await chrome.storage.local.set({ settings });
  return settings;
}

// hl:<origin> -> { [pageKey]: { title, items: [{ id, text, prefix, suffix, createdAt, note?, links?, updatedAt? }] } }
//   note:  Markdown text written by the user.
//   links: [{ url, title, path }] obsidian:// links to notes in a vault (see obsidian.js).
const hlKey = (origin) => `hl:${origin}`;

export async function getHighlights(origin) {
  const k = hlKey(origin);
  const r = await chrome.storage.local.get(k);
  return r[k] ?? {};
}

export async function addHighlight(url, title, { text, prefix, suffix }, id = crypto.randomUUID()) {
  const origin = new URL(url).origin;
  const all = await getHighlights(origin);
  const entry = (all[url] ??= { title, items: [] });
  if (title) entry.title = title;
  const item = { id, text, prefix, suffix, createdAt: Date.now() };
  entry.items.push(item);
  await chrome.storage.local.set({ [hlKey(origin)]: all });
  return item;
}

/** Change a highlight's note or links. An empty note or link list is removed. Resolves to the item, or null. */
export async function updateHighlight(url, id, patch) {
  const origin = new URL(url).origin;
  const all = await getHighlights(origin);
  const item = all[url]?.items.find((h) => h.id === id);
  if (!item) return null;
  Object.assign(item, patch, { updatedAt: Date.now() });
  if (!item.note?.trim()) delete item.note;
  if (!item.links?.length) delete item.links;
  await chrome.storage.local.set({ [hlKey(origin)]: all });
  return item;
}

export async function removeHighlight(url, id) {
  const origin = new URL(url).origin;
  const all = await getHighlights(origin);
  if (!all[url]) return;
  all[url].items = all[url].items.filter((h) => h.id !== id);
  if (!all[url].items.length) delete all[url];
  await chrome.storage.local.set({ [hlKey(origin)]: all });
}

// sec:<pageKey> -> { [sectionId]: { hash, readAt } }   sections of a page marked as read
const secKey = (url) => `sec:${url}`;

export async function getSectionMarks(url) {
  const k = secKey(url);
  const r = await chrome.storage.local.get(k);
  return r[k] ?? {};
}

/**
 * Mark a section as read (with the hash of its current content), or unmark it (hash = null).
 * opts: { title, total } of the page, used for its "partly read" entry in the site list.
 */
export async function setSectionMark(url, id, hash, opts = {}) {
  const marks = await getSectionMarks(url);
  if (hash) marks[id] = { hash, readAt: Date.now() };
  else delete marks[id];
  if (Object.keys(marks).length) await chrome.storage.local.set({ [secKey(url)]: marks });
  else await chrome.storage.local.remove(secKey(url));
  await syncPartial(url, { ...opts, marks });
}

/**
 * A page without a snapshot (not marked as read, not dismissed) is "partly read"
 * while at least one of its sections is marked. Keeps its site-index entry in sync.
 * Pages that are read, changed or dismissed keep their own status.
 */
export async function syncPartial(url, { title, total, marks } = {}) {
  if (await getPage(url)) return;
  marks ??= await getSectionMarks(url);
  const origin = new URL(url).origin;
  const idx = await getIndex(origin);
  const prev = idx[url];
  const n = Object.keys(marks).length;
  if (!n) {
    if (!prev) return;
    delete idx[url];
  } else {
    const readAt = Math.max(...Object.values(marks).map((m) => m.readAt));
    const next = {
      title: title || prev?.title || url, readAt, status: 'partial', sections: n, total: total ?? prev?.total,
    };
    if (prev && JSON.stringify(prev) === JSON.stringify(next)) return;
    idx[url] = next;
  }
  await chrome.storage.local.set({ [indexKey(origin)]: idx });
}

// later:<origin> -> { [pageKey]: { title, addedAt, note } }
// Pages to come back to and work through: independent of the read status, so a page
// can be read (or partly read) and still flagged until the user clears it.
const laterKey = (origin) => `later:${origin}`;

export async function getReadLater(origin) {
  const k = laterKey(origin);
  const r = await chrome.storage.local.get(k);
  return r[k] ?? {};
}

/** Flag (on = true) or unflag a page as "read later". patch: { title?, note? } */
export async function setReadLater(url, on, patch = {}, addedAt = undefined) {
  const origin = new URL(url).origin;
  const all = await getReadLater(origin);
  if (!on && !all[url]) return;
  if (on) {
    const prev = all[url];
    all[url] = {
      title: patch.title || prev?.title || url,
      addedAt: prev?.addedAt ?? addedAt ?? Date.now(),
      note: patch.note ?? prev?.note ?? '',
    };
  } else {
    delete all[url];
  }
  await chrome.storage.local.set({ [laterKey(origin)]: all });
}

export async function toggleReadLater(url, title) {
  const on = !(await getReadLater(new URL(url).origin))[url];
  await setReadLater(url, on, { title });
  return on;
}
