// Block- and word-level diff. Pure module (no chrome.* usage).

const MAX_CELLS = 4_000_000; // LCS table cap (~16 MB as Uint32Array)

export const blockKey = (b) => `${b.t}\u0001${b.x}`;

/** Generic LCS diff over two arrays using a key function. */
function lcs(a, b, keyFn) {
  const ops = [];
  let start = 0;
  while (start < a.length && start < b.length && keyFn(a[start]) === keyFn(b[start])) {
    ops.push({ op: 'eq', item: b[start] });
    start++;
  }
  let endA = a.length;
  let endB = b.length;
  const suffix = [];
  while (endA > start && endB > start && keyFn(a[endA - 1]) === keyFn(b[endB - 1])) {
    suffix.unshift({ op: 'eq', item: b[endB - 1] });
    endA--;
    endB--;
  }
  const ma = a.slice(start, endA);
  const mb = b.slice(start, endB);
  const n = ma.length;
  const m = mb.length;

  if (n === 0 || m === 0 || n * m > MAX_CELLS) {
    for (const item of ma) ops.push({ op: 'del', item });
    for (const item of mb) ops.push({ op: 'add', item });
    return ops.concat(suffix);
  }

  const ka = ma.map(keyFn);
  const kb = mb.map(keyFn);
  const w = m + 1;
  const dp = new Uint32Array((n + 1) * w); // dp[i*w+j] = LCS length of ma[i..], mb[j..]
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      dp[i * w + j] = ka[i] === kb[j]
        ? dp[(i + 1) * w + j + 1] + 1
        : Math.max(dp[(i + 1) * w + j], dp[i * w + j + 1]);
    }
  }
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (ka[i] === kb[j]) {
      ops.push({ op: 'eq', item: mb[j] });
      i++;
      j++;
    } else if (dp[(i + 1) * w + j] >= dp[i * w + j + 1]) {
      ops.push({ op: 'del', item: ma[i++] });
    } else {
      ops.push({ op: 'add', item: mb[j++] });
    }
  }
  while (i < n) ops.push({ op: 'del', item: ma[i++] });
  while (j < m) ops.push({ op: 'add', item: mb[j++] });
  return ops.concat(suffix);
}

/** Diff two arrays of blocks ({t: tag, x: text}). */
export function diffBlocks(oldBlocks, newBlocks) {
  return lcs(oldBlocks, newBlocks, blockKey).map(({ op, item }) => ({ op, block: item }));
}

/**
 * Word-level diff of two strings. Returns [{op, text}] with whitespace preserved.
 * Consecutive changed words are grouped ("npm install" -> "pnpm add"), so whitespace
 * between two changes is absorbed into the change instead of splitting it.
 */
export function diffWords(oldText, newText) {
  const tok = (s) => s.split(/(\s+)/).filter(Boolean);
  const ops = lcs(tok(oldText), tok(newText), (x) => x);
  const out = [];
  let del = '';
  let add = '';
  let ws = '';
  const pushEq = (text) => {
    if (!text) return;
    const last = out[out.length - 1];
    if (last && last.op === 'eq') last.text += text;
    else out.push({ op: 'eq', text });
  };
  const flush = () => {
    if (del.trim()) out.push({ op: 'del', text: del });
    if (add.trim()) out.push({ op: 'add', text: add });
    else pushEq(add);
    del = '';
    add = '';
  };
  for (const { op, item } of ops) {
    const inChange = del !== '' || add !== '';
    if (op === 'eq') {
      if (inChange && /^\s+$/.test(item)) {
        ws += item;
        continue;
      }
      if (inChange) flush();
      pushEq(ws);
      ws = '';
      pushEq(item);
    } else {
      if (ws) {
        del += ws;
        add += ws;
        ws = '';
      }
      if (op === 'del') del += item;
      else add += item;
    }
  }
  flush();
  pushEq(ws);
  return out;
}

/** Jaccard similarity of the word sets of two strings (0..1). */
export function similarity(a, b) {
  const wa = new Set(a.toLowerCase().split(/\W+/).filter(Boolean));
  const wb = new Set(b.toLowerCase().split(/\W+/).filter(Boolean));
  if (wa.size === 0 && wb.size === 0) return 1;
  let inter = 0;
  for (const w of wa) if (wb.has(w)) inter++;
  return inter / (wa.size + wb.size - inter);
}

/**
 * Turn raw ops into display items: eq / add / del / mod (paired del+add with a word diff).
 * Also returns a summary with counts.
 */
export function buildView(ops, { pairThreshold = 0.4 } = {}) {
  const items = [];
  const summary = { added: 0, removed: 0, modified: 0, unchanged: 0 };
  let i = 0;
  while (i < ops.length) {
    if (ops[i].op === 'eq') {
      items.push({ type: 'eq', block: ops[i].block });
      summary.unchanged++;
      i++;
      continue;
    }
    const dels = [];
    const adds = [];
    while (i < ops.length && ops[i].op !== 'eq') {
      (ops[i].op === 'del' ? dels : adds).push(ops[i].block);
      i++;
    }
    const pairs = Math.min(dels.length, adds.length);
    for (let k = 0; k < pairs; k++) {
      const d = dels[k];
      const a = adds[k];
      if (similarity(d.x, a.x) >= pairThreshold) {
        items.push({ type: 'mod', block: a, old: d, words: diffWords(d.x, a.x) });
        summary.modified++;
      } else {
        items.push({ type: 'del', block: d }, { type: 'add', block: a });
        summary.removed++;
        summary.added++;
      }
    }
    for (const d of dels.slice(pairs)) {
      items.push({ type: 'del', block: d });
      summary.removed++;
    }
    for (const a of adds.slice(pairs)) {
      items.push({ type: 'add', block: a });
      summary.added++;
    }
  }
  return { items, summary };
}

/**
 * Collapse long runs of unchanged items, keeping `context` items around each change.
 * Hidden runs become {type: 'gap', items: [...]}.
 */
export function collapse(items, context = 1) {
  const out = [];
  let i = 0;
  while (i < items.length) {
    if (items[i].type !== 'eq') {
      out.push(items[i++]);
      continue;
    }
    let j = i;
    while (j < items.length && items[j].type === 'eq') j++;
    const run = items.slice(i, j);
    const keepHead = i === 0 ? 0 : context;
    const keepTail = j === items.length ? 0 : context;
    if (run.length <= keepHead + keepTail + 1) {
      out.push(...run);
    } else {
      out.push(...run.slice(0, keepHead));
      out.push({ type: 'gap', items: run.slice(keepHead, run.length - keepTail) });
      out.push(...run.slice(run.length - keepTail));
    }
    i = j;
  }
  return out;
}
