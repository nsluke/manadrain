import { chromium, type BrowserContext, type Page, type Worker } from "playwright";
import { PIXEL } from "../src/test-support/site-fixtures";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const EXTENSION_DIR = path.join(ROOT, "dist-chrome");

export interface ExtensionFixture {
  context: BrowserContext;
  worker: Worker;
  extensionId: string;
  /** Open a page at a supported site, served from a local fixture. */
  openSite(url: string, html: string): Promise<Page>;
  /** Read the extension's persisted shopping list. */
  readStorage(): Promise<any>;
  /** URLs that escaped the fixtures and tried to reach the real network. */
  escapedRequests: string[];
  /**
   * Stop the extension opening real tabs and record what it tried to open
   * instead. Covers `tabs.create` from the service worker and, when given,
   * from an extension page such as the popup. Returns a reader for the URLs.
   */
  captureOpenedTabs(extensionPage?: Page): Promise<() => Promise<string[]>>;
  close(): Promise<void>;
}

/**
 * Launches a real Chromium with the built extension loaded.
 *
 * Notes on the flags: extensions require the full Chromium build, not the
 * headless shell, hence `channel: "chromium"`. Site pages are served by
 * intercepting the real hostnames so the manifest's content_scripts globs
 * actually match — the extension only injects on scryfall.com, edhrec.com,
 * botbox.dev and manapool.com.
 */
export async function launchExtension(): Promise<ExtensionFixture> {
  const context = await chromium.launchPersistentContext("", {
    channel: "chromium",
    headless: true,
    args: [
      `--disable-extensions-except=${EXTENSION_DIR}`,
      `--load-extension=${EXTENSION_DIR}`,
      // No hostname resolves. Fixtures are fulfilled before DNS is consulted,
      // so they are unaffected; anything Playwright's routing cannot see —
      // requests made by the extension's service worker, and the first
      // navigation of a tab the extension opens itself — fails here instead
      // of quietly reaching the real internet.
      "--host-resolver-rules=MAP * ~NOTFOUND",
    ],
  });

  // Hermeticity: a catch-all registered FIRST (later routes take precedence)
  // so anything a fixture does not explicitly serve is blocked and recorded
  // rather than silently reaching the real internet.
  const escapedRequests: string[] = [];
  await context.route("**/*", (route) => {
    const url = route.request().url();
    // The extension's own pages and inline assets must load normally.
    if (url.startsWith("chrome-extension://") || url.startsWith("data:") || url.startsWith("about:")) {
      return route.continue();
    }
    escapedRequests.push(url);
    return route.abort();
  });
  await context.route("https://api.scryfall.com/**", (r) =>
    r.fulfill({ status: 503, contentType: "application/json", body: "{}" }),
  );
  await context.route("https://manapool.com/api/**", (r) =>
    r.fulfill({ status: 503, contentType: "application/json", body: "{}" }),
  );

  // Card art hosts the real-site fixtures point at.
  const pixel = Buffer.from(PIXEL.split(",")[1], "base64");
  for (const host of ["card-images.edhrec.com", "images.manapool.com", "cards.scryfall.io"]) {
    await context.route(`https://${host}/**`, (r) => r.fulfill({ contentType: "image/gif", body: pixel }));
  }

  const worker =
    context.serviceWorkers()[0] ?? (await context.waitForEvent("serviceworker", { timeout: 20_000 }));
  const extensionId = new URL(worker.url()).host;

  return {
    context,
    worker,
    extensionId,
    escapedRequests,
    async captureOpenedTabs(extensionPage) {
      // Runs inside the extension: swap tabs.create for a recorder.
      const install = () => {
        const g = globalThis as any;
        g.__openedTabs = [];
        chrome.tabs.create = ((options: { url?: string }) => {
          g.__openedTabs.push(options.url);
          return Promise.resolve({ id: -1 });
        }) as any;
      };
      const read = () => (globalThis as any).__openedTabs as string[];
      await worker.evaluate(install);
      if (extensionPage) await extensionPage.evaluate(install);
      return async () => [
        ...(await worker.evaluate(read)),
        ...(extensionPage ? await extensionPage.evaluate(read) : []),
      ];
    },
    async openSite(url, html) {
      const origin = new URL(url).origin;
      const pattern = `${origin}/**`;
      // Replace any handler from a previous call, otherwise stale fixture HTML
      // would be served for this origin.
      await context.unroute(pattern);
      await context.route(pattern, (route) => {
        route.fulfill({ contentType: "text/html; charset=utf-8", body: html });
      });
      const page = await context.newPage();
      await page.goto(url, { waitUntil: "domcontentloaded" });
      // The overlay host is a 0x0 positioning anchor for the shadow root, so it
      // is never "visible" in Playwright's sense — wait for attachment instead.
      await page.waitForSelector("#mana-pool-shopping-overlay", {
        state: "attached",
        timeout: 15_000,
      });
      return page;
    },
    async readStorage() {
      return worker.evaluate(async () => {
        const r = await chrome.storage.local.get("manaPoolShoppingList");
        return r.manaPoolShoppingList ?? null;
      });
    },
    async close() {
      await context.close();
    },
  };
}

/**
 * Site fixtures live with the unit tests' so both suites exercise the same,
 * real-site-shaped markup.
 */
export * from "../src/test-support/site-fixtures";
