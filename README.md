# Docs Read Tracker

A Chrome extension (Manifest V3) that keeps track of which documentation pages you have read and, for the pages you have read, shows what changed since you last read them.

![Side panel showing the changes since the last read](docs/sidepanel-changes.png)

## Features

- **Per-site opt-in.** Track only the documentation sites you choose. Chrome asks for permission for each site; the extension cannot read any other site.
- **Mark as read.** Saves a text snapshot of the page's main content: headings, paragraphs, lists, code blocks and tables. Navigation, headers, footers and sidebars are left out.
- **Change detection.** When you open a page you have read, the extension compares it with your snapshot and sets the toolbar badge:
  - `✓` (green): read, no changes.
  - `!` (orange): changed since your last read.
  - `◐` (blue): partly read: you ticked some of its sections but have not marked the whole page as read.
  - No badge: not read yet, or the site is not tracked.
- **Looks like Chrome.** The side panel follows the look of Chrome's own side panels (pill buttons, Chrome's colors, light and dark mode) with plain HTML and CSS, no UI library.
- **A panel in three parts.** **Read later** for the site comes first, then **This page** (its status, the one main action, sections and highlights), then **Pages on this site**. Rare actions such as **Dismiss** and **Forget this page** are small links under the main one. The site's name that docs sites repeat at the end of every title (`· Example Docs`) is dropped from the lists, recent dates read *today* and *yesterday*, and dismissed pages are folded away at the end of the list.

  ![Side panel in three parts: Read later, this page and the pages on the site](docs/sidepanel-layout.png)

- **Diff view.** The side panel lists new, removed and modified blocks. Modified blocks show word-level changes. Unchanged content is collapsed and you can expand it.
- **Dismiss pages.** Looked at a page and it is not for you? Click **Dismiss**. The badge shows a grey `✗`, content changes on that page are no longer reported, and you can undo it.
- **Read single sections.** The side panel lists the page's sections (each heading and the content up to the next one) with a checkbox. On a page you have already read as a whole and whose sections you have not ticked, the list is optional and starts folded. Ticked sections get a `✓ read` label next to their heading in the page. If a ticked section's content changes later, it is flagged as changed in the panel and in the page, without affecting the rest.
- **Read later.** Flag pages you want to come back to and work through, for example ones you need to set something up for before you can apply them. Flag the open page with **Read later** in the side panel or `Alt+Shift+L`, or any page from its link in the site's menu with a right-click (**Read later: flag / unflag this page**), without opening it. Flagged pages get a purple `⚑` in the site's menu, next to their read status, and the side panel lists them first on every visit to the site, oldest first, each with an optional note on what you need first. Long lists show the first three (**Show all** for the rest), and the list folds away if you prefer. The flag is independent of the read status: a page stays flagged after you read it until you remove it (the side panel reminds you), with **✕** on its row or the **Read later** button. Dismissing a page removes its flag, and **Undo dismiss** puts it back with its note.

  ![Side panel with the read-later list](docs/sidepanel-later.png)

- **Partly read pages.** As soon as you tick one section of a page you have not marked as read, the page becomes *partly read*: a blue `◐` on the badge, in the site's menu and in the side panel's list of pages (with how many sections you have read, such as `2/5`). Marking the whole page as read replaces it; unticking every section clears it.

  ![Side panel of a partly read page, light and dark](docs/sidepanel-partial.png) ![](docs/sidepanel-partial-dark.png)

  ![Side panel with the sections of a page, one changed](docs/sidepanel-sections.png)

- **Highlights.** Select text on a tracked page and click **Highlight selection** in the side panel, press `Alt+Shift+H`, or right-click it and choose **Highlight selection**. Highlights come back every time you open the page, and the side panel lists them (with **Go to** and **Delete**), plus the ones on other pages of the same site. If the highlighted text disappears from the page, the highlight is kept and flagged as not found. Highlights are painted with the CSS Custom Highlight API, so the page's HTML is not modified.

  ![Highlighted text on a docs page](docs/page-highlights.png)

- **Notes on highlights.** Click **Add note** under a highlight in the side panel, or right-click selected text and choose **Highlight and add a note**. Write anything (Markdown works); it saves as you type. Highlights with a note turn a blue, underlined tone on the page and get a `📝` in the side panel, so you can tell them apart from plain highlights.
- **Links to Obsidian notes.** Click **Link Obsidian note** under a highlight and paste the note's Obsidian link (in Obsidian, right-click the note › **Copy Obsidian URL**), or type `[[Note name]]` after setting your vault's name in **Settings**. The link opens the note in the Obsidian app. A highlight can have several links.

  ![A highlight with a note and two links to Obsidian notes](docs/sidepanel-notes.png)

- **Marks in the site's menu.** In the site's own sidebar and navigation menus, links to pages you have read get a green `✓`, and links to pages that changed since you read them get an orange `↻`, partly read pages get a blue `◐`, and dismissed pages get a grey `✗`. Each status has its own shape, not only its own colour, a label for screen readers, and a lighter palette on dark-themed sites. **What the marks mean** at the bottom of the side panel explains them. Marks update as soon as you mark a page as read, and also on links the site renders later (collapsed sections, single-page docs apps). You can turn this off in **Settings**.

  ![Site sidebar with a changed page marked](docs/sidebar-marks.png)

- **Reading list per site.** Lists every page you have read on the current site, with its status and the date you last read it.
- **Settings page.** Turn each feature on or off: marks in the site's menu, sections, highlights, Read later, notes on highlights and links to Obsidian notes. Set your Obsidian vault's name for `[[links]]`. A feature you turn off disappears from the side panel, the pages, the right-click menu and its keyboard shortcut; its data is kept, so turning it back on brings everything back. The page also lists the tracked sites (with **Stop tracking**), the keyboard shortcuts, and **Export data**, which downloads all your data as JSON. Open it with **Settings** at the bottom of the side panel, or right-click the extension icon › **Options**.

  ![Settings page with the feature switches](docs/options.png)

URLs are normalized, so `…/guide/intro`, `…/guide/intro/`, `…/guide/intro#setup` and `…/guide/intro?utm_source=x` all count as the same page.

## Install (unpacked)

1. Download `docs-read-tracker-<version>.zip` from the [releases](../../releases), or clone this repository.
2. If you downloaded the ZIP, unzip it.
3. Open `chrome://extensions` and turn on **Developer mode**.
4. Click **Load unpacked** and select the unzipped folder, or the `extension/` folder of the repository.
5. Pin **Docs Read Tracker** to the toolbar.

Requires Chrome 116 or later. It also works in Brave: load it from `brave://extensions` the same way.

## Usage

1. Open a page of a documentation site and click the extension icon to open the side panel.
2. Click **Track this site** and accept Chrome's permission prompt.
3. When you finish reading a page, click **Mark as read**.
4. When you come back later, check the badge. If it shows `!`, open the side panel to see what changed, then click **Mark changes as read** to save the new version as your snapshot.
5. Not interested in a page? Click **Dismiss**.
6. On long pages, tick the sections you have read as you go. The page shows as partly read (`◐`) until you mark it as read.
7. Highlight anything you want to remember: select it and press `Alt+Shift+H` (or use the side panel or the right-click menu). Add a note to it, or link it to a note in your Obsidian vault.
8. Use the site's sidebar as a map: `✓` means read, `↻` means changed since you read it, `◐` means partly read, `✗` means dismissed, `⚑` means flagged to read later. To hide these marks, turn off **Marks in the site's menu** in **Settings**.
9. Flag pages to come back to with **Read later** or `Alt+Shift+L`, or right-click their link in the site's menu. The side panel lists them first whenever you visit the site.
10. Don't use some feature? Turn it off in **Settings** (bottom of the side panel).

To stop tracking a site, click **Stop tracking this site** at the bottom of the side panel, or **Stop tracking** next to it in **Settings**. This revokes the permission for that site. Your saved pages for the site are kept.

## Permissions

| Permission | Why |
| --- | --- |
| `storage`, `unlimitedStorage` | Save page snapshots locally. Snapshots of many doc pages can exceed the default 10 MB quota. |
| `sidePanel` | Show the status and diff in the side panel. |
| `scripting` | Extract the text of the current page on tracked sites, and add the read/changed marks to links in the site's menus. |
| `contextMenus` | Add **Highlight selection**, **Highlight and add a note** and **Read later: flag / unflag this page** to the right-click menu, only on tracked sites. |
| `tabs` | Read the current tab's URL and title, to know which page you are on and whether its site is tracked. |
| Optional host permissions (`http://*/*`, `https://*/*`) | Requested at runtime, one site at a time, only when you click **Track this site**. |

## Privacy

All data stays in your browser (`chrome.storage.local`). Nothing is sent to any server. See [PRIVACY.md](PRIVACY.md).

## Development

```sh
npm install
npx playwright install chromium
npm test          # unit tests (node:test) + end-to-end tests (Playwright, real Chromium with the extension loaded)
BROWSER_PATH=/path/to/brave npx playwright test   # same end-to-end tests in another Chromium-based browser, e.g. Brave
npm run zip       # builds dist/docs-read-tracker-<version>.zip for the Chrome Web Store
npm run icons     # regenerates the PNG icons (Python 3, no dependencies)
```

The end-to-end tests run a local docs site, mark a page as read, change the site's content, and check the badge, the diff, the reading list, the marks in the site's sidebar, dismissed pages, section marks, partly read pages, highlights, notes and Obsidian links on highlights, Read later and the Settings page. Permission prompts cannot be clicked in automation, so the test copy of the extension pre-grants `http://127.0.0.1/*`.

Regenerate the README screenshots with `SCREENSHOT=1 npx playwright test`.
Regenerate the Chrome Web Store screenshots and promo tile with `node scripts/store-shots.mjs` (saved in `store-assets/`). The listing texts, permission justifications and privacy answers are in [CHROMEWEBSTORE.md](CHROMEWEBSTORE.md).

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
  src/lib/sections.js        page sections, per-section read marks
  src/lib/highlights.js      highlights: capture, re-anchoring and painting (CSS Custom Highlight API)
  src/lib/obsidian.js        links to Obsidian notes: parse obsidian:// URLs and [[wikilinks]]
  src/lib/marks.js           read/changed marks on links in the site's menus (injected with chrome.scripting)
  src/sidepanel/             side panel UI
  src/options/               Settings page: feature switches, tracked sites, shortcuts, export
tests/unit/                  node:test unit tests
tests/e2e/                   Playwright end-to-end tests
scripts/                     icon generator and ZIP build (Python 3)
```

## Limitations

- Content is compared as text. Changes that only affect images, styles or attributes are not detected.
- Change detection runs when you visit a page. The extension does not poll sites in the background.
- Sections are detected from `h2`–`h6` headings in the page's main content. Section marks in the page are matched by heading text.
- A highlight is found again by its text and the text around it. If that text is edited, the highlight is reported as not found.
- Links to Obsidian notes open the Obsidian app through `obsidian://` links. The browser may ask the first time whether to open Obsidian. The extension does not read your vault, so it cannot tell whether a linked note still exists.
- The keyboard shortcuts (`Alt+Shift+H`, `Alt+Shift+L`; on a Mac, Alt is Option) can be changed, or may be taken by another extension: see `chrome://extensions/shortcuts` (`brave://extensions/shortcuts` in Brave).
- Menu marks apply to links inside `nav`, `aside`, `[role=navigation]` and elements whose class or id contains `sidebar` or `sidenav`. Menus built with other markup are not marked. The mark is a small element added at the end of each link, so a docs theme's own styling of the active item does not hide it; the current page's item is marked even when the site renders it without a real link (`aria-current="page"`).
- Menu marks reflect the status from your last visit to each page. A page that changed but that you have not visited since is still shown as `✓`.
- Pages that load their content long after the page itself has loaded may need the side panel to be reopened.

## License

MIT
