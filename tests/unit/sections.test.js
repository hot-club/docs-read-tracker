import { test } from 'node:test';
import assert from 'node:assert/strict';
import { splitSections, sectionStatuses } from '../../extension/src/lib/sections.js';

const b = (t, x) => ({ t, x });

test('splits at h2–h6 and keeps the intro, skipping the h1', () => {
  const s = splitSections([b('h1', 'Title'), b('p', 'Intro'), b('h2', 'Install'), b('p', 'npm i'), b('h3', 'Options'), b('li', 'a')]);
  assert.deepEqual(s.map((x) => [x.id, x.level, x.blocks.length]), [['(intro)', 2, 1], ['Install', 2, 2], ['Options', 3, 2]]);
});

test('no intro section when the page starts with a heading', () => {
  const s = splitSections([b('h1', 'Title'), b('h2', 'A'), b('p', 'x')]);
  assert.deepEqual(s.map((x) => x.id), ['A']);
});

test('repeated headings get distinct ids and occurrences', () => {
  const s = splitSections([b('h2', 'Example'), b('p', '1'), b('h2', 'Example'), b('p', '2')]);
  assert.deepEqual(s.map((x) => [x.id, x.occurrence]), [['Example', 1], ['Example#2', 2]]);
});

test('statuses compare saved hashes with current ones', () => {
  const sections = [{ id: 'A' }, { id: 'B' }, { id: 'C' }];
  assert.deepEqual(sectionStatuses(sections, ['h1', 'h2', 'h3'], { A: { hash: 'h1' }, B: { hash: 'old' } }), ['read', 'changed', 'unread']);
});
