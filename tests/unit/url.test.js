import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normalizeUrl, originOf, originPattern } from '../../extension/src/lib/url.js';

test('normalizeUrl drops hash, query, trailing slash and index.html', () => {
  const k = 'https://docs.example.com/guide/intro';
  for (const u of [
    'https://docs.example.com/guide/intro',
    'https://docs.example.com/guide/intro/',
    'https://docs.example.com/guide/intro#setup',
    'https://docs.example.com/guide/intro?utm_source=x',
    'https://docs.example.com/guide/intro/index.html',
  ]) assert.equal(normalizeUrl(u), k, u);
});

test('normalizeUrl keeps the root path', () => {
  assert.equal(normalizeUrl('https://docs.example.com/'), 'https://docs.example.com/');
  assert.equal(normalizeUrl('https://docs.example.com/index.html'), 'https://docs.example.com/');
});

test('non-http URLs are ignored', () => {
  assert.equal(originOf('chrome://extensions'), null);
  assert.equal(normalizeUrl('file:///tmp/a.html'), null);
  assert.equal(originOf('not a url'), null);
});

test('originPattern removes the port', () => {
  assert.equal(originPattern('http://127.0.0.1:8080'), 'http://127.0.0.1/*');
  assert.equal(originPattern('https://developer.chrome.com'), 'https://developer.chrome.com/*');
});
