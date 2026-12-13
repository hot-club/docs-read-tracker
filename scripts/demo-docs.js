import http from 'node:http';

// A small, styled docs site ("Nimbus SDK", fictional) for the Chrome Web Store screenshots.
// state.version switches the Authentication page between two versions, to show a change.
const NAV = [
  ['Get started', [['getting-started', 'Getting started'], ['installation', 'Installation']]],
  ['Guides', [['authentication', 'Authentication'], ['tokens', 'Access tokens'], ['webhooks', 'Webhooks'], ['rate-limits', 'Rate limits']]],
  ['Reference', [['errors', 'Errors'], ['client', 'Client API']]],
];

const PAGES = {
  'getting-started': () => `<h1>Getting started</h1>
<p class="lead">Nimbus SDK lets your app store and sync files in the cloud with a few lines of code.</p>
<h2 id="requirements">Requirements</h2><p>Node.js 20 or later, and a Nimbus project with an API key.</p>
<h2 id="first-request">Your first request</h2><p>Create a client with your API key, then list the files in your project.</p>
<pre><code>import { Nimbus } from 'nimbus-sdk';
const nimbus = new Nimbus({ apiKey: process.env.NIMBUS_KEY });
const files = await nimbus.files.list();</code></pre>
<h2 id="next">Next steps</h2><p>Read Authentication to sign in your users, then Webhooks to react to changes.</p>`,
  installation: () => `<h1>Installation</h1><p class="lead">Install the SDK from npm.</p><pre><code>npm install nimbus-sdk</code></pre>`,
  authentication: (v) => `<h1>Authentication</h1>
<p class="lead">Every request to Nimbus is signed with an access token that identifies your user.</p>
<h2 id="sign-in">Sign in a user</h2>
<p>Call <code>auth.signIn()</code> with the user's email. Nimbus sends a one-time link and returns a session once the user opens it.</p>
<h2 id="sessions">Sessions</h2>
<p>${v === 1 ? 'Sessions last 30 days and are refreshed automatically by the SDK.' : 'Sessions last 7 days. The SDK no longer refreshes them: call auth.refresh() before they expire.'}</p>
${v === 2 ? '<h2 id="revoke">Revoke a session</h2><p>Call auth.revoke(sessionId) to sign a user out on every device.</p>' : ''}
<h2 id="scopes">Scopes</h2><p>Ask only for the scopes your app needs: files:read, files:write or admin.</p>`,
  tokens: () => `<h1>Access tokens</h1>
<p class="lead">Access tokens let your server call Nimbus on behalf of a user.</p>
<h2 id="lifetime">Lifetime</h2>
<p>Tokens expire after one hour, and the SDK does not refresh them for you. Store the refresh token securely and exchange it for a new access token when a request fails with 401.</p>
<h2 id="storage">Where to store them</h2>
<p>Keep tokens on your server. Never put a refresh token in local storage or in a URL, where other scripts and logs can read it.</p>
<pre><code>const { accessToken } = await nimbus.auth.exchange(refreshToken);</code></pre>
<h2 id="rotation">Rotation</h2><p>Each exchange returns a new refresh token. The old one stops working after 60 seconds.</p>`,
  webhooks: () => `<h1>Webhooks</h1><p class="lead">Get a request on your server when a file changes.</p><h2 id="verify">Verify signatures</h2><p>Check the Nimbus-Signature header on every request.</p>`,
  'rate-limits': () => `<h1>Rate limits</h1>
<p class="lead">Nimbus limits how many requests each API key can make, to keep the service fast for everyone.</p>
<h2 id="limits">Limits per plan</h2><p>Free projects can make 100 requests per minute. Pro projects can make 2,000.</p>
<h2 id="headers">Rate limit headers</h2><p>Every response includes X-RateLimit-Remaining and X-RateLimit-Reset.</p>
<h2 id="retry">Retrying</h2><p>When you get a 429, wait until the reset time, then retry with exponential backoff.</p>
<h2 id="bursts">Bursts</h2><p>Short bursts up to twice the limit are allowed for ten seconds.</p>`,
  errors: () => `<h1>Errors</h1><p class="lead">Nimbus returns standard HTTP status codes.</p>`,
  client: () => `<h1>Client API</h1><p class="lead">Every method of the Nimbus client.</p>`,
};

const CSS = `
*{box-sizing:border-box} body{margin:0;font:15px/1.6 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;color:#1f2937;background:#fff}
header{height:56px;display:flex;align-items:center;gap:24px;padding:0 24px;border-bottom:1px solid #e5e7eb}
header .logo{font-weight:700;font-size:17px;color:#111827;text-decoration:none;display:flex;align-items:center;gap:8px}
header .logo i{width:22px;height:22px;border-radius:6px;background:linear-gradient(135deg,#6366f1,#06b6d4);display:inline-block}
header nav a{color:#4b5563;text-decoration:none;margin-right:18px;font-size:14px}
header .search{margin-left:auto;border:1px solid #e5e7eb;border-radius:8px;padding:6px 12px;color:#9ca3af;font-size:13px;width:180px}
.layout{display:grid;grid-template-columns:230px 1fr}
aside.sidebar{border-right:1px solid #e5e7eb;padding:20px 16px;min-height:calc(100vh - 56px)}
aside h4{margin:18px 8px 6px;font-size:11px;text-transform:uppercase;letter-spacing:.06em;color:#6b7280}
aside h4:first-child{margin-top:0}
aside ul{list-style:none;margin:0;padding:0}
aside a{display:block;padding:5px 8px;border-radius:6px;color:#374151;text-decoration:none;font-size:14px}
aside a.active{background:#eef2ff;color:#4338ca;font-weight:600}
main{padding:32px 44px;max-width:760px}
h1{font-size:30px;line-height:1.2;margin:0 0 10px;color:#111827}
.lead{font-size:17px;color:#4b5563;margin:0 0 20px}
h2{font-size:20px;margin:28px 0 8px;color:#111827}
code{font:13px ui-monospace,SFMono-Regular,Menlo,monospace;background:#f3f4f6;padding:1px 5px;border-radius:4px}
pre{background:#0f172a;color:#e2e8f0;border-radius:10px;padding:14px 16px;overflow:auto}
pre code{background:none;color:inherit;padding:0}
footer{display:none}`;

function page(slug, v) {
  const title = NAV.flatMap(([, items]) => items).find(([s]) => s === slug)?.[1] ?? 'Nimbus';
  const nav = NAV.map(([group, items]) => `<h4>${group}</h4><ul>${items.map(([s, t]) =>
    `<li><a href="/docs/${s}/"${s === slug ? ' class="active" aria-current="page"' : ''}>${t}</a></li>`).join('')}</ul>`).join('');
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${title} · Nimbus Docs</title><style>${CSS}</style></head><body>
<header><a class="logo" href="/docs/getting-started/"><i></i>Nimbus Docs</a><nav><a href="/docs/getting-started/">Docs</a><a href="/docs/client/">API</a><a href="#">Changelog</a></nav><span class="search">Search docs…</span></header>
<div class="layout"><aside class="sidebar">${nav}</aside><main><article>${PAGES[slug](v)}</article></main></div>
<footer>© Nimbus</footer></body></html>`;
}

export function startDemoDocs() {
  const state = { version: 1 };
  const server = http.createServer((req, res) => {
    const slug = new URL(req.url, 'http://x').pathname.split('/').filter(Boolean)[1] ?? 'getting-started';
    if (!PAGES[slug]) { res.writeHead(404); res.end('Not found'); return; }
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
    res.end(page(slug, state.version));
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () =>
    resolve({ state, origin: `http://127.0.0.1:${server.address().port}`, close: () => server.close() })));
}
