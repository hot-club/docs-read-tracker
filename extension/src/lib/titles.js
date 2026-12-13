// Docs sites append their name to every page title ("Install · MausBot Docs").
// In the panel's lists that tail repeats on every row, so it is found once per site and dropped.

const SEP = /\s+[·|–—-]\s+/;

/** The trailing part after the last separator, e.g. "MausBot Docs", or '' when there is none. */
export function titleTail(title = '') {
  const parts = String(title).split(SEP);
  return parts.length > 1 ? parts.at(-1).trim() : '';
}

/** The tail shared by at least two titles and by most of the titles that have one; '' when none. */
export function siteSuffix(titles) {
  const counts = new Map();
  let withTail = 0;
  for (const t of titles) {
    const tail = titleTail(t);
    if (!tail) continue;
    withTail++;
    counts.set(tail, (counts.get(tail) ?? 0) + 1);
  }
  let best = '';
  let n = 0;
  for (const [tail, c] of counts) if (c > n) [best, n] = [tail, c];
  return n >= 2 && n * 2 > withTail ? best : '';
}

/** The title without the site's suffix; unchanged when that would leave nothing. */
export function shortTitle(title = '', suffix = '') {
  if (!suffix || titleTail(title) !== suffix) return title;
  const parts = String(title).split(SEP);
  const head = String(title).slice(0, String(title).lastIndexOf(parts.at(-1))).replace(/\s+[·|–—-]\s+$/, '').trim();
  return head || title;
}
