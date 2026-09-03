import { chromium, type BrowserContext, type Page, type Worker } from "playwright";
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

  const worker =
    context.serviceWorkers()[0] ?? (await context.waitForEvent("serviceworker", { timeout: 20_000 }));
  const extensionId = new URL(worker.url()).host;

  return {
    context,
    worker,
    extensionId,
    escapedRequests,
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

/** 1x1 transparent GIF, so fixtures never make a network request for art. */
export const PIXEL = "data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==";

export function scryfallDetailPage(name = "Sol Ring"): string {
  return `<!doctype html><html><head><title>${name} · Commander 2021 (C21) #263 · Scryfall</title></head>
  <body><h1>${name}</h1>
    <div class="card-image-front"><img src="${PIXEL}" alt="${name}"></div>
  </body></html>`;
}

export function scryfallSearchPage(): string {
  return `<!doctype html><html><head><title>Search · Scryfall</title></head><body>
    <div class="card-grid-item"><a href="/card/c21/263/sol-ring"><img src="${PIXEL}" alt="Sol Ring"></a></div>
    <div class="card-grid-item"><a href="/card/lea/161/black-lotus"><img src="${PIXEL}" alt="Black Lotus"></a></div>
  </body></html>`;
}

export function edhrecPage(): string {
  return `<!doctype html><html><head><title>EDHREC</title></head><body>
    <div class="Card_container__x"><a href="/cards/sol-ring"><img src="${PIXEL}" alt="Sol Ring"></a></div>
    <div class="Card_container__x"><a href="/cards/mana-crypt"><img src="${PIXEL}" alt="Mana Crypt"></a></div>
  </body></html>`;
}

export function manapoolBrowsePage(): string {
  return `<!doctype html><html><head><title>Browse · Mana Pool</title></head><body>
    <li class="tile"><a href="/card/c21/263/sol-ring"><img src="${PIXEL}" alt="Sol Ring - Commander 2021 - Nonfoil"></a></li>
  </body></html>`;
}

export function botboxPage(): string {
  return `<!doctype html><html><head><title>BotBox</title></head><body>
    <div id="packarea">
      <div class="card" data-mp-name="Sol Ring" data-mp-set="c21" data-mp-number="263"><img src="${PIXEL}" alt="card"></div>
      <div class="card" data-mp-name="Mana Crypt" data-mp-set="c21" data-mp-number="264"><img src="${PIXEL}" alt="card"></div>
    </div>
  </body></html>`;
}
