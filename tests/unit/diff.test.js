import { test } from 'node:test';
import assert from 'node:assert/strict';
import { diffBlocks, diffWords, buildView, collapse, similarity } from '../../extension/src/lib/diff.js';

const b = (x, t = 'p') => ({ t, x });

test('identical lists produce only eq ops', () => {
  const blocks = [b('a'), b('b'), b('c')];
  const ops = diffBlocks(blocks, blocks);
  assert.deepEqual(ops.map((o) => o.op), ['eq', 'eq', 'eq']);
});

test('detects added, removed and kept blocks in order', () => {
  const ops = diffBlocks([b('intro'), b('old step'), b('end')], [b('intro'), b('new section', 'h2'), b('end')]);
  assert.deepEqual(ops.map((o) => `${o.op}:${o.block.x}`), ['eq:intro', 'del:old step', 'add:new section', 'eq:end']);
});

test('tag change counts as a change', () => {
  const ops = diffBlocks([b('Title', 'h2')], [b('Title', 'h3')]);
  assert.deepEqual(ops.map((o) => o.op), ['del', 'add']);
});

test('insertion in the middle keeps surrounding blocks', () => {
  const old = ['1', '2', '3', '4', '5'].map((x) => b(x));
  const neu = ['1', '2', 'X', '3', '4', '5'].map((x) => b(x));
  const ops = diffBlocks(old, neu);
  assert.equal(ops.filter((o) => o.op === 'add').length, 1);
  assert.equal(ops.filter((o) => o.op === 'del').length, 0);
});

test('diffWords marks only the changed words', () => {
  const words = diffWords('Use the fetch API to call', 'Use the new fetch API to call');
  assert.deepEqual(words.filter((w) => w.op !== 'eq').map((w) => [w.op, w.text.trim()]), [['add', 'new']]);
  assert.equal(words.filter((w) => w.op !== 'del').map((w) => w.text).join(''), 'Use the new fetch API to call');
});

test('buildView pairs similar del+add as a modification', () => {
  const ops = diffBlocks([b('Install the package with npm install foo')], [b('Install the package with pnpm add foo')]);
  const { items, summary } = buildView(ops);
  assert.equal(items.length, 1);
  assert.equal(items[0].type, 'mod');
  assert.deepEqual(summary, { added: 0, removed: 0, modified: 1, unchanged: 0 });
});

test('buildView keeps unrelated del+add separate', () => {
  const ops = diffBlocks([b('Completely different text here')], [b('Nothing in common at all')]);
  const { summary } = buildView(ops);
  assert.deepEqual(summary, { added: 1, removed: 1, modified: 0, unchanged: 0 });
});

test('collapse hides long unchanged runs but keeps context', () => {
  const items = [
    ...Array.from({ length: 5 }, (_, i) => ({ type: 'eq', block: b(`e${i}`) })),
    { type: 'add', block: b('new') },
    ...Array.from({ length: 5 }, (_, i) => ({ type: 'eq', block: b(`f${i}`) })),
  ];
  const out = collapse(items, 1);
  assert.deepEqual(out.map((i) => i.type), ['gap', 'eq', 'add', 'eq', 'gap']);
  assert.equal(out[0].items.length, 4);
  assert.equal(out[4].items.length, 4);
});

test('similarity is 1 for identical and 0 for disjoint text', () => {
  assert.equal(similarity('a b c', 'a b c'), 1);
  assert.equal(similarity('a b', 'c d'), 0);
});

test('large inputs fall back without throwing', () => {
  const old = Array.from({ length: 3000 }, (_, i) => b(`o${i}`));
  const neu = Array.from({ length: 3000 }, (_, i) => b(`n${i}`));
  const ops = diffBlocks(old, neu);
  assert.equal(ops.length, 6000);
});

test('diffWords groups consecutive changed words', () => {
  const words = diffWords('Install with npm install foo', 'Install with pnpm add foo');
  assert.deepEqual(words, [
    { op: 'eq', text: 'Install with ' },
    { op: 'del', text: 'npm install' },
    { op: 'add', text: 'pnpm add' },
    { op: 'eq', text: ' foo' },
  ]);
});

test('diffWords output rebuilds both texts', () => {
  const a = 'The quick brown fox jumps over the lazy dog';
  const c = 'A quick red fox leaps over the very lazy dog today';
  const w = diffWords(a, c);
  assert.equal(w.filter((x) => x.op !== 'add').map((x) => x.text).join('').replace(/\s+/g, ' '), a);
  assert.equal(w.filter((x) => x.op !== 'del').map((x) => x.text).join(''), c);
});
