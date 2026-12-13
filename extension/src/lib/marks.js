// Marks links to read pages inside the site's own navigation (sidebar, nav menus).

/**
 * Injected into the page with chrome.scripting.executeScript, so it must be
 * self-contained (no imports, no closures over module scope).
 *
 * @param {Record<string, 'read'|'changed'|'partial'|'dismissed'>} statuses  normalized page URL -> status.
 *        An empty object removes every mark.
 */
export function applyMarks(statuses) {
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

  // The mark is a real element, not a ::after pseudo-element: docs themes often draw
  // the active item's indicator with ::before/::after, which would override ours.
  const STYLE_ID = 'drt-style-v2';
  if (!document.getElementById(STYLE_ID)) {
    document.getElementById('drt-style')?.remove();
    const style = document.createElement('style');
    style.id = STYLE_ID;
    style.textContent = `
      .drt-mark {
        all: unset !important;
        display: inline-block !important;
        margin-inline-start: .4em !important;
        font-size: .8em !important;
        font-weight: 700 !important;
        line-height: 1 !important;
        text-decoration: none !important;
        vertical-align: baseline !important;
        flex: none !important;
        pointer-events: none !important;
      }
      .drt-mark[data-s="read"] { color: #1a7f37 !important; }
      .drt-mark[data-s="changed"] { color: #d4700b !important; }
      .drt-mark[data-s="partial"] { color: #1f5fd6 !important; }
      .drt-mark[data-s="dismissed"] { color: #8c959f !important; }
      a[${ATTR}="dismissed"] { opacity: .65; }`;
    (document.head || document.documentElement).append(style);
  }

  const GLYPH = { read: '✓', changed: '●', partial: '◐', dismissed: '✗' };
  const LABEL = { read: 'read', changed: 'changed since read', partial: 'partly read', dismissed: 'dismissed' };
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

  const setMark = (a, status) => {
    let m = a.querySelector(':scope > .drt-mark');
    if (!status) {
      a.removeAttribute(ATTR);
      m?.remove();
      return;
    }
    if (a.getAttribute(ATTR) !== status) a.setAttribute(ATTR, status);
    if (!m) {
      m = document.createElement('span');
      m.className = 'drt-mark';
      a.append(m);
    }
    if (m.dataset.s !== status) {
      m.dataset.s = status;
      m.textContent = GLYPH[status];
      m.title = `Docs Read Tracker: ${LABEL[status]}`;
    }
  };

  const markAll = () => {
    const seen = new Set();
    for (const nav of document.querySelectorAll(NAV)) {
      for (const a of nav.querySelectorAll('a[href], a[aria-current="page"]')) {
        if (seen.has(a)) continue;
        seen.add(a);
        const t = target(a);
        setMark(a, t ? state.statuses[t] : null);
      }
    }
    // Links that left the navigation, or whose status was cleared.
    for (const a of document.querySelectorAll(`a[${ATTR}], a:has(> .drt-mark)`)) {
      if (!seen.has(a)) setMark(a, null);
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
  return document.querySelectorAll(`a[${ATTR}]`).length;
}

/** Inject/refresh the marks in a tab. */
export async function markTab(tabId, statuses) {
  await chrome.scripting.executeScript({ target: { tabId }, func: applyMarks, args: [statuses] });
}
