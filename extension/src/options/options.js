import { DEFAULT_SETTINGS, getSettings, setSettings, getSites, removeSite, getIndex, exportAll } from '../lib/store.js';
import { originPattern } from '../lib/url.js';

const $ = (id) => document.getElementById(id);
const dayFmt = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' });

// One row per switch in DEFAULT_SETTINGS. New features add their row here.
const FEATURES = [
  { key: 'markLinks', name: "Marks in the site's menu",
    desc: 'Show ✓ read, ↻ changed and the other marks next to the links in the site\'s own sidebar.' },
  { key: 'sections', name: 'Sections',
    desc: 'Tick sections one by one as you read them. A page with ticked sections counts as partly read (◐).' },
  { key: 'highlights', name: 'Highlights',
    desc: 'Highlight text on the page with the button, the right-click menu or a shortcut, and find it again on your next visit.' },
  { key: 'readLater', name: 'Read later',
    desc: 'Flag pages (⚑) to come back to them, with a note, and see them first every time you visit the site.' },
  { key: 'notes', name: 'Notes on highlights',
    desc: 'Write a note in Markdown on any highlight. Highlights with a note get a blue tone on the page. Needs Highlights.' },
  { key: 'obsidianLinks', name: 'Links to Obsidian notes',
    desc: 'Link highlights to notes in your Obsidian vault and open them in Obsidian in one click. Needs Highlights.' },
];

function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k === 'class') node.className = v;
    else if (k.startsWith('on')) node.addEventListener(k.slice(2), v);
    else node.setAttribute(k, v);
  }
  node.append(...children.filter((c) => c !== null && c !== undefined));
  return node;
}

let savedTimer = 0;
function saved(text) {
  $('saved').textContent = text;
  clearTimeout(savedTimer);
  savedTimer = setTimeout(() => { $('saved').textContent = ''; }, 2500);
}

async function renderFeatures() {
  const settings = await getSettings();
  $('vault-section').hidden = !settings.obsidianLinks;
  $('features').replaceChildren(...FEATURES.filter((f) => f.key in DEFAULT_SETTINGS).map((f) => {
    const box = el('input', { type: 'checkbox', id: `f-${f.key}`, 'aria-labelledby': `n-${f.key}`, 'aria-describedby': `d-${f.key}` });
    box.checked = Boolean(settings[f.key]);
    box.addEventListener('change', async () => {
      await setSettings({ [f.key]: box.checked });
      saved(`${f.name}: ${box.checked ? 'on' : 'off'}`);
    });
    return el('label', { class: 'feature', for: `f-${f.key}` },
      el('span', { class: 'name', id: `n-${f.key}` }, f.name), box, el('span', { class: 'desc', id: `d-${f.key}` }, f.desc));
  }));
}

async function renderSites() {
  const sites = Object.entries(await getSites()).sort((a, b) => a[0].localeCompare(b[0]));
  if (!sites.length) {
    $('sites').replaceChildren(el('li', { class: 'empty' }, 'No sites tracked yet.'));
    return;
  }
  const rows = await Promise.all(sites.map(async ([origin, v]) => {
    const pages = Object.values(await getIndex(origin)).filter((p) => p.status === 'read' || p.status === 'changed').length;
    const host = new URL(origin).host;
    return el('li', {},
      el('span', { class: 'grow' }, host,
        el('span', { class: 'sub' }, `${pages} ${pages === 1 ? 'page' : 'pages'} read · tracked since ${dayFmt.format(v.addedAt)}`)),
      el('button', {
        type: 'button', class: 'btn', 'aria-label': `Stop tracking ${host}`,
        onclick: async () => {
          await removeSite(origin);
          await chrome.permissions.remove({ origins: [originPattern(origin)] }).catch(() => {});
          saved(`Stopped tracking ${host}. Its data is kept.`);
        },
      }, 'Stop tracking'));
  }));
  $('sites').replaceChildren(...rows);
}

async function renderShortcuts() {
  const commands = (await chrome.commands.getAll()).filter((c) => c.description);
  $('shortcuts').replaceChildren(...commands.map((c) => el('li', {},
    el('span', { class: 'grow' }, c.description),
    c.shortcut ? el('kbd', {}, c.shortcut) : el('span', { class: 'sub' }, 'Not set'))));
}

// Obsidian vault name: saved as you type.
let vaultTimer = 0;
$('vault').addEventListener('input', () => {
  clearTimeout(vaultTimer);
  vaultTimer = setTimeout(async () => {
    await setSettings({ obsidianVault: $('vault').value.trim() });
    $('vault-saved').textContent = $('vault').value.trim() ? 'Vault name saved' : 'Vault name cleared';
  }, 400);
});
getSettings().then((s) => { $('vault').value = s.obsidianVault; });

$('edit-shortcuts').addEventListener('click', () => chrome.tabs.create({ url: 'chrome://extensions/shortcuts' }));

$('export').addEventListener('click', async () => {
  const data = await exportAll();
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
  const a = el('a', { href: URL.createObjectURL(blob), download: `docs-read-tracker-${new Date().toISOString().slice(0, 10)}.json` });
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
});

chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== 'local') return;
  if ('settings' in changes) renderFeatures();
  if ('sites' in changes || Object.keys(changes).some((k) => k.startsWith('index:'))) renderSites();
});

$('version').textContent = `Docs Read Tracker ${chrome.runtime.getManifest().version}`;
renderFeatures();
renderSites();
renderShortcuts();
