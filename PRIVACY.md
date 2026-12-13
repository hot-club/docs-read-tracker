# Privacy policy — Docs Read Tracker

Last updated: 2026-12-13

Docs Read Tracker does not collect, transmit, sell or share any personal data.

## What is stored

For the sites you choose to track, the extension stores the following, only in your browser's local extension storage (`chrome.storage.local`):

- The list of sites you track, and which features you have turned on or off in Settings.
- For each page you mark as read: its URL, its title, a text snapshot of its main content, a hash of that content, and the dates you read it.
- Pages you dismiss: their URL, title and the date.
- Pages you flag to read later: their URL, title, the date, and the note you write, if any.
- Sections you mark as read: the section heading, a hash of its content and the date.
- Your highlights: the highlighted text, a few words before and after it (to find it again), the page's URL and title, the date, and the note and links to Obsidian notes you add to it, if any.
- The name of your Obsidian vault, if you enter it in Settings (used only to build `obsidian://` links).

## What is sent

Nothing. The extension makes no network requests and uses no analytics or third-party services.

Links to Obsidian notes are `obsidian://` links: clicking one asks your operating system to open the note in the Obsidian app on your computer. The extension does not read or write your vault.

## Access to websites

The extension reads page content, and adds read/changed/partly read/dismissed marks to links in the page's menus, section marks and your highlights, only on sites you have explicitly chosen to track, after granting Chrome's permission prompt for each one. You can revoke access at any time with **Stop tracking this site** (side panel) or **Stop tracking** (Settings), or from `chrome://extensions`.

## Deleting your data

Use **Forget this page** in the side panel, or remove the extension to delete all of its data.
