import { test } from 'node:test';
import assert from 'node:assert/strict';
import { titleTail, siteSuffix, shortTitle } from '../../extension/src/lib/titles.js';

test('titleTail finds the part after the last separator', () => {
  assert.equal(titleTail('Install · MausBot Docs'), 'MausBot Docs');
  assert.equal(titleTail('A - B | Site'), 'Site');
  assert.equal(titleTail('Self-hosting'), '');
  assert.equal(titleTail(''), '');
});

test('siteSuffix needs the same tail on at least two titles and most of them', () => {
  assert.equal(siteSuffix(['Install · MausBot Docs', 'Config · MausBot Docs', 'Other']), 'MausBot Docs');
  assert.equal(siteSuffix(['Install · MausBot Docs']), '');
  assert.equal(siteSuffix(['A | X', 'B | Y', 'C | X', 'D | Y']), '');
  assert.equal(siteSuffix([]), '');
});

test('shortTitle drops only that suffix', () => {
  assert.equal(shortTitle('Your own VPS (BYO) · MausBot Docs', 'MausBot Docs'), 'Your own VPS (BYO)');
  assert.equal(shortTitle('Setup - part 2 - MausBot Docs', 'MausBot Docs'), 'Setup - part 2');
  assert.equal(shortTitle('Install · Other', 'MausBot Docs'), 'Install · Other');
  assert.equal(shortTitle('Install', ''), 'Install');
});
