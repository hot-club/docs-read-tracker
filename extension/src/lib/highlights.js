// Highlights the user makes on pages of tracked sites.
//
// A highlight is stored as a text quote: the selected text plus a few characters
// before and after it, with whitespace collapsed. On every visit the quote is
// searched in the page again, so it survives re-renders and layout changes, and
// it is reported as missing if the text is no longer there.
//
// Highlights are painted with the CSS Custom Highlight API, which does not
// modify the page's DOM: the site keeps working and change detection is unaffected.
import { originOf, normalizeUrl } from './url.js';
import { isTracked, addHighlight } from './store.js';

/** True when a highlight has a note or links that are shown (their features are on). */
export const isNoted = (h, settings) => Boolean((settings.notes && h.note?.trim()) || (settings.obsidianLinks && h.links?.length));

/** What the page needs to paint: the quote, and whether it gets the "noted" tone. */
export const paintable = (items, settings) => items.map(({ id, text, prefix, suffix, ...h }) => ({
  id, text, prefix, suffix, noted: isNoted(h, settings),
}));

/**
 * Injected with chrome.scripting.executeScript, so it must be self-contained.
 * @param {'capture'|'apply'|'scroll'} cmd
 *   capture: returns { text, prefix, suffix } for the current selection, or null.
 *   apply:   paints the given highlights; returns { [id]: position } for those found.
 *   scroll:  scrolls to one highlight and flashes it; returns true if found.
 */
export function highlighter(cmd, arg) {
  const NAME = 'drt-highlight';
  const FOCUS = 'drt-highlight-focus';
  const NOTED = 'drt-highlight-noted'; // highlights with a note or links: a blue tone, underlined
  const CONTEXT = 40;
  if (!globalThis.CSS?.highlights || !document.body) return null;
  const state = (globalThis.__drtHighlights ??= { items: [], observer: null, timer: 0 });

  // Text model: every text node under <body>, with whitespace runs collapsed to one space.
  function model() {
    const nodes = [];
    const starts = [];
    let raw = '';
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT, {
      acceptNode: (n) => (n.parentElement?.closest('script, style, noscript, template, textarea')
        ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT),
    });
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      nodes.push(n);
      starts.push(raw.length);
      raw += n.data;
    }
    const rawToNorm = new Int32Array(raw.length + 1);
    const normToRaw = new Int32Array(raw.length + 1);
    let norm = '';
    for (let i = 0; i < raw.length; i++) {
      rawToNorm[i] = norm.length;
      const c = raw[i];
      if (/\s/.test(c)) {
        if (norm.length && norm[norm.length - 1] !== ' ') { normToRaw[norm.length] = i; norm += ' '; }
      } else {
        normToRaw[norm.length] = i;
        norm += c;
      }
    }
    rawToNorm[raw.length] = norm.length;
    return { nodes, starts, raw, norm, rawToNorm, normToRaw };
  }

  function pointAt(m, rawOffset) {
    let lo = 0;
    let hi = m.starts.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (m.starts[mid] <= rawOffset) lo = mid; else hi = mid - 1;
    }
    return [m.nodes[lo], rawOffset - m.starts[lo]];
  }

  function common(a, b, fromEnd) {
    let n = 0;
    while (n < a.length && n < b.length
      && (fromEnd ? a[a.length - 1 - n] === b[b.length - 1 - n] : a[n] === b[n])) n++;
    return n;
  }

  // Position (in the normalized text) of the best match for a quote, or -1.
  function locate(m, h) {
    let best = -1;
    let bestScore = -1;
    for (let i = m.norm.indexOf(h.text); i !== -1; i = m.norm.indexOf(h.text, i + 1)) {
      const before = m.norm.slice(Math.max(0, i - h.prefix.length), i);
      const after = m.norm.slice(i + h.text.length, i + h.text.length + h.suffix.length);
      const score = common(before, h.prefix, true) + common(after, h.suffix, false);
      if (score > bestScore) { best = i; bestScore = score; }
    }
    return best;
  }

  function rangeFor(m, start, h) {
    const rawStart = m.normToRaw[start];
    const rawEnd = m.normToRaw[start + h.text.length - 1] + 1;
    const range = new Range();
    range.setStart(...pointAt(m, rawStart));
    range.setEnd(...pointAt(m, rawEnd));
    return range;
  }

  function ensureStyle() {
    if (document.getElementById('drt-highlight-style')) return;
    const style = document.createElement('style');
    style.id = 'drt-highlight-style';
    style.textContent = `
      ::highlight(${NAME}) { background-color: #fde047; color: #1f2328; }
      ::highlight(${NOTED}) { background-color: #bae6fd; color: #1f2328; text-decoration: underline 2px #0b57d0; }
      ::highlight(${FOCUS}) { background-color: #f59e0b; color: #1f2328; }`;
    (document.head || document.documentElement).append(style);
  }

  function paint() {
    const m = model();
    const found = {};
    const ranges = { [NAME]: [], [NOTED]: [] };
    for (const h of state.items) {
      const at = locate(m, h);
      if (at < 0) continue;
      found[h.id] = at;
      ranges[h.noted ? NOTED : NAME].push(rangeFor(m, at, h));
    }
    for (const [name, list] of Object.entries(ranges)) {
      if (list.length) CSS.highlights.set(name, new Highlight(...list));
      else CSS.highlights.delete(name);
    }
    return found;
  }

  if (cmd === 'capture') {
    const sel = getSelection();
    if (!sel || sel.isCollapsed || !sel.rangeCount) return null;
    const range = sel.getRangeAt(0);
    const m = model();
    let rawStart = -1;
    let rawEnd = -1;
    m.nodes.forEach((n, i) => {
      if (!range.intersectsNode(n)) return;
      const s = m.starts[i] + (n === range.startContainer ? range.startOffset : 0);
      const e = m.starts[i] + (n === range.endContainer ? range.endOffset : n.length);
      if (rawStart < 0) rawStart = s;
      rawEnd = e;
    });
    if (rawStart < 0 || rawEnd <= rawStart) return null;
    let s = m.rawToNorm[rawStart];
    let e = m.rawToNorm[rawEnd];
    while (s < e && m.norm[s] === ' ') s++;
    while (e > s && m.norm[e - 1] === ' ') e--;
    if (e <= s) return null;
    sel.removeAllRanges();
    return {
      text: m.norm.slice(s, Math.min(e, s + 5000)),
      prefix: m.norm.slice(Math.max(0, s - CONTEXT), s),
      suffix: m.norm.slice(e, e + CONTEXT),
    };
  }

  if (cmd === 'apply') {
    state.items = arg || [];
    if (state.items.length) ensureStyle();
    const found = paint();
    // Docs sites often re-render content after load: re-anchor on DOM changes.
    if (state.items.length && !state.observer) {
      state.observer = new MutationObserver(() => {
        clearTimeout(state.timer);
        state.timer = setTimeout(paint, 300);
      });
      state.observer.observe(document.body, { childList: true, subtree: true, characterData: true });
    } else if (!state.items.length && state.observer) {
      state.observer.disconnect();
      state.observer = null;
    }
    return found;
  }

  if (cmd === 'scroll') {
    const m = model();
    const at = locate(m, arg);
    if (at < 0) return false;
    const range = rangeFor(m, at, arg);
    ensureStyle();
    (range.startContainer.parentElement ?? document.body).scrollIntoView({ block: 'center', behavior: 'smooth' });
    CSS.highlights.set(FOCUS, new Highlight(range));
    setTimeout(() => CSS.highlights.delete(FOCUS), 1500);
    return true;
  }
  return null;
}

async function run(tabId, cmd, arg = null) {
  const [res] = await chrome.scripting.executeScript({ target: { tabId }, func: highlighter, args: [cmd, arg] });
  return res?.result ?? null;
}

/** Paint highlights in a tab. Resolves to { [id]: position } for the ones found on the page. */
export const applyHighlights = (tabId, items) => run(tabId, 'apply', items);

/** Scroll a tab to a highlight. Resolves to true if it was found. */
export const scrollToHighlight = (tabId, item) => run(tabId, 'scroll', item);

/**
 * Save the text selected in a tab as a highlight.
 * withNote: the side panel opens the note editor of the new highlight (right-click › Highlight and add note).
 * @returns {Promise<{ok: true, id: string} | {ok: false, reason: 'untracked'|'empty'}>}
 */
export async function highlightSelection(tab, { withNote = false } = {}) {
  const origin = originOf(tab?.url);
  if (!origin || !(await isTracked(origin))) return { ok: false, reason: 'untracked' };
  const quote = await run(tab.id, 'capture');
  if (!quote) return { ok: false, reason: 'empty' };
  const id = crypto.randomUUID();
  const url = normalizeUrl(tab.url);
  // Set before the highlight exists, so the panel finds it on the render the new highlight triggers.
  if (withNote) await chrome.storage.session.set({ pendingNote: { url, id } });
  await addHighlight(url, tab.title, quote, id);
  return { ok: true, id };
}
