// Links from highlights to notes in an Obsidian vault.
//
// A link is stored as { url, title, path }: url is an obsidian:// URI that opens
// the note in the Obsidian app, title is what the side panel shows. No network
// access is involved: the browser hands obsidian:// URIs to the Obsidian app.
//
// Accepted input:
//   obsidian://open?vault=My%20Vault&file=Folder%2FNote   (Obsidian: right-click a note › Copy Obsidian URL)
//   [Title](obsidian://open?...)                             (a Markdown link to such a URI)
//   [[Folder/Note]], [[Note#Heading]], [[Note|Alias]]        (a wikilink: needs the vault name from Settings)

const WIKILINK = /^!?\[\[([^[\]|]+?)(?:\|([^[\]]+))?\]\]$/;
const MD_LINK = /^\[([^\]]*)\]\((obsidian:\/\/[^)\s]+)\)$/;

/** Display name of a vault path: last segment, without ".md". "Guides/Auth.md#Tokens" -> "Auth › Tokens". */
export function noteTitle(path) {
  const [file, ...heading] = String(path).split('#');
  const name = file.split('/').filter(Boolean).pop()?.replace(/\.md$/i, '') ?? '';
  return [name, ...heading.filter(Boolean)].join(' › ') || 'Obsidian note';
}

/** obsidian:// URI that opens a note of a vault. Same encoding as Obsidian's own "Copy Obsidian URL". */
export function obsidianUri(vault, path) {
  return `obsidian://open?vault=${encodeURIComponent(vault)}&file=${encodeURIComponent(path)}`;
}

/** True for URIs that are safe to put in an href: only the obsidian: scheme. */
export const isObsidianUri = (url) => typeof url === 'string' && /^obsidian:\/\//i.test(url);

/**
 * Turn what the user pasted into a link.
 * @returns {{ ok: true, link: { url: string, title: string, path: string } } | { ok: false, error: 'empty'|'vault'|'format' }}
 */
export function parseObsidianLink(input, vault = '') {
  const text = String(input ?? '').trim();
  if (!text) return { ok: false, error: 'empty' };

  const wiki = text.match(WIKILINK);
  if (wiki) {
    if (!vault.trim()) return { ok: false, error: 'vault' };
    const path = wiki[1].trim();
    return { ok: true, link: { url: obsidianUri(vault.trim(), path), title: wiki[2]?.trim() || noteTitle(path), path } };
  }

  const md = text.match(MD_LINK);
  const uri = md ? md[2] : text;
  if (!isObsidianUri(uri)) return { ok: false, error: 'format' };
  let parsed;
  try {
    parsed = new URL(uri);
  } catch {
    return { ok: false, error: 'format' };
  }
  const q = parsed.searchParams;
  const path = q.get('file') ?? q.get('path') ?? q.get('name') ?? '';
  const title = md?.[1].trim() || (path ? noteTitle(path) : q.get('vault') || 'Obsidian note');
  return { ok: true, link: { url: parsed.href, title, path } };
}
