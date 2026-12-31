import { Builder, type WebDriver } from "selenium-webdriver";
import firefox from "selenium-webdriver/firefox.js";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { execFileSync } from "node:child_process";
import { existsSync, rmSync } from "node:fs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const XPI = path.join(ROOT, "manadrain-test.xpi");

/** Fixed so the popup/print pages have a predictable moz-extension:// origin. */
const EXT_UUID = "8b2f1c4e-7a3d-4b5e-9c1a-2d3e4f5a6b7c";
const ADDON_ID = "manadrain@manadrain.com";

export interface FirefoxFixture {
  driver: WebDriver;
  /** Serve this HTML for every subsequent proxied request. */
  serve(html: string): void;
  extensionUrl(p: string): string;
  /**
   * Open one of the extension's own pages (popup, print) in a new tab and
   * switch the driver to it. Returns a function that closes the tab and
   * switches back.
   */
  openExtensionPage(p: string): Promise<() => Promise<void>>;
  /** Every request the proxy answered, as `host + path`. */
  requests: string[];
  close(): Promise<void>;
}

/** Package dist-firefox as an XPI for temporary installation. */
export function buildXpi(): void {
  execFileSync("npm", ["run", "build:firefox"], { cwd: ROOT, stdio: "ignore" });
  if (existsSync(XPI)) rmSync(XPI);
  execFileSync("zip", ["-qr", XPI, "."], { cwd: path.join(ROOT, "dist-firefox") });
}

/**
 * Launches real Firefox with the built extension installed as a temporary
 * add-on, behind a local HTTP proxy that answers for any hostname.
 *
 * The proxy is what makes content-script testing possible: the manifest only
 * injects on scryfall.com, edhrec.com, botbox.dev and manapool.com, so the
 * fixture has to be served from those origins. Plain http:// is enough because
 * the match patterns are `*://*.host/*`.
 */
export async function launchFirefox(): Promise<FirefoxFixture> {
  let currentHtml = "<html><body></body></html>";
  const requests: string[] = [];

  const proxy = http.createServer((req, res) => {
    requests.push(req.url ?? "");
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
    res.end(currentHtml);
  });
  await new Promise<void>((r) => proxy.listen(0, "127.0.0.1", r));
  const port = (proxy.address() as any).port;

  const opts = new firefox.Options();
  opts.setBinary("/Applications/Firefox.app/Contents/MacOS/firefox");
  opts.addArguments("-headless");
  opts.setPreference("network.proxy.type", 1);
  opts.setPreference("network.proxy.http", "127.0.0.1");
  opts.setPreference("network.proxy.http_port", port);
  opts.setPreference("network.proxy.allow_hijacking_localhost", true);
  opts.setPreference("network.proxy.no_proxies_on", "");
  // Without these, Firefox upgrades http://scryfall.com to HTTPS (it is on the
  // HSTS preload list), which bypasses the HTTP proxy and loads the REAL site.
  opts.setPreference("network.stricttransportsecurity.preloadlist", false);
  opts.setPreference("dom.security.https_first", false);
  opts.setPreference("dom.security.https_only_mode", false);
  // Point HTTPS at a closed port so any request that still escapes to TLS
  // fails loudly instead of silently reaching the internet.
  opts.setPreference("network.proxy.ssl", "127.0.0.1");
  opts.setPreference("network.proxy.ssl_port", 1);
  opts.setPreference("extensions.webextensions.uuids", JSON.stringify({ [ADDON_ID]: EXT_UUID }));
  // The proxy answers every URL with the current fixture, so a cached response
  // would silently serve a previous test's HTML.
  opts.setPreference("browser.cache.disk.enable", false);
  opts.setPreference("browser.cache.memory.enable", false);
  opts.setPreference("network.http.use-cache", false);

  // geckodriver will not navigate to moz-extension:// URLs, but with system
  // access it can run privileged script — which is how openExtensionPage()
  // gets the popup and print pages into a tab.
  const service = new firefox.ServiceBuilder().addArguments("--allow-system-access");
  const driver = await new Builder()
    .forBrowser("firefox")
    .setFirefoxOptions(opts)
    .setFirefoxService(service)
    .build();
  const privileged = driver as unknown as firefox.Driver;
  // installAddon lives on the Firefox-specific driver, which Builder types as
  // the generic WebDriver.
  await (driver as unknown as firefox.Driver).installAddon(XPI, true);

  return {
    driver,
    serve(html) {
      currentHtml = html;
    },
    requests,
    extensionUrl(p) {
      return `moz-extension://${EXT_UUID}/${p}`;
    },
    async openExtensionPage(p) {
      const home = await driver.getWindowHandle();
      const before = await driver.getAllWindowHandles();
      await privileged.setContext(firefox.Context.CHROME);
      try {
        await driver.executeScript(
          `const win = Services.wm.getMostRecentWindow("navigator:browser");
           win.gBrowser.selectedTab = win.gBrowser.addTab(arguments[0], {
             triggeringPrincipal: Services.scriptSecurityManager.getSystemPrincipal(),
           });`,
          `moz-extension://${EXT_UUID}/${p}`,
        );
      } finally {
        await privileged.setContext(firefox.Context.CONTENT);
      }
      let fresh: string | undefined;
      for (let i = 0; i < 50 && !fresh; i++) {
        fresh = (await driver.getAllWindowHandles()).find((h) => !before.includes(h));
        if (!fresh) await new Promise((r) => setTimeout(r, 100));
      }
      if (!fresh) throw new Error(`extension page ${p} did not open`);
      await driver.switchTo().window(fresh);
      return async () => {
        await driver.close();
        await driver.switchTo().window(home);
      };
    },
    async close() {
      await driver.quit().catch(() => {});
      await new Promise<void>((r) => proxy.close(() => r()));
      if (existsSync(XPI)) rmSync(XPI);
    },
  };
}
