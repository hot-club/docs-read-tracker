// Sections of a page: a heading (h2–h6) and the blocks after it, up to the next heading.
// Pure helpers, no chrome.* usage, so they can be unit-tested in Node.

/**
 * @param {{t: string, x: string}[]} blocks  extracted blocks, in page order
 * @returns {{id: string, title: string, level: number, occurrence: number, blocks: object[]}[]}
 *   id is the heading text, plus "#n" when the same heading appears more than once.
 *   Content before the first heading (except the h1) becomes an "Introduction" section.
 */
export function splitSections(blocks) {
  const out = [];
  const seen = {};
  let cur = null;
  for (const b of blocks) {
    if (/^h[2-6]$/.test(b.t)) {
      const n = (seen[b.x] = (seen[b.x] ?? 0) + 1);
      cur = { id: n > 1 ? `${b.x}#${n}` : b.x, title: b.x, level: Number(b.t[1]), occurrence: n, blocks: [b] };
      out.push(cur);
      continue;
    }
    if (!cur) {
      if (b.t === 'h1') continue;
      cur = { id: '(intro)', title: 'Introduction', level: 2, occurrence: 0, blocks: [] };
      out.push(cur);
    }
    cur.blocks.push(b);
  }
  return out;
}

/**
 * Status of each section against the saved marks.
 * @param {{id: string}[]} sections
 * @param {string[]} hashes   hash of each section's blocks, same order
 * @param {Record<string, {hash: string}>} marks  saved marks by section id
 * @returns {('read'|'changed'|'unread')[]}
 */
export function sectionStatuses(sections, hashes, marks) {
  return sections.map((s, i) => {
    const m = marks[s.id];
    if (!m) return 'unread';
    return m.hash === hashes[i] ? 'read' : 'changed';
  });
}

/**
 * Injected with chrome.scripting.executeScript (self-contained).
 * Marks section headings in the page with data-drt-section="read|changed", and can scroll to one.
 * @param {{title: string, occurrence: number, status: string}[]} marks  headings to mark
 * @param {{title: string, occurrence: number}} [scrollTo]
 */
export function applySectionMarks(marks, scrollTo = null) {
  const ATTR = 'data-drt-section';
  const SKIP = 'nav, aside, footer, [hidden], [aria-hidden="true"]';
  const norm = (s) => (s ?? '').replace(/\s+/g, ' ').trim();
  const state = (globalThis.__drtSections ??= { marks: [], observer: null, timer: 0 });
  state.marks = marks || [];

  if (!document.getElementById('drt-section-style')) {
    const style = document.createElement('style');
    style.id = 'drt-section-style';
    style.textContent = `
      [${ATTR}]::after { margin-inline-start: .4em; font-size: .6em; font-weight: 700; vertical-align: middle; }
      [${ATTR}="read"]::after { content: "✓ read"; color: #1a7f37; }
      [${ATTR}="changed"]::after { content: "↻ changed"; color: #d4700b; }`;
    (document.head || document.documentElement).append(style);
  }

  const find = (title, occurrence) => {
    let n = 0;
    for (const h of document.querySelectorAll('h2, h3, h4, h5, h6')) {
      if (h.closest(SKIP) || norm(h.textContent) !== title) continue;
      if (++n === occurrence) return h;
    }
    return null;
  };

  const paint = () => {
    const keep = new Set();
    for (const m of state.marks) {
      const h = find(m.title, m.occurrence);
      if (!h) continue;
      keep.add(h);
      if (h.getAttribute(ATTR) !== m.status) h.setAttribute(ATTR, m.status);
    }
    for (const h of document.querySelectorAll(`[${ATTR}]`)) if (!keep.has(h)) h.removeAttribute(ATTR);
  };
  paint();

  if (state.marks.length && !state.observer) {
    state.observer = new MutationObserver(() => {
      clearTimeout(state.timer);
      state.timer = setTimeout(paint, 300);
    });
    state.observer.observe(document.body, { childList: true, subtree: true });
  } else if (!state.marks.length && state.observer) {
    state.observer.disconnect();
    state.observer = null;
  }

  if (scrollTo) {
    const h = find(scrollTo.title, scrollTo.occurrence);
    h?.scrollIntoView({ block: 'start', behavior: 'smooth' });
    return Boolean(h);
  }
  return true;
}

/** Paint section marks in a tab (and optionally scroll to a section). */
export async function markSectionsInTab(tabId, marks, scrollTo = null) {
  const [res] = await chrome.scripting.executeScript({
    target: { tabId }, func: applySectionMarks, args: [marks, scrollTo],
  });
  return res?.result ?? null;
}
