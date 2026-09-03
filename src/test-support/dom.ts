/**
 * Replace document.body with a brand new element.
 *
 * Content scripts run side effects on import (initOverlay, MutationObserver on
 * document.body) and vi.resetModules() cannot undo those. A previous test's
 * observer keeps watching the old body and re-injects buttons wired to a stale
 * message bus. Swapping in a fresh body leaves those observers watching a
 * detached node, so each test gets a genuinely clean page.
 */
export function resetDom(): void {
  const fresh = document.createElement("body");
  document.body.replaceWith(fresh);
}
