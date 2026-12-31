/**
 * Cross-browser WebExtension API shim.
 *
 * Firefox exposes a promise-based `browser.*` namespace, and also a `chrome.*`
 * namespace that is callback-style and returns `undefined`. Chrome exposes only
 * `chrome.*`, which is promise-based in MV3 when no callback is passed.
 *
 * Using bare `chrome.runtime.sendMessage(...).catch(...)` therefore throws a
 * TypeError on Firefox, and passing a callback to `browser.runtime.sendMessage`
 * is wrong there too (the second parameter is `options`, not a callback).
 *
 * Everything in this extension goes through the helpers below so call sites
 * never have to care which browser they are running in.
 */

declare const browser: typeof chrome | undefined;

const hasBrowserGlobal = typeof browser !== "undefined" && browser != null;

/** The promise-based API namespace for the current browser. */
export const api: typeof chrome = hasBrowserGlobal ? (browser as typeof chrome) : chrome;

export const runtime = api.runtime;
export const storageLocal = api.storage.local;

/**
 * Send a message to the extension's background worker.
 *
 * Resolves with the response, or `undefined` when there is no receiver.
 * Never rejects — a missing receiver is normal (e.g. the worker is asleep, or
 * a tab has no content script), so callers do not need their own `.catch()`.
 */
export function sendMessage<T = any>(message: unknown): Promise<T | undefined> {
  try {
    const result = runtime.sendMessage(message as any) as unknown;
    if (result && typeof (result as Promise<T>).then === "function") {
      return (result as Promise<T>).catch(() => undefined);
    }
    // Callback-style namespace (Firefox's `chrome.*`): fall back to a callback.
    return new Promise<T | undefined>((resolve) => {
      try {
        (runtime.sendMessage as any)(message, (response: T) => {
          void runtime.lastError;
          resolve(response);
        });
      } catch {
        resolve(undefined);
      }
    });
  } catch {
    return Promise.resolve(undefined);
  }
}

/**
 * Send a message to a specific tab. Resolves to `undefined` when the tab has no
 * listener (very common — most tabs do not run our content scripts).
 */
export function sendMessageToTab(tabId: number, message: unknown): Promise<void> {
  try {
    const result = api.tabs.sendMessage(tabId, message as any) as unknown;
    if (result && typeof (result as Promise<unknown>).then === "function") {
      return (result as Promise<unknown>).then(
        () => undefined,
        () => undefined,
      );
    }
    return new Promise<void>((resolve) => {
      try {
        (api.tabs.sendMessage as any)(tabId, message, () => {
          void runtime.lastError;
          resolve();
        });
      } catch {
        resolve();
      }
    });
  } catch {
    return Promise.resolve();
  }
}

/** Query tabs, promise-style, on both browsers. */
export function queryTabs(queryInfo: chrome.tabs.QueryInfo): Promise<chrome.tabs.Tab[]> {
  try {
    const result = api.tabs.query(queryInfo) as unknown;
    if (result && typeof (result as Promise<chrome.tabs.Tab[]>).then === "function") {
      return (result as Promise<chrome.tabs.Tab[]>).catch(() => []);
    }
    return new Promise<chrome.tabs.Tab[]>((resolve) => {
      (api.tabs.query as any)(queryInfo, (tabs: chrome.tabs.Tab[]) => {
        void runtime.lastError;
        resolve(tabs ?? []);
      });
    });
  } catch {
    return Promise.resolve([]);
  }
}

/**
 * Open a URL in a new tab. Resolves to whether the tab was created, so a caller
 * that cannot reach the background can fall back to `window.open`.
 */
export function createTab(url: string): Promise<boolean> {
  try {
    const result = api.tabs.create({ url }) as unknown;
    if (result && typeof (result as Promise<unknown>).then === "function") {
      return (result as Promise<unknown>).then(
        () => true,
        () => false,
      );
    }
    // Callback-style namespace: the call above already opened the tab.
    return Promise.resolve(true);
  } catch {
    return Promise.resolve(false);
  }
}

/**
 * Whether this script can still reach the extension. After the extension is
 * updated or reloaded, content scripts already running in open tabs are
 * orphaned: every message they send fails, silently, until the tab is reloaded.
 */
export function isExtensionAlive(): boolean {
  try {
    return typeof runtime?.id === "string" && runtime.id.length > 0;
  } catch {
    return false;
  }
}

/** Read keys from local storage, promise-style, on both browsers. */
export function storageGet(keys: string | string[]): Promise<Record<string, unknown>> {
  try {
    const result = storageLocal.get(keys as any) as unknown;
    if (result && typeof (result as Promise<Record<string, unknown>>).then === "function") {
      return (result as Promise<Record<string, unknown>>).catch(() => ({}));
    }
    return new Promise<Record<string, unknown>>((resolve) => {
      (storageLocal.get as any)(keys, (items: Record<string, unknown>) => {
        void runtime.lastError;
        resolve(items ?? {});
      });
    });
  } catch {
    return Promise.resolve({});
  }
}

/** Write to local storage, promise-style, on both browsers. */
export function storageSet(items: Record<string, unknown>): Promise<void> {
  try {
    const result = storageLocal.set(items) as unknown;
    if (result && typeof (result as Promise<void>).then === "function") {
      return (result as Promise<void>).then(
        () => undefined,
        () => undefined,
      );
    }
    return new Promise<void>((resolve) => {
      (storageLocal.set as any)(items, () => {
        void runtime.lastError;
        resolve();
      });
    });
  } catch {
    return Promise.resolve();
  }
}

/** Remove keys from local storage, promise-style, on both browsers. */
export function storageRemove(keys: string | string[]): Promise<void> {
  try {
    const result = storageLocal.remove(keys as any) as unknown;
    if (result && typeof (result as Promise<void>).then === "function") {
      return (result as Promise<void>).then(
        () => undefined,
        () => undefined,
      );
    }
    return new Promise<void>((resolve) => {
      (storageLocal.remove as any)(keys, () => {
        void runtime.lastError;
        resolve();
      });
    });
  } catch {
    return Promise.resolve();
  }
}
