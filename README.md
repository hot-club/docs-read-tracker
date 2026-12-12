# Docs Read Tracker

A Chrome extension (Manifest V3) that keeps track of which documentation pages you have read and, for the pages you have read, shows what changed since you last read them.

![Side panel showing the changes since the last read](docs/sidepanel-changes.png)

## Features

- **Per-site opt-in.** Track only the documentation sites you choose. Chrome asks for permission for each site; the extension cannot read any other site.
- **Mark as read.** Saves a text snapshot of the page's main content: headings, paragraphs, lists, code blocks and tables. Navigation, headers, footers and sidebars are left out.
- **Change detection.** When you open a page you have read, the extension compares it with your snapshot and sets the toolbar badge:
  - `✓` (green): read, no changes.
  - `!` (orange): changed since your last read.
  - No badge: not read yet, or the site is not tracked.
- **Diff view.** The side panel lists new, removed and modified blocks. Modified blocks show word-level changes. Unchanged content is collapsed and you can expand it.
- **Reading list per site.** Lists every page you have read on the current site, with its status and the date you last read it.
- **Export.** Downloads all your data as JSON.

URLs are normalized, so `…/guide/intro`, `…/guide/intro/`, `…/guide/intro#setup` and `…/guide/intro?utm_source=x` all count as the same page.

## Install (unpacked)

1. Download `docs-read-tracker-<version>.zip` from the [releases](../../releases), or clone this repository.
2. If you downloaded the ZIP, unzip it.
3. Open `chrome://extensions` and turn on **Developer mode**.
4. Click **Load unpacked** and select the unzipped folder, or the `extension/` folder of the repository.
5. Pin **Docs Read Tracker** to the toolbar.

Requires Chrome 116 or later.

## Usage

1. Open a page of a documentation site and click the extension icon to open the side panel.
2. Click **Track this site** and accept Chrome's permission prompt.
3. When you finish reading a page, click **Mark as read**.
4. When you come back later, check the badge. If it shows `!`, open the side panel to see what changed, then click **Mark changes as read** to save the new version as your snapshot.

To stop tracking a site, click **Stop tracking this site** at the bottom of the side panel. This revokes the permission for that site. Your saved pages for the site are kept.

## Permissions

| Permission | Why |
| --- | --- |
| `storage`, `unlimitedStorage` | Save page snapshots locally. Snapshots of many doc pages can exceed the default 10 MB quota. |
| `sidePanel` | Show the status and diff in the side panel. |
| `scripting` | Extract the text of the current page on tracked sites. |
| `tabs` | Read the current tab's URL and title, to know which page you are on and whether its site is tracked. |
| Optional host permissions (`http://*/*`, `https://*/*`) | Requested at runtime, one site at a time, only when you click **Track this site**. |

## Privacy

All data stays in your browser (`chrome.storage.local`). Nothing is sent to any server. See [PRIVACY.md](PRIVACY.md).

## Development

```sh
npm install
npx playwright install chromium
npm test          # unit tests (node:test) + end-to-end tests (Playwright, real Chromium with the extension loaded)
npm run zip       # builds dist/docs-read-tracker-<version>.zip for the Chrome Web Store
npm run icons     # regenerates the PNG icons (Python 3, no dependencies)
```

The end-to-end tests run a local docs site, mark a page as read, change the site's content, and check the badge, the diff and the reading list. Permission prompts cannot be clicked in automation, so the test copy of the extension pre-grants `http://127.0.0.1/*`.

Regenerate the README screenshot with `SCREENSHOT=1 npx playwright test`.

### Project structure

```
extension/
  manifest.json
  src/background.js          service worker: checks tracked pages on load and sets the badge
  src/lib/extract.js         content extraction (injected with chrome.scripting)
  src/lib/diff.js            block- and word-level diff (LCS)
  src/lib/store.js           chrome.storage.local persistence and hashing
  src/lib/url.js             URL normalization
  src/lib/badge.js           toolbar badge
  src/sidepanel/             side panel UI
tests/unit/                  node:test unit tests
tests/e2e/                   Playwright end-to-end tests
scripts/                     icon generator and ZIP build (Python 3)
```

## Limitations

- Content is compared as text. Changes that only affect images, styles or attributes are not detected.
- Change detection runs when you visit a page. The extension does not poll sites in the background.
- Pages that load their content long after the page itself has loaded may need the side panel to be reopened.

## License

MIT
