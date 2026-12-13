import http from 'node:http';

// Tiny docs site whose content can be switched between versions during a test.
export function startDocsServer() {
  const state = { version: 1 };
  const page = (v) => `<!doctype html><html><head><title>Getting started · Example Docs</title>
<style>
  /* Like many docs themes: the active item's indicator bar is drawn with ::after. */
  .sidebar a { position: relative; }
  .sidebar a.active::after { content: ""; position: absolute; left: -8px; top: 0; bottom: 0; width: 2px; background: green; }
</style></head><body>
<header><nav><a href="/">Home</a> <a href="/docs/api/">API</a></nav></header>
<aside class="sidebar"><ul>
  <li><a id="side-start" class="active" href="/docs/start/">Getting started</a></li>
  <li><a id="side-api" href="/docs/api/">API reference</a></li>
  <li><a id="side-current" class="active" aria-current="page" href="#">This page (current item without a real link)</a></li>
</ul></aside>
<main><article>
  <h1>Getting started</h1>
  <p>This guide explains how to install the Example SDK and make your first request.</p>
  <p><a id="toc-install" href="#install">Jump to install</a></p>
  <h2>Install</h2>
  <p>${v === 1 ? 'Install the package with npm install example-sdk' : 'Install the package with pnpm add example-sdk'}</p>
  <pre><code>import { Client } from 'example-sdk';</code></pre>
  <h2>Usage</h2>
  <ul><li>Create a client.</li><li>Call client.fetch().</li></ul>
  ${v === 2 ? '<h2>Rate limits</h2><p>Requests are limited to 100 per minute per API key.</p>' : ''}
  <p>${v === 1 ? 'Legacy callbacks are still supported.' : ''}</p>
</article></main>
<footer>Copyright Example</footer>
</body></html>`;
  const server = http.createServer((req, res) => {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
    res.end(page(state.version));
  });
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      resolve({ state, origin: `http://127.0.0.1:${server.address().port}`, close: () => server.close() });
    });
  });
}
