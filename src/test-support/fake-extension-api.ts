/**
 * A fake WebExtension environment for tests.
 *
 * Two shapes are supported, matching the two browsers this extension ships to:
 *
 *  - "chrome":  only a `chrome` global, promise-based (Chrome MV3).
 *  - "firefox": a promise-based `browser` global AND a callback-style `chrome`
 *               global whose methods return `undefined`. Calling `.then()` or
 *               `.catch()` on those return values throws, which is exactly the
 *               bug class this harness exists to catch.
 *
 * Messages are routed through an in-process bus so a content script, the popup
 * and the background handler can all talk to each other in one test.
 */

export type BrowserShape = "chrome" | "firefox";

type Listener = (message: any, sender: any, sendResponse: (r?: any) => void) => any;

export interface FakeEnv {
  shape: BrowserShape;
  /** Raw backing store, keyed the same way chrome.storage.local is. */
  store: Record<string, unknown>;
  /** Every message that reached the bus, for assertions. */
  sent: any[];
  /** URLs passed to tabs.create, in order. */
  openedTabs: string[];
  /** Arguments of every action.setBadge* call, keyed by method name. */
  badge: Record<string, any>;
  /** Register a handler standing in for the service worker. */
  setBackgroundHandler(handler: Listener): void;
  /** Listeners registered by page/content-script contexts. */
  emitToListeners(message: any): void;
  /** Every registered onMessage listener, in registration order. */
  listeners: Listener[];
  /**
   * Promote an already-registered listener (e.g. the service worker's) to be
   * the handler that answers sendMessage. Lets a test wire the real background
   * script into the bus instead of a stub.
   */
  useListenerAsBackground(index?: number): void;
  restore(): void;
}

function promiseStorage(store: Record<string, unknown>) {
  const clone = (v: unknown) => (v === undefined ? undefined : structuredClone(v));
  return {
    async get(keys: string | string[]) {
      const list = Array.isArray(keys) ? keys : [keys];
      const out: Record<string, unknown> = {};
      for (const k of list) if (k in store) out[k] = clone(store[k]);
      return out;
    },
    async set(items: Record<string, unknown>) {
      for (const [k, v] of Object.entries(items)) store[k] = clone(v);
    },
    async remove(keys: string | string[]) {
      for (const k of Array.isArray(keys) ? keys : [keys]) delete store[k];
    },
  };
}

/** Callback-style storage that returns undefined, like Firefox's `chrome.*`. */
function callbackStorage(store: Record<string, unknown>) {
  const p = promiseStorage(store);
  return {
    get(keys: any, cb?: (items: any) => void) {
      p.get(keys).then((r) => cb?.(r));
      return undefined as any;
    },
    set(items: any, cb?: () => void) {
      p.set(items).then(() => cb?.());
      return undefined as any;
    },
    remove(keys: any, cb?: () => void) {
      p.remove(keys).then(() => cb?.());
      return undefined as any;
    },
  };
}

export function installFakeExtensionApi(shape: BrowserShape): FakeEnv {
  const store: Record<string, unknown> = {};
  const sent: any[] = [];
  const openedTabs: string[] = [];
  const badge: Record<string, any> = {};
  const action = {
    setBadgeText: (details: any) => void (badge.text = details),
    setBadgeBackgroundColor: (details: any) => void (badge.backgroundColor = details),
    setBadgeTextColor: (details: any) => void (badge.textColor = details),
  };
  const listeners: Listener[] = [];
  let background: Listener | null = null;

  const hadChrome = "chrome" in globalThis;
  const prevChrome = (globalThis as any).chrome;
  const hadBrowser = "browser" in globalThis;
  const prevBrowser = (globalThis as any).browser;

  function deliver(message: any): Promise<any> {
    sent.push(message);
    return new Promise((resolve) => {
      // Background first; it is what answers GET_CARDS etc.
      let answered = false;
      if (background) {
        const ret = background(message, { id: "test" }, (response) => {
          answered = true;
          resolve(response);
        });
        if (ret !== true && !answered) resolve(undefined);
      } else {
        resolve(undefined);
      }
      // Page/content-script listeners observe broadcasts. Skip the listener
      // acting as the background handler: a real browser does not deliver a
      // message back to the context that is handling it, and double-invoking
      // it would apply every mutation twice.
      for (const l of listeners) {
        if (l === background) continue;
        l(message, { id: "test" }, () => {});
      }
    });
  }

  const promiseRuntime = {
    lastError: undefined as any,
    id: "test-extension",
    getURL: (p: string) => `chrome-extension://test/${p}`,
    sendMessage: (message: any) => deliver(message),
    onMessage: { addListener: (l: Listener) => listeners.push(l) },
    onInstalled: { addListener: () => {} },
    onStartup: { addListener: () => {} },
  };

  const promiseApi: any = {
    runtime: promiseRuntime,
    storage: { local: promiseStorage(store) },
    tabs: {
      query: async () => [{ id: 1 }],
      sendMessage: async (_id: number, message: any) => {
        for (const l of listeners) {
          if (l === background) continue;
          l(message, { id: "test" }, () => {});
        }
      },
      create: async (options: { url: string }) => {
        openedTabs.push(options.url);
        return { id: 2 };
      },
    },
    action,
  };

  if (shape === "chrome") {
    (globalThis as any).chrome = promiseApi;
    delete (globalThis as any).browser;
  } else {
    (globalThis as any).browser = promiseApi;
    // Firefox's `chrome` namespace: callback-style, returns undefined.
    (globalThis as any).chrome = {
      runtime: {
        lastError: undefined,
        id: "test-extension",
        getURL: promiseRuntime.getURL,
        sendMessage(message: any, cb?: (r: any) => void) {
          deliver(message).then((r) => cb?.(r));
          return undefined as any;
        },
        onMessage: { addListener: (l: Listener) => listeners.push(l) },
        onInstalled: { addListener: () => {} },
        onStartup: { addListener: () => {} },
      },
      storage: { local: callbackStorage(store) },
      tabs: {
        query(_q: any, cb?: (t: any[]) => void) {
          cb?.([{ id: 1 }]);
          return undefined as any;
        },
        sendMessage(_id: number, message: any, cb?: () => void) {
          for (const l of listeners) {
            if (l === background) continue;
            l(message, { id: "test" }, () => {});
          }
          cb?.();
          return undefined as any;
        },
        create(options: { url: string }, cb?: () => void) {
          openedTabs.push(options.url);
          cb?.();
          return undefined as any;
        },
      },
      action,
    };
  }

  return {
    shape,
    store,
    sent,
    openedTabs,
    badge,
    listeners,
    useListenerAsBackground(index = 0) {
      const l = listeners[index];
      if (!l) throw new Error("no listener registered to promote");
      background = l;
    },
    setBackgroundHandler(handler) {
      background = handler;
    },
    emitToListeners(message) {
      for (const l of listeners) {
        if (l === background) continue;
        l(message, { id: "test" }, () => {});
      }
    },
    restore() {
      if (hadChrome) (globalThis as any).chrome = prevChrome;
      else delete (globalThis as any).chrome;
      if (hadBrowser) (globalThis as any).browser = prevBrowser;
      else delete (globalThis as any).browser;
    },
  };
}

export const BROWSER_SHAPES: BrowserShape[] = ["chrome", "firefox"];
