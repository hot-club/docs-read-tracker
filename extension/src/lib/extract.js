// Content extraction. `extractContent` is injected into the page with
// chrome.scripting.executeScript, so it must be fully self-contained.

export async function extractContent() {
  const ROOTS = [
    'main article', '[role="main"] article', 'article', '[role="main"]', 'main',
    '.markdown-body', '.theme-doc-markdown', '.md-content', '.rst-content', '#content', '.content',
  ];
  const BLOCKS = 'h1,h2,h3,h4,h5,h6,p,li,pre,blockquote,dt,dd,th,td,figcaption';
  const SKIP = 'nav,aside,footer,script,style,noscript,template,[hidden],[aria-hidden="true"],body > header';

  const pickRoot = () => {
    for (const sel of ROOTS) {
      const el = document.querySelector(sel);
      if (el && el.textContent.trim().length > 200) return el;
    }
    return document.body;
  };

  // Docs sites are often SPAs: wait until the main text stops changing (max ~1.5 s).
  let lastLen = -1;
  for (let i = 0; i < 10; i++) {
    const len = pickRoot()?.textContent.length ?? 0;
    if (len > 0 && len === lastLen) break;
    lastLen = len;
    await new Promise((r) => setTimeout(r, 150));
  }

  const root = pickRoot();
  const blocks = [];
  for (const el of root.querySelectorAll(BLOCKS)) {
    if (el.closest(SKIP)) continue;
    // Skip blocks nested in another block (e.g. <p> inside <li>) to avoid duplicates.
    const parentBlock = el.parentElement?.closest(BLOCKS);
    if (parentBlock && root.contains(parentBlock)) continue;
    const tag = el.tagName.toLowerCase();
    const raw = el.textContent ?? '';
    const text = (tag === 'pre' ? raw.replace(/\s+$/g, '') : raw.replace(/\s+/g, ' ')).trim();
    if (!text) continue;
    blocks.push({ t: tag, x: text.slice(0, 10000) });
  }

  if (blocks.length === 0) {
    for (const line of (root.innerText ?? '').split('\n')) {
      const text = line.replace(/\s+/g, ' ').trim();
      if (text) blocks.push({ t: 'p', x: text.slice(0, 10000) });
    }
  }

  return { url: location.href, title: document.title, blocks };
}

/** Run the extractor in a tab. Requires host permission for that tab's origin. */
export async function extractFromTab(tabId) {
  const [res] = await chrome.scripting.executeScript({ target: { tabId }, func: extractContent });
  return res?.result ?? null;
}
