// Pure helpers (no chrome.* usage) so they can be unit-tested in Node.

/** Origin of an http(s) URL, or null for anything else (chrome://, file://, invalid). */
export function originOf(raw) {
  try {
    const u = new URL(raw);
    return u.protocol === 'http:' || u.protocol === 'https:' ? u.origin : null;
  } catch {
    return null;
  }
}

/**
 * Canonical key for a documentation page: origin + path, without query string,
 * hash, trailing slash or index.html. Two URLs that show the same doc page
 * should map to the same key.
 */
export function normalizeUrl(raw) {
  if (!originOf(raw)) return null;
  const u = new URL(raw);
  let path = u.pathname.replace(/\/index\.html?$/i, '/').replace(/\/+$/, '');
  if (path === '') path = '/';
  return `${u.origin}${path}`;
}

/** Match pattern for permissions. Ports are not allowed in match patterns. */
export function originPattern(origin) {
  const u = new URL(origin);
  return `${u.protocol}//${u.hostname}/*`;
}
