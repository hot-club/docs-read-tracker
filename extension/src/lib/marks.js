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

  if (!document.getElementById('drt-style')) {
    const style = document.createElement('style');
    style.id = 'drt-style';
    style.textContent = `
      a[${ATTR}]::after {
        display: inline-block;
        margin-inline-start: .4em;
        font-size: .8em;
        font-weight: 700;
        line-height: 1;
        text-decoration: none;
        vertical-align: baseline;
      }
      a[${ATTR}="read"]::after { content: "✓"; color: #1a7f37; }
      a[${ATTR}="changed"]::after { content: "●"; color: #d4700b; }
      a[${ATTR}="partial"]::after { content: "◐"; color: #1f5fd6; }
      a[${ATTR}="dismissed"]::after { content: "✗"; color: #8c959f; }
      a[${ATTR}="dismissed"] { opacity: .65; }`;
    (document.head || document.documentElement).append(style);
  }

  const here = normalize(location.href);
  const markAll = () => {
    for (const a of document.querySelectorAll(`a[${ATTR}]`)) {
      if (!(a.closest(NAV) && state.statuses[normalize(a.href)])) a.removeAttribute(ATTR);
    }
    for (const nav of document.querySelectorAll(NAV)) {
      for (const a of nav.querySelectorAll('a[href]')) {
        const raw = a.getAttribute('href');
        // In-page anchors (on-this-page TOC) are not other pages.
        if (raw.startsWith('#') || (new URL(a.href).hash && normalize(a.href) === here)) continue;
        const status = state.statuses[normalize(a.href)];
        if (status) {
          if (a.getAttribute(ATTR) !== status) a.setAttribute(ATTR, status);
        } else if (a.hasAttribute(ATTR)) {
          a.removeAttribute(ATTR);
        }
      }
    }
  };
  markAll();

  // Sidebars are often rendered or expanded after load (SPA docs frameworks).
  // Only childList changes are observed, so our own attribute writes don't loop.
  if (!state.observer) {
    state.observer = new MutationObserver(() => {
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
