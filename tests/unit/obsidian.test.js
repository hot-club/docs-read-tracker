import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseObsidianLink, noteTitle, obsidianUri, isObsidianUri } from '../../extension/src/lib/obsidian.js';

test('obsidian:// links copied from Obsidian keep their URL and get the note name as title', () => {
  const r = parseObsidianLink('  obsidian://open?vault=ai-brain&file=Docs%2FAuth%2FToken%20refresh  ');
  assert.equal(r.ok, true);
  assert.equal(r.link.url, 'obsidian://open?vault=ai-brain&file=Docs%2FAuth%2FToken%20refresh');
  assert.equal(r.link.title, 'Token refresh');
  assert.equal(r.link.path, 'Docs/Auth/Token refresh');
});

test('Markdown links to obsidian:// use their text as title', () => {
  const r = parseObsidianLink('[My note](obsidian://open?vault=v&file=a%2Fb.md)');
  assert.deepEqual(r, { ok: true, link: { url: 'obsidian://open?vault=v&file=a%2Fb.md', title: 'My note', path: 'a/b.md' } });
});

test('wikilinks need the vault name, and become obsidian:// links', () => {
  assert.deepEqual(parseObsidianLink('[[Auth/Token refresh]]'), { ok: false, error: 'vault' });
  const r = parseObsidianLink('[[Auth/Token refresh]]', 'ai brain');
  assert.equal(r.link.url, 'obsidian://open?vault=ai%20brain&file=Auth%2FToken%20refresh');
  assert.equal(r.link.title, 'Token refresh');
  assert.equal(parseObsidianLink('[[Note#Setup|Setting up]]', 'v').link.title, 'Setting up');
  assert.equal(parseObsidianLink('[[Note.md#Setup]]', 'v').link.title, 'Note › Setup');
});

test('anything else is rejected, including other URL schemes', () => {
  assert.deepEqual(parseObsidianLink(''), { ok: false, error: 'empty' });
  assert.deepEqual(parseObsidianLink('https://example.com'), { ok: false, error: 'format' });
  assert.deepEqual(parseObsidianLink('javascript:alert(1)'), { ok: false, error: 'format' });
  assert.deepEqual(parseObsidianLink('[x](javascript:alert(1))'), { ok: false, error: 'format' });
  assert.deepEqual(parseObsidianLink('[[]]', 'v'), { ok: false, error: 'format' });
  assert.equal(isObsidianUri('obsidian://open?vault=v'), true);
  assert.equal(isObsidianUri('javascript:x'), false);
});

test('helpers', () => {
  assert.equal(noteTitle('a/b/c.md'), 'c');
  assert.equal(noteTitle(''), 'Obsidian note');
  assert.equal(obsidianUri('v', 'a/b'), 'obsidian://open?vault=v&file=a%2Fb');
});
