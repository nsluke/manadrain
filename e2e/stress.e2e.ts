import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { launchExtension, type ExtensionFixture, scryfallDetailPage, scryfallSearchPage, PIXEL } from "./harness";

let ext: ExtensionFixture;

beforeAll(async () => {
  ext = await launchExtension();
});
afterAll(async () => {
  await ext?.close();
});

const ADD_BTN = "[data-mana-pool-btn]";

async function reset() {
  await ext.worker.evaluate(() => chrome.storage.local.clear());
}

async function seed(count: number) {
  await ext.worker.evaluate(async (n) => {
    const cards = Array.from({ length: n }, (_, i) => ({
      id: `card-${i}`,
      name: `Test Card ${i}`,
      set: "tst",
      collectorNumber: String(i),
      quantity: 1,
      addedFrom: "seed",
      addedAt: i,
      manaPoolPrice: i % 3 === 0 ? null : i / 10,
      manaPoolAvailable: true,
    }));
    await chrome.storage.local.set({ manaPoolShoppingList: { cards, overlayExpanded: true } });
  }, count);
}

describe("concurrent writes from multiple tabs", () => {
  it("keeps both cards when two tabs add different cards at once", async () => {
    // Note: two tabs clicking the SAME card is deliberately not asserted here.
    // The page button is a toggle bound to list membership, so tab A's add
    // flips tab B's button to selected and B's click then removes the card —
    // racy by design, not a storage defect. The write-serialization guarantee
    // is covered by the message-burst tests below.
    await reset();
    const a = await ext.openSite("https://scryfall.com/card/c21/263/sol-ring", scryfallDetailPage());
    const b = await ext.context.newPage();
    await b.goto("https://scryfall.com/card/lea/161/black-lotus", { waitUntil: "domcontentloaded" });
    await b.waitForSelector(ADD_BTN, { state: "attached", timeout: 15_000 });

    await Promise.all([
      a.locator(ADD_BTN).first().click(),
      b.locator(ADD_BTN).first().click(),
    ]);

    await expect.poll(async () => (await ext.readStorage())?.cards?.length, { timeout: 10_000 }).toBe(2);
    await a.close();
    await b.close();
  });

  it("increments quantity when the same card is added twice concurrently", async () => {
    await reset();
    const page = await ext.context.newPage();
    await page.goto(`chrome-extension://${ext.extensionId}/popup/popup.html`);
    const qty = await page.evaluate(async () => {
      const card = { name: "Sol Ring", set: "c21", collectorNumber: "263", addedFrom: "test" };
      await Promise.all([
        chrome.runtime.sendMessage({ type: "ADD_CARD", card }),
        chrome.runtime.sendMessage({ type: "ADD_CARD", card }),
      ]);
      const r = await chrome.storage.local.get("manaPoolShoppingList");
      return (r.manaPoolShoppingList as any).cards[0].quantity;
    });
    expect(qty).toBe(2);
    await page.close();
  });

  it("keeps every distinct card when many are added in parallel", async () => {
    await reset();
    // Driven from an extension page: a service worker's runtime.sendMessage has
    // no receiver in itself, so the burst has to come from another context.
    const page = await ext.context.newPage();
    await page.goto(`chrome-extension://${ext.extensionId}/popup/popup.html`);
    const total = await page.evaluate(async () => {
      await Promise.all(
        Array.from({ length: 25 }, (_, i) =>
          chrome.runtime.sendMessage({
            type: "ADD_CARD",
            card: { name: `Bulk ${i}`, set: "tst", collectorNumber: String(i), addedFrom: "test" },
          }),
        ),
      );
      const r = await chrome.storage.local.get("manaPoolShoppingList");
      return (r.manaPoolShoppingList as any).cards.length;
    });
    expect(total).toBe(25);
    await page.close();
  });

  it("applies every quantity delta issued in one burst", async () => {
    await reset();
    const page = await ext.context.newPage();
    await page.goto(`chrome-extension://${ext.extensionId}/popup/popup.html`);
    const qty = await page.evaluate(async () => {
      const first: any = await chrome.runtime.sendMessage({
        type: "ADD_CARD",
        card: { name: "Burst", set: "tst", collectorNumber: "1", addedFrom: "test" },
      });
      const id = first.cards[0].id;
      await Promise.all(
        Array.from({ length: 12 }, () => chrome.runtime.sendMessage({ type: "ADJUST_QUANTITY", id, delta: 1 })),
      );
      const r = await chrome.storage.local.get("manaPoolShoppingList");
      return (r.manaPoolShoppingList as any).cards[0].quantity;
    });
    expect(qty).toBe(13);
    await page.close();
  });
});

describe("rapid interaction on the page button", () => {
  it("ends in a state matching storage after fast toggling", async () => {
    await reset();
    const page = await ext.openSite("https://scryfall.com/card/c21/263/sol-ring", scryfallDetailPage());
    const btn = page.locator(ADD_BTN).first();

    // Six clicks: add, remove, add, remove, add, remove -> expect empty.
    for (let i = 0; i < 6; i++) await btn.click();

    await expect.poll(async () => (await ext.readStorage())?.cards?.length ?? 0, { timeout: 10_000 }).toBe(0);
    // The glyph must agree with storage, not drift out of sync.
    await expect.poll(() => btn.textContent(), { timeout: 10_000 }).toBe("+");
    await page.close();
  });
});

describe("large lists", () => {
  it("renders 200 cards in the overlay without error", async () => {
    await reset();
    await seed(200);
    const errors: string[] = [];
    const page = await ext.context.newPage();
    page.on("pageerror", (e) => errors.push(String(e)));
    await page.goto("https://scryfall.com/card/c21/263/sol-ring", { waitUntil: "domcontentloaded" });
    await page.waitForSelector("#mana-pool-shopping-overlay", { state: "attached" });

    const count = await page.evaluate(async () => {
      const host = document.getElementById("mana-pool-shopping-overlay")!;
      for (let i = 0; i < 60; i++) {
        const n = host.shadowRoot!.querySelectorAll(".card-item").length;
        if (n >= 200) return n;
        await new Promise((r) => setTimeout(r, 100));
      }
      return host.shadowRoot!.querySelectorAll(".card-item").length;
    });
    expect(count).toBe(200);
    expect(errors).toEqual([]);
    await page.close();
  });

  it("shows a badge for a large total", async () => {
    await expect.poll(
      () => ext.worker.evaluate(() => chrome.action.getBadgeText({})),
      { timeout: 10_000 },
    ).toBe("200");
  });

  it("sorts by price with missing prices without throwing", async () => {
    const page = await ext.context.newPage();
    await page.goto("https://scryfall.com/card/c21/263/sol-ring", { waitUntil: "domcontentloaded" });
    await page.waitForSelector("#mana-pool-shopping-overlay", { state: "attached" });
    await page.waitForTimeout(500);

    const ok = await page.evaluate(() => {
      const root = document.getElementById("mana-pool-shopping-overlay")!.shadowRoot!;
      (root.querySelector('[data-sort="price"]') as HTMLElement).click();
      const prices = [...root.querySelectorAll(".card-price")].map((e) => e.textContent);
      return prices.length > 0;
    });
    expect(ok).toBe(true);
    await page.close();
  });
});

describe("empty states", () => {
  it("print page handles an empty list", async () => {
    await reset();
    const page = await ext.context.newPage();
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(String(e)));
    await page.goto(`chrome-extension://${ext.extensionId}/print/print.html`);
    await expect.poll(() => page.locator("#page-info").textContent(), { timeout: 10_000 }).toBe("0 cards");
    expect(await page.locator(".sheet").count()).toBe(0);
    expect(errors).toEqual([]);
    await page.close();
  });

  it("popup handles an empty list", async () => {
    await reset();
    const page = await ext.context.newPage();
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(String(e)));
    await page.goto(`chrome-extension://${ext.extensionId}/popup/popup.html`);
    await page.waitForSelector("#empty-state");
    expect(await page.locator(".card-item").count()).toBe(0);
    expect(await page.locator("#card-count").textContent()).toBe("0 cards");
    expect(errors).toEqual([]);
    await page.close();
  });
});

describe("corrupt storage", () => {
  it("recovers from a malformed record instead of breaking the overlay", async () => {
    await ext.worker.evaluate(() =>
      chrome.storage.local.set({ manaPoolShoppingList: { cards: "not-an-array", overlayExpanded: 7 } }),
    );
    const errors: string[] = [];
    const page = await ext.context.newPage();
    page.on("pageerror", (e) => errors.push(String(e)));
    await page.goto("https://scryfall.com/card/c21/263/sol-ring", { waitUntil: "domcontentloaded" });
    await page.waitForSelector("#mana-pool-shopping-overlay", { state: "attached" });
    await page.waitForTimeout(800);

    const state = await page.evaluate(() => {
      const root = document.getElementById("mana-pool-shopping-overlay")!.shadowRoot!;
      return {
        items: root.querySelectorAll(".card-item").length,
        empty: !!root.querySelector(".empty-state"),
      };
    });
    expect(state.items).toBe(0);
    expect(errors).toEqual([]);
    await page.close();
  });

  it("still accepts a new card after recovering", async () => {
    const page = await ext.openSite("https://scryfall.com/card/c21/263/sol-ring", scryfallDetailPage());
    await page.locator(ADD_BTN).first().click();
    await expect.poll(async () => (await ext.readStorage())?.cards?.length, { timeout: 10_000 }).toBe(1);
    await page.close();
  });
});
