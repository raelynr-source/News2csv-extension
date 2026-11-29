// Clicking the toolbar button opens the app in a tab (or focuses the open one).
// Searches run in that tab, because Chrome stops idle extension service workers
// after about 30 seconds, which would cut off the pauses between searches.
chrome.action.onClicked.addListener(async () => {
  const url = chrome.runtime.getURL("app.html");
  const [existing] = await chrome.tabs.query({ url });
  if (existing) {
    await chrome.tabs.update(existing.id, { active: true });
    await chrome.windows.update(existing.windowId, { focused: true });
  } else {
    await chrome.tabs.create({ url });
  }
});
