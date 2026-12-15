# Chrome Web Store listing — Docs Read Tracker

> Last updated: 2026-12-13 · Version 1.9.0

Everything to copy into the [Chrome Web Store Developer Dashboard](https://chrome.google.com/webstore/devconsole). Upload `dist/docs-read-tracker-1.9.0.zip` (built with `npm run zip`), then fill each tab as below.

## Store listing tab

**Name** (from the manifest): `Docs Read Tracker`

**Summary** (from the manifest, 115 characters; shown in search results):

```
Track which documentation pages you have read, see what changed since you last read them, and keep your highlights.
```

**Description** (plain text; the store does not render Markdown):

```
Know which pages of a documentation site you have already read, and see exactly what changed since you read them.

You read a framework's docs, build something, and come back months later. Which pages did you cover? Which ones changed in the meantime? Docs Read Tracker answers both, right in the docs site you are reading.

FEATURES
• Mark pages as read. A snapshot of the page's text is saved in your browser.
• See what changed. When you come back to a page you read, the toolbar icon shows "!" and the side panel shows a word-by-word comparison with the version you read.
• Marks in the site's own menu: ✓ read, ↻ changed since you read it, ◐ partly read, ⚑ read later, ✗ not for you.
• Read long pages section by section. Tick sections as you go; a page with ticked sections shows as partly read, and a ticked section that changes later is flagged.
• Highlights. Select text and press Alt+Shift+H, or right-click it. Highlights come back every time you open the page, without changing the page.
• Notes on highlights. Write a note on any highlight. Highlights with a note get a blue tone on the page.
• Links to Obsidian notes. Link a highlight to notes in your Obsidian vault and open them in the Obsidian app in one click.
• Read later. Flag pages to come back to, with a note. They are listed first every time you visit the site.
• A reading list for each site, with the status and date of every page you read.
• Settings: turn off any feature you don't use. Its data is kept. Export all your data as a JSON file.

HOW TO USE
1. Open a page of a documentation site and click the extension icon. The side panel opens.
2. Click "Track this site" and allow access to that site.
3. When you finish a page, click "Mark as read".
4. Come back later: "!" on the icon means the page changed. Open the side panel to see what changed.

PRIVACY
Everything stays in your browser. The extension sends nothing to any server, has no account and no analytics. It only works on the sites you choose to track, and asks your permission for each one. Stop tracking a site at any time from the side panel or the Settings page.

PERMISSIONS
• "Read and change data on [site]": asked for one site at a time, only when you click "Track this site". Needed to read the page's text, compare it with the version you read, and add the marks and your highlights to the page.

Open source: https://github.com/juanmaguitar/docs-read-tracker
Report a problem or suggest a feature: https://github.com/juanmaguitar/docs-read-tracker/issues

Version 1.9.0: notes on highlights, and links from highlights to Obsidian notes.
```

**Category:** Productivity (alternative: Developer Tools)

**Language:** English

### Graphics

| Asset | Size | File | Status |
| --- | --- | --- | --- |
| Store icon | 128×128 | `extension/icons/icon-128.png` | ✅ |
| Screenshot 1 | 1280×800 | `store-assets/1-read-and-changed.png` | ✅ |
| Screenshot 2 | 1280×800 | `store-assets/2-what-changed.png` | ✅ |
| Screenshot 3 | 1280×800 | `store-assets/3-highlights-notes.png` | ✅ |
| Screenshot 4 | 1280×800 | `store-assets/4-sections-read-later.png` | ✅ |
| Screenshot 5 | 1280×800 | `store-assets/5-settings.png` | ✅ |
| Small promo tile | 440×280 | `store-assets/promo-small-440x280.png` | ✅ |
| Marquee promo tile | 1400×560 | — | Optional, not made |

The screenshots show the real extension running on the Chrome extension docs (developer.chrome.com). In the "What changed" shot, one paragraph of the sidePanel page was removed from the saved copy, so the diff shows it as new. Regenerate them with `node scripts/store-shots.mjs` (needs network access).

**Official URL:** none (or verify a domain you own in Search Console).
**Homepage URL:** https://juanmaguitar.github.io/docs-read-tracker/
**Support URL:** https://github.com/juanmaguitar/docs-read-tracker/issues

## Privacy practices tab

**Single purpose:**

```
Keeps track of which documentation pages the user has read on the sites they choose, and shows what changed on those pages since they read them.
```

**Permission justifications:**

| Permission | Justification |
| --- | --- |
| `storage` | Saves, in the browser, the pages the user marks as read (URL, title and a text snapshot), their highlights and notes, Read later flags and settings. |
| `unlimitedStorage` | Text snapshots of many documentation pages can exceed the default 10 MB local quota. Nothing is sent anywhere; the data stays on the device. |
| `sidePanel` | The extension's interface is a side panel: page status, the comparison with the version the user read, sections, highlights and the site's reading list. |
| `scripting` | On sites the user chose to track, reads the text of the current page to compare it with the saved version, and adds read/changed marks to the site's menu links and the user's highlights to the page. |
| `tabs` | Reads the current tab's URL and title to know which page the user is on, whether its site is tracked, and to set the toolbar badge (✓ read, ! changed) when a tracked page loads. |
| `contextMenus` | Adds "Highlight selection", "Highlight and add a note" and "Read later" to the right-click menu, only on tracked sites. |
| Host permissions (`http://*/*`, `https://*/*`, optional) | Optional, never granted at install. Requested at runtime for one site at a time, only when the user clicks "Track this site", so the extension can read that site's pages. The user can revoke it with "Stop tracking this site". |

**Remote code:** No, I am not using remote code. (All JavaScript is in the package; no `eval`, no scripts loaded from the network.)

**Data usage — what the extension handles.** The Chrome Web Store asks you to declare data even when it stays on the device. Tick:

| Data type | Tick? | What and why |
| --- | --- | --- |
| Personally identifiable information | No | |
| Health information | No | |
| Financial and payment information | No | |
| Authentication information | No | |
| Personal communications | No | |
| Location | No | |
| Web history | **Yes** | URLs, titles and dates of the docs pages the user marks as read, dismisses or flags, on tracked sites only. Stored locally. |
| User activity | No | |
| Website content | **Yes** | A text snapshot of the pages the user marks as read, and the text they highlight, to show what changed. Stored locally. |

Certify all three:
- I do not sell or transfer user data to third parties, outside of the approved use cases.
- I do not use or transfer user data for purposes that are unrelated to my item's single purpose.
- I do not use or transfer user data to determine creditworthiness or for lending purposes.

**Privacy policy URL:** https://github.com/juanmaguitar/docs-read-tracker/blob/main/PRIVACY.md

## Distribution tab

- Visibility: Public (or Unlisted to try it first with a link).
- Regions: All regions.
- Pricing: Free.

## Account (your developer account, not in this repo)

- Publisher name and contact email: taken from your developer account. The contact email must be verified.

## Notes for the reviewer (optional field)

```
To test: open any documentation site (for example https://developer.chrome.com/docs/extensions), click the extension icon, click "Track this site" and accept the permission prompt, then click "Mark as read". The extension only acts on sites the user tracks. No account or server is involved.
```

## Pre-submission checklist

- [x] Manifest V3, version 1.9.0, name and summary match the listing.
- [x] ZIP contains only the extension (manifest, icons, `src/`): no tests, no `node_modules`, no source maps.
- [x] No remote code, no `eval`, no network requests.
- [x] Host access is optional and requested per site.
- [x] Every permission has a justification (above).
- [x] Privacy policy is public and matches the data usage declaration.
- [x] 5 screenshots at 1280×800 and a 440×280 promo tile, from the current version.
- [x] Unit and end-to-end tests pass in Chromium and Brave (11 e2e, 28 unit).
- [ ] Contact email verified in the developer account (you).
- [ ] Submitted (you, from your developer account).

## Version history

| Version | Date | Changes | Status |
| --- | --- | --- | --- |
| 1.9.0 | 2026-12-13 | First store submission: read tracking, change detection, menu marks, sections, highlights with notes and Obsidian links, Read later, Settings. | Draft |
