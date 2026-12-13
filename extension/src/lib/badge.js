const BADGES = {
  read: { text: '✓', color: '#1a7f37', title: 'Docs Read Tracker: read, no changes' },
  changed: { text: '!', color: '#c2410c', title: 'Docs Read Tracker: changed since you last read it' },
  partial: { text: '◐', color: '#1f5fd6', title: 'Docs Read Tracker: partly read (some sections marked)' },
  dismissed: { text: '✗', color: '#6b7280', title: 'Docs Read Tracker: dismissed, not interested' },
  unread: { text: '', color: '#6b7280', title: 'Docs Read Tracker: not read yet' },
};

/** Set the per-tab badge. status: 'read' | 'changed' | 'partial' | 'dismissed' | 'unread' | null (untracked). */
export async function setBadge(tabId, status) {
  const b = BADGES[status] ?? { text: '', color: '#6b7280', title: 'Docs Read Tracker' };
  try {
    await chrome.action.setBadgeText({ tabId, text: b.text });
    await chrome.action.setBadgeBackgroundColor({ tabId, color: b.color });
    await chrome.action.setTitle({ tabId, title: b.title });
  } catch {
    // Tab closed in the meantime: nothing to do.
  }
}
