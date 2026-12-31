/**
 * Give the test a brand new document tree.
 *
 * Content scripts run side effects on import (the overlay, and MutationObservers
 * on the document) and vi.resetModules() cannot undo those: a previous test's
 * observers would keep firing and re-inject buttons wired to a stale message
 * bus. They watch the root element, so swapping in a new <html> leaves every
 * one of them observing a detached tree, and each test gets a clean page.
 */
export function resetDom(): void {
  const html = document.createElement("html");
  html.append(document.createElement("head"), document.createElement("body"));
  // Not replaceWith(): the document refuses a second root even momentarily.
  document.removeChild(document.documentElement);
  document.appendChild(html);
}

/** Let pending timers, microtasks and the page watcher's debounce run. */
export function settle(ms = 120): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Wait out any page rescan a content script still has queued. Call it before
 * the next test replaces the document: a scan queued by one test would
 * otherwise fire during the next and stamp that test's page with buttons wired
 * to the previous test's list.
 */
export function drainScans(): Promise<void> {
  return settle(140);
}
