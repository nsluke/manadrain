import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { launchExtension, type ExtensionFixture, PIXEL } from "./harness";

let ext: ExtensionFixture;

beforeAll(async () => {
  ext = await launchExtension();
});
afterAll(async () => {
  await ext?.close();
});

const ADD_BTN = "[data-mana-pool-btn]";

/**
 * A hostile page. Card names, set codes and collector numbers are scraped from
 * page DOM, so everything here is attacker-controlled input to the extension.
 */
const PAYLOAD = `Bolt"><img src=x onerror="window.__pwned=1"><span data-x="`;

/**
 * The payload must appear as literal *text* in the fixture, so the extension
 * scrapes it as a string. Embedding it raw would make the fixture page itself
 * the attacker and corrupt the document structure.
 */
function esc(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

function hostileScryfallPage(): string {
  // The name is read from the card image's label, with the text column as a
  // fallback, so the payload goes in both.
  return `<!doctype html><html><head><title>${esc(PAYLOAD)} · Set (C21) #263 · Scryfall</title></head>
  <body>
    <div class="card-profile">
      <div class="card-image"><div class="card-image-front">
        <img src="${PIXEL}" alt="${esc(PAYLOAD)} (Some Set #263)" title="${esc(PAYLOAD)} (Some Set #263)">
      </div></div>
      <div class="card-text"><span class="card-text-card-name">${esc(PAYLOAD)}</span></div>
    </div>
  </body></html>`;
}

async function reset() {
  await ext.worker.evaluate(() => chrome.storage.local.clear());
}

/** Read the overlay's shadow root as raw HTML plus a few safety probes. */
async function inspectOverlay(page: any) {
  return page.evaluate(() => {
    const host = document.getElementById("mana-pool-shopping-overlay")!;
    const root = host.shadowRoot!;
    return {
      injectedImages: root.querySelectorAll("img[src='x']").length,
      injectedSpans: root.querySelectorAll("span[data-x]").length,
      cardNameText: root.querySelector(".card-name")?.textContent ?? null,
      pwned: (window as any).__pwned ?? null,
    };
  });
}

describe("hostile card data cannot escape into markup", () => {
  it("stores the payload verbatim but never executes it in the overlay", async () => {
    await reset();
    const dialogs: string[] = [];
    const page = await ext.openSite("https://scryfall.com/card/c21/263/x", hostileScryfallPage());
    page.on("dialog", (d: any) => {
      dialogs.push(d.message());
      d.dismiss();
    });

    await page.locator(ADD_BTN).first().click();
    await expect.poll(async () => (await ext.readStorage())?.cards?.length, { timeout: 10_000 }).toBe(1);

    // The name is preserved as data...
    const stored = await ext.readStorage();
    expect(stored.cards[0].name).toContain("onerror");

    // ...but is rendered as text, not markup.
    const probe = await inspectOverlay(page);
    expect(probe.injectedImages).toBe(0);
    expect(probe.injectedSpans).toBe(0);
    expect(probe.pwned).toBeNull();
    expect(probe.cardNameText).toBe(stored.cards[0].name);
    expect(dialogs).toEqual([]);

    await page.close();
  });

  it("never executes the payload in the extension-origin popup", async () => {
    // The popup runs with the extension's own privileges, so injection there is
    // materially worse than on a content page.
    await reset();
    const site = await ext.openSite("https://scryfall.com/card/c21/263/x", hostileScryfallPage());
    await site.locator(ADD_BTN).first().click();
    await expect.poll(async () => (await ext.readStorage())?.cards?.length, { timeout: 10_000 }).toBe(1);

    const popup = await ext.context.newPage();
    const popupErrors: string[] = [];
    popup.on("pageerror", (e: any) => popupErrors.push(String(e)));
    await popup.goto(`chrome-extension://${ext.extensionId}/popup/popup.html`);
    await expect.poll(() => popup.locator(".card-item").count(), { timeout: 10_000 }).toBe(1);

    const probe = await popup.evaluate(() => ({
      injectedImages: document.querySelectorAll("img[src='x']").length,
      pwned: (window as any).__pwned ?? null,
      name: document.querySelector(".card-name")?.textContent ?? null,
    }));
    expect(probe.injectedImages).toBe(0);
    expect(probe.pwned).toBeNull();
    expect(probe.name).toContain("onerror");
    expect(popupErrors).toEqual([]);

    await site.close();
    await popup.close();
  });

  it("keeps the delete button wired to the right card despite quotes in the id", async () => {
    await reset();
    const page = await ext.openSite("https://scryfall.com/card/c21/263/x", hostileScryfallPage());
    await page.locator(ADD_BTN).first().click();
    await expect.poll(async () => (await ext.readStorage())?.cards?.length, { timeout: 10_000 }).toBe(1);

    await page.evaluate(() => {
      const root = document.getElementById("mana-pool-shopping-overlay")!.shadowRoot!;
      (root.querySelector('[data-action="delete"]') as HTMLElement).click();
    });

    await expect.poll(async () => (await ext.readStorage())?.cards?.length ?? 0, { timeout: 10_000 }).toBe(0);
    await page.close();
  });
});

describe("network and permission hygiene", () => {
  it("does not fetch webfonts or any third-party asset from a content page", async () => {
    // The overlay stylesheet used to @import Google Fonts, announcing every
    // page the user visited to a third party.
    await reset();
    const external: string[] = [];
    const page = await ext.context.newPage();
    page.on("request", (r: any) => {
      const u = r.url();
      if (!u.startsWith("chrome-extension://") && !u.startsWith("data:") && !u.includes("scryfall.com")) {
        external.push(u);
      }
    });
    await ext.context.unroute("https://scryfall.com/**");
    await ext.context.route("https://scryfall.com/**", (r: any) =>
      r.fulfill({ contentType: "text/html", body: `<html><body><div class="card-image-front"><img src="${PIXEL}"></div></body></html>` }),
    );
    await page.goto("https://scryfall.com/card/c21/263/x", { waitUntil: "domcontentloaded" });
    await page.waitForSelector("#mana-pool-shopping-overlay", { state: "attached" });
    await page.waitForTimeout(1500);

    expect(external.filter((u) => u.includes("fonts.googleapis.com") || u.includes("fonts.gstatic.com"))).toEqual([]);
    await page.close();
  });

  it("makes no request the fixtures did not serve", async () => {
    // Anything here means a test was silently talking to the real internet.
    expect(ext.escapedRequests).toEqual([]);
  });

  it("requests no more permissions than it uses", async () => {
    const manifest = await ext.worker.evaluate(() => chrome.runtime.getManifest());
    expect(manifest.permissions).toEqual(["storage"]);
    expect(manifest.host_permissions).toEqual([
      "https://manapool.com/*",
      "https://api.scryfall.com/*",
    ]);
  });
});
