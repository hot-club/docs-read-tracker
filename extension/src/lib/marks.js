// Marks links to read pages inside the site's own navigation (sidebar, nav menus).

/**
 * Injected into the page with chrome.scripting.executeScript, so it must be
 * self-contained (no imports, no closures over module scope).
 *
 * @param {Record<string, 'read'|'changed'|'partial'|'dismissed'>} statuses  normalized page URL -> status.
 * @param {Record<string, true>} later  normalized page URL -> flagged "read later".
 *        Empty objects remove every mark.
 */
export function applyMarks(statuses, later = {}) {
  const ATTR = 'data-drt-status';
  const NAV = 'nav, aside, [role="navigation"], [class*="sidebar" i], [id*="sidebar" i], [class*="sidenav" i]';

  // Same rules as normalizeUrl() in url.js: origin + path, no query/hash/trailing slash/index.html.
  const normalize = (href) => {
    try {
      const u = new URL(href, location.href);
      if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
      let p = u.pathname.replace(/\/index\.html?$/i, '/').replace(/\/+$/, '');
      return `${u.origin}${p || '/'}`;
    } catch {
      return null;
    }
  };

  const state = (globalThis.__drtMarks ??= { statuses: {}, observer: null, timer: 0 });
  state.statuses = statuses || {};
  state.later = later || {};

  // The mark is a real element, not a ::after pseudo-element: docs themes often draw
  // the active item's indicator with ::before/::after, which would override ours.
  const STYLE_ID = 'drt-style-v4';
  if (!document.getElementById(STYLE_ID)) {
    document.querySelectorAll('style[id^="drt-style"]').forEach((n) => n.remove());
    const style = document.createElement('style');
    style.id = STYLE_ID;
    style.textContent = `
      .drt-mark {
        all: unset !important;
        display: inline-block !important;
        margin-inline-start: .4em !important;
        font-size: max(.9em, 12px) !important;
        font-weight: 700 !important;
        line-height: 1 !important;
        text-decoration: none !important;
        vertical-align: baseline !important;
        flex: none !important;
        pointer-events: none !important;
      }
      .drt-mark[data-s="read"] { color: #1a7f37 !important; }
      .drt-mark[data-s="changed"] { color: #bc4c00 !important; }
      .drt-mark[data-s="partial"] { color: #1f5fd6 !important; }
      .drt-mark[data-s="dismissed"] { color: #6e7781 !important; }
      .drt-mark[data-s="later"] { color: #8250df !important; }
      .drt-mark[data-dark][data-s="read"] { color: #4ac26b !important; }
      .drt-mark[data-dark][data-s="changed"] { color: #f0883e !important; }
      .drt-mark[data-dark][data-s="partial"] { color: #6ca4f8 !important; }
      .drt-mark[data-dark][data-s="dismissed"] { color: #9198a1 !important; }
      .drt-mark[data-dark][data-s="later"] { color: #c297ff !important; }
      a[${ATTR}="dismissed"] { opacity: .65; }`;
    (document.head || document.documentElement).append(style);
  }

  // Each status has its own shape, not only its own colour (colour-blind users, unknown site backgrounds).
  const GLYPH = { read: '✓', changed: '↻', partial: '◐', dismissed: '✗', later: '⚑' };
  const LABEL = {
    read: 'Read', changed: 'Changed since you read it', partial: 'Partly read', dismissed: 'Dismissed', later: 'Read later',
  };
  // Light text on the link means a dark theme: use the lighter palette there.
  const isDark = (a) => {
    const c = getComputedStyle(a).color;
    const m = c.startsWith('rgb') && c.match(/[\d.]+/g);
    if (!m) return false;
    const [r, g, b] = m.map(Number);
    return 0.2126 * r + 0.7152 * g + 0.0722 * b > 140;
  };
  const LATER_ATTR = 'data-drt-later';
  const here = normalize(location.href);

  // The link's target page, or null for in-page anchors (on-this-page TOC).
  // The current page's item is often rendered as href="#" or without href, flagged with aria-current.
  const target = (a) => {
    const raw = a.getAttribute('href');
    if (a.getAttribute('aria-current') === 'page' && (raw === null || raw === '' || raw === '#')) return here;
    if (raw === null || raw.startsWith('#')) return null;
    if (new URL(a.href).hash && normalize(a.href) === here) return null;
    return normalize(a.href);
  };

  // One span per kind ("status" and "later"), appended at the end of the link in that order.
  const span = (a, kind, value) => {
    let m = a.querySelector(`:scope > .drt-mark[data-k="${kind}"]`);
    if (!value) {
      m?.remove();
      return;
    }
    if (!m) {
      m = document.createElement('span');
      m.className = 'drt-mark';
      m.dataset.k = kind;
      m.setAttribute('role', 'img');
      const later = kind === 'status' && a.querySelector(':scope > .drt-mark[data-k="later"]');
      if (later) later.before(m);
      else a.append(m);
    }
    if (m.dataset.s !== value) {
      m.dataset.s = value;
      m.textContent = GLYPH[value];
      m.title = `Docs Read Tracker: ${LABEL[value]}`;
      m.setAttribute('aria-label', LABEL[value]);
    }
    m.toggleAttribute('data-dark', isDark(a));
  };

  const setMark = (a, status, later) => {
    if (status) {
      if (a.getAttribute(ATTR) !== status) a.setAttribute(ATTR, status);
    } else if (a.hasAttribute(ATTR)) a.removeAttribute(ATTR);
    if (later) {
      if (!a.hasAttribute(LATER_ATTR)) a.setAttribute(LATER_ATTR, '');
    } else if (a.hasAttribute(LATER_ATTR)) a.removeAttribute(LATER_ATTR);
    span(a, 'status', status);
    span(a, 'later', later ? 'later' : null);
  };

  const markAll = () => {
    const seen = new Set();
    for (const nav of document.querySelectorAll(NAV)) {
      for (const a of nav.querySelectorAll('a[href], a[aria-current="page"]')) {
        if (seen.has(a)) continue;
        seen.add(a);
        const t = target(a);
        setMark(a, t ? state.statuses[t] : null, t ? state.later[t] : false);
      }
    }
    // Links that left the navigation, or whose status was cleared.
    for (const a of document.querySelectorAll(`a[${ATTR}], a:has(> .drt-mark)`)) {
      if (!seen.has(a)) setMark(a, null, false);
    }
  };
  markAll();

  // Sidebars are often rendered or expanded after load (SPA docs frameworks).
  // Only childList changes are observed (and our own marks ignored), so our writes do not loop.
  if (!state.observer) {
    const ours = (n) => n.nodeType === 1 && n.classList.contains('drt-mark');
    state.observer = new MutationObserver((records) => {
      if (records.every((r) => [...r.addedNodes, ...r.removedNodes].every(ours) || r.target.classList?.contains('drt-mark'))) return;
      clearTimeout(state.timer);
      state.timer = setTimeout(() => globalThis.__drtMarks.apply(), 150);
    });
    state.observer.observe(document.documentElement, { childList: true, subtree: true });
  }
  state.apply = markAll;
  return document.querySelectorAll('a:has(> .drt-mark)').length;
}

/** Inject/refresh the marks in a tab. */
export async function markTab(tabId, statuses, later = {}) {
  await chrome.scripting.executeScript({ target: { tabId }, func: applyMarks, args: [statuses, later] });
}
