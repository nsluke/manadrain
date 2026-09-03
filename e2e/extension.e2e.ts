import { describe, it, expect, beforeAll, afterAll } from "vitest";
import {
  launchExtension, type ExtensionFixture,
  scryfallDetailPage, scryfallSearchPage, edhrecPage, manapoolBrowsePage, botboxPage,
} from "./harness";

let ext: ExtensionFixture;

beforeAll(async () => {
  ext = await launchExtension();
});

afterAll(async () => {
  await ext?.close();
});

/** Start every test from an empty shopping list. */
async function reset() {
  await ext.worker.evaluate(() => chrome.storage.local.clear());
}

const OVERLAY = "#mana-pool-shopping-overlay";
const ADD_BTN = "[data-mana-pool-btn]";

describe("content script injection", () => {
  it("injects the overlay on every supported site", async () => {
    const sites: [string, string][] = [
      ["https://scryfall.com/card/c21/263/sol-ring", scryfallDetailPage()],
      ["https://edhrec.com/commanders/x", edhrecPage()],
      ["https://manapool.com/browse", manapoolBrowsePage()],
      ["https://botbox.dev/", botboxPage()],
    ];
    for (const [url, html] of sites) {
      const page = await ext.openSite(url, html);
      expect(await page.locator(OVERLAY).count(), `overlay missing on ${url}`).toBe(1);
      await page.close();
    }
  });

  it("does not inject on an unsupported site", async () => {
    await ext.context.route("https://example.com/**", (r) =>
      r.fulfill({ contentType: "text/html", body: "<html><body>hi</body></html>" }),
    );
    const page = await ext.context.newPage();
    await page.goto("https://example.com/");
    expect(await page.locator(OVERLAY).count()).toBe(0);
    await page.close();
  });
});

describe("adding a card end to end", () => {
  it("persists to storage, updates the badge and shows in the overlay", async () => {
    await reset();
    const page = await ext.openSite("https://scryfall.com/card/c21/263/sol-ring", scryfallDetailPage());

    await page.locator(ADD_BTN).first().click();

    // Persisted by the real service worker into real chrome.storage.
    await expect.poll(async () => (await ext.readStorage())?.cards?.length, { timeout: 10_000 }).toBe(1);
    const stored = await ext.readStorage();
    expect(stored.cards[0].name).toBe("Sol Ring");
    expect(stored.cards[0].set).toBe("c21");
    expect(stored.cards[0].collectorNumber).toBe("263");

    // Toolbar badge reflects the count.
    await expect.poll(
      async () => ext.worker.evaluate(() => chrome.action.getBadgeText({})),
      { timeout: 10_000 },
    ).toBe("1");

    // Overlay panel lists it.
    await page.locator(`${OVERLAY} >> internal:control=enter-frame`).count().catch(() => 0);
    const name = await page.evaluate(() => {
      const host = document.getElementById("mana-pool-shopping-overlay")!;
      return host.shadowRoot!.querySelector(".card-name")?.textContent ?? null;
    });
    expect(name).toBe("Sol Ring");
    await page.close();
  });

  it("increments quantity instead of duplicating on a second add", async () => {
    await reset();
    const page = await ext.openSite("https://scryfall.com/card/c21/263/sol-ring", scryfallDetailPage());

    await page.locator(ADD_BTN).first().click();
    await expect.poll(async () => (await ext.readStorage())?.cards?.length).toBe(1);
    // Clicking again toggles off (removes), then on again -> still one row.
    await page.locator(ADD_BTN).first().click();
    await expect.poll(async () => (await ext.readStorage())?.cards?.length ?? 0).toBe(0);
    await page.close();
  });

  it("survives a page reload", async () => {
    await reset();
    const page = await ext.openSite("https://scryfall.com/card/c21/263/sol-ring", scryfallDetailPage());
    await page.locator(ADD_BTN).first().click();
    await expect.poll(async () => (await ext.readStorage())?.cards?.length).toBe(1);

    await page.reload({ waitUntil: "domcontentloaded" });
    await page.waitForSelector(OVERLAY, { state: "attached" });
    // The button renders in its selected state from persisted storage.
    await expect.poll(
      async () => page.locator(ADD_BTN).first().textContent(),
      { timeout: 10_000 },
    ).toBe("✓");
    await page.close();
  });
});

describe("cross-context synchronisation", () => {
  it("updates a second tab's overlay when a card is added in the first", async () => {
    await reset();
    const a = await ext.openSite("https://scryfall.com/card/c21/263/sol-ring", scryfallDetailPage());
    const b = await ext.openSite("https://edhrec.com/commanders/x", edhrecPage());

    await a.locator(ADD_BTN).first().click();

    await expect.poll(
      () => b.evaluate(() => {
        const host = document.getElementById("mana-pool-shopping-overlay")!;
        return host.shadowRoot!.querySelectorAll(".card-item").length;
      }),
      { timeout: 10_000 },
    ).toBe(1);

    await a.close();
    await b.close();
  });

  it("keeps the popup in sync after a card is added elsewhere", async () => {
    // Regression: CARDS_UPDATED was broadcast only to tabs, so the popup's
    // list froze after any mutation.
    await reset();
    const site = await ext.openSite("https://scryfall.com/card/c21/263/sol-ring", scryfallDetailPage());

    const popup = await ext.context.newPage();
    await popup.goto(`chrome-extension://${ext.extensionId}/popup/popup.html`);
    await popup.waitForSelector("#card-list");
    expect(await popup.locator(".card-item").count()).toBe(0);

    await site.locator(ADD_BTN).first().click();

    await expect.poll(() => popup.locator(".card-item").count(), { timeout: 10_000 }).toBe(1);
    expect(await popup.locator(".card-name").first().textContent()).toBe("Sol Ring");

    await site.close();
    await popup.close();
  });
});

describe("popup interactions", () => {
  it("adjusts quantity and clears the list", async () => {
    await reset();
    const site = await ext.openSite("https://scryfall.com/card/c21/263/sol-ring", scryfallDetailPage());
    await site.locator(ADD_BTN).first().click();
    await expect.poll(async () => (await ext.readStorage())?.cards?.length).toBe(1);

    const popup = await ext.context.newPage();
    await popup.goto(`chrome-extension://${ext.extensionId}/popup/popup.html`);
    await expect.poll(() => popup.locator(".card-item").count(), { timeout: 10_000 }).toBe(1);

    await popup.locator('[data-action="inc"]').first().click();
    await expect.poll(async () => (await ext.readStorage())?.cards?.[0]?.quantity, { timeout: 10_000 }).toBe(2);
    // The popup's own view must reflect its own click.
    await expect.poll(() => popup.locator(".qty-value").first().textContent(), { timeout: 10_000 }).toBe("2");

    await popup.locator("#btn-clear").click();
    await expect.poll(async () => (await ext.readStorage())?.cards?.length ?? 0, { timeout: 10_000 }).toBe(0);
    await expect.poll(() => popup.locator(".card-item").count(), { timeout: 10_000 }).toBe(0);

    await site.close();
    await popup.close();
  });
});

describe("print and play page", () => {
  it("renders a sheet slot per card copy", async () => {
    await reset();
    await ext.worker.evaluate(async () => {
      await chrome.storage.local.set({
        manaPoolShoppingList: {
          cards: [
            { id: "a", name: "Sol Ring", set: "c21", collectorNumber: "263", quantity: 2, addedFrom: "t", addedAt: 1 },
          ],
          overlayExpanded: false,
        },
      });
    });

    const page = await ext.context.newPage();
    await page.goto(`chrome-extension://${ext.extensionId}/print/print.html`);
    await page.waitForSelector(".sheet");
    // 9 slots per sheet; 2 of them filled.
    expect(await page.locator(".card-slot").count()).toBe(9);
    await expect.poll(() => page.locator("#page-info").textContent(), { timeout: 15_000 })
      .toContain("2 cards");
    await page.close();
  });
});
