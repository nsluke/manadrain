import { describe, it, expect, beforeAll, afterAll } from "vitest";
import type { Page } from "playwright";
import {
  launchExtension, type ExtensionFixture,
  scryfallCardPage, scryfallSearchPage, edhrecPage, edhrecTextRow, manapoolBrowsePage, manapoolCardPage,
  manapoolMassEntryPage, botboxPage,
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
const SOL_RING_URL = "https://scryfall.com/card/c21/263/sol-ring";

/** `name|set|number` of every button on the page, in document order. */
function identities(page: Page): Promise<string[]> {
  return page.evaluate((sel) =>
    [...document.querySelectorAll<HTMLElement>(sel)].map((b) =>
      [b.dataset.mpName, b.dataset.mpSet, b.dataset.mpNumber].filter((v) => v != null).join("|"),
    ), ADD_BTN);
}

/** Run a function against the overlay's shadow root. */
function inPanel<T>(page: Page, fn: (root: ShadowRoot) => T): Promise<T> {
  return page.evaluate(
    `(${fn.toString()})(document.getElementById("mana-pool-shopping-overlay").shadowRoot)`,
  ) as Promise<T>;
}

async function cardCount(): Promise<number> {
  return (await ext.readStorage())?.cards?.length ?? 0;
}

describe("content script injection", () => {
  it("injects the overlay on every supported site", async () => {
    const sites: [string, string][] = [
      [SOL_RING_URL, scryfallCardPage()],
      ["https://edhrec.com/commanders/x", edhrecPage()],
      ["https://manapool.com/cards", manapoolBrowsePage()],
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

describe("card buttons on each site's real markup", () => {
  it("scryfall: one button per grid tile, each with its own printing", async () => {
    const page = await ext.openSite("https://scryfall.com/search?q=ring", scryfallSearchPage());
    await expect.poll(() => identities(page), { timeout: 10_000 })
      .toEqual(["Sol Ring|c21|263", "Black Lotus|lea|232"]);
    await page.close();
  });

  it("edhrec: one button per card image, none on header art or navigation", async () => {
    const page = await ext.openSite("https://edhrec.com/commanders/x", edhrecPage(["Sol Ring", "Mana Crypt"]));
    await expect.poll(() => identities(page), { timeout: 10_000 }).toEqual(["Sol Ring", "Mana Crypt"]);
    expect(await page.locator(`nav ${ADD_BTN}`).count()).toBe(0);
    await page.close();
  });

  it("edhrec: text rows get a button inside the row", async () => {
    const html = edhrecPage([]).replace("<main>", `<main><ul>${edhrecTextRow("Atraxa, Praetors' Voice")}</ul>`);
    const page = await ext.openSite("https://edhrec.com/commanders/x", html);
    await expect.poll(() => identities(page), { timeout: 10_000 }).toEqual(["Atraxa, Praetors' Voice"]);
    expect(await page.locator(`li > ${ADD_BTN}[data-mp-variant="row"]`).count()).toBe(1);
    await page.close();
  });

  it("mana pool: one button per browse tile, with the starred collector number intact", async () => {
    const page = await ext.openSite("https://manapool.com/cards", manapoolBrowsePage());
    await expect.poll(() => identities(page), { timeout: 10_000 })
      .toEqual(["Sol Ring|c21|263", "Sol Ring|sld|1494★"]);
    await page.close();
  });

  it("mana pool: a card page names its own card and keeps other printings distinct", async () => {
    const page = await ext.openSite("https://manapool.com/card/c21/263/sol-ring", manapoolCardPage());
    await expect.poll(() => identities(page), { timeout: 10_000 })
      .toEqual(["Sol Ring|c21|263", "Sol Ring|sld|1494★"]);
    await page.close();
  });

  it("botbox: one button per pack slot, clear of the site's info link", async () => {
    const page = await ext.openSite("https://botbox.dev/", botboxPage());
    await expect.poll(() => identities(page), { timeout: 10_000 })
      .toEqual(["Three Tree City|blb|340", "Swamp|blb|270"]);
    expect(await page.locator(`${ADD_BTN}[data-mp-corner="top-left"]`).count()).toBe(2);
    await page.close();
  });
});

describe("card button presentation", () => {
  it("is hidden until its card is hovered, and stays visible once selected", async () => {
    await reset();
    const page = await ext.openSite("https://scryfall.com/search?q=ring", scryfallSearchPage());
    const tile = page.locator(".card-grid-item-card").first();
    const btn = tile.locator(ADD_BTN);
    await btn.waitFor({ state: "attached" });
    const opacity = () => btn.evaluate((b) => getComputedStyle(b).opacity);

    await page.mouse.move(0, 0);
    await expect.poll(opacity).toBe("0");
    await tile.hover();
    await expect.poll(opacity).toBe("1");

    await btn.click();
    await page.mouse.move(0, 0);
    await expect.poll(() => btn.getAttribute("data-selected")).toBe("true");
    await expect.poll(opacity).toBe("1");
    await page.close();
  });

  it("cannot be restyled by the host page's own button rules", async () => {
    await reset();
    const hostile = `<style>
      button { width: 300px !important; height: 90px !important; background: red !important;
               text-transform: uppercase !important; position: static !important; opacity: 1 !important; }
    </style>`;
    const page = await ext.openSite(SOL_RING_URL, scryfallCardPage().replace("</head>", `${hostile}</head>`));
    const btn = page.locator(ADD_BTN).first();
    await btn.waitFor({ state: "attached" });
    const style = await btn.evaluate((b) => {
      const cs = getComputedStyle(b);
      return { width: cs.width, height: cs.height, position: cs.position, bg: cs.backgroundImage };
    });
    expect(style.width).toBe("30px");
    expect(style.height).toBe("30px");
    expect(style.position).toBe("absolute");
    expect(style.bg).toContain("linear-gradient");
    await page.close();
  });
});

describe("adding a card end to end", () => {
  it("persists to storage, updates the badge and shows in the overlay", async () => {
    await reset();
    const page = await ext.openSite(SOL_RING_URL, scryfallCardPage());

    await page.locator(ADD_BTN).first().click();

    // Persisted by the real service worker into real chrome.storage.
    await expect.poll(cardCount, { timeout: 10_000 }).toBe(1);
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
    await expect.poll(() => inPanel(page, (r) => r.querySelector(".card-name")?.textContent ?? null), { timeout: 10_000 })
      .toBe("Sol Ring");
    expect(await inPanel(page, (r) => r.querySelector(".card-meta")?.textContent)).toBe("C21 #263 · scryfall.com");
    await page.close();
  });

  it("toggles: a second click on the same card removes it", async () => {
    await reset();
    const page = await ext.openSite(SOL_RING_URL, scryfallCardPage());

    await page.locator(ADD_BTN).first().click();
    await expect.poll(cardCount).toBe(1);
    await page.locator(ADD_BTN).first().click();
    await expect.poll(cardCount).toBe(0);
    await page.close();
  });

  it("adds by name from edhrec without following the card's link", async () => {
    await reset();
    const page = await ext.openSite("https://edhrec.com/commanders/x", edhrecPage(["Sol Ring"]));
    await page.locator(ADD_BTN).first().waitFor({ state: "attached" });
    await page.locator(".piGH7G_container").first().hover();
    await page.locator(ADD_BTN).first().click();

    await expect.poll(cardCount, { timeout: 10_000 }).toBe(1);
    const stored = await ext.readStorage();
    expect(stored.cards[0].name).toBe("Sol Ring");
    expect(stored.cards[0].set).toBeUndefined();
    expect(page.url()).toBe("https://edhrec.com/commanders/x");
    await page.close();
  });

  it("adds from a mana pool tile whose image sits under the site's own link", async () => {
    // The real click has to land on the button, not on Mana Pool's overlay link.
    await reset();
    const page = await ext.openSite("https://manapool.com/cards", manapoolBrowsePage());
    await page.locator(ADD_BTN).first().waitFor({ state: "attached" });
    await page.locator("article").first().hover();
    await page.locator(ADD_BTN).first().click();

    await expect.poll(cardCount, { timeout: 10_000 }).toBe(1);
    expect(page.url()).toBe("https://manapool.com/cards");
    await page.close();
  });

  it("survives a page reload", async () => {
    await reset();
    const page = await ext.openSite(SOL_RING_URL, scryfallCardPage());
    await page.locator(ADD_BTN).first().click();
    await expect.poll(cardCount).toBe(1);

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

describe("the in-page panel", () => {
  async function openPanelWith(cards: number, viewport = { width: 1280, height: 800 }) {
    await ext.worker.evaluate(async (n) => {
      const list = Array.from({ length: n }, (_, i) => ({
        id: `card-${i}`, name: `Test Card ${i}`, set: "tst", collectorNumber: String(i), quantity: 1,
        addedFrom: "seed", addedAt: i, manaPoolPrice: 1, manaPoolAvailable: true, pricedAt: Date.now(),
        imageUrl: "https://cards.scryfall.io/normal/front/a/b/x.jpg",
      }));
      await chrome.storage.local.set({ manaPoolShoppingList: { cards: list, overlayExpanded: true } });
    }, cards);
    const page = await ext.openSite(SOL_RING_URL, scryfallCardPage());
    await page.setViewportSize(viewport);
    await expect.poll(() => inPanel(page, (r) => r.querySelectorAll(".card-item").length), { timeout: 10_000 }).toBe(cards);
    return page;
  }

  it("keeps its header and buy button on screen in a short window", async () => {
    // Regression: a fixed 480px panel ran off the top of a short window.
    const page = await openPanelWith(30, { width: 1100, height: 480 });
    const geo = await inPanel(page, (r) => ({
      headerTop: r.querySelector(".panel-header")!.getBoundingClientRect().top,
      buyBottom: r.getElementById("btn-tcgplayer")!.getBoundingClientRect().bottom,
      viewport: window.innerHeight,
    }));
    expect(geo.headerTop).toBeGreaterThanOrEqual(0);
    expect(geo.buyBottom).toBeLessThanOrEqual(geo.viewport);
    await page.close();
  });

  it("fits a phone-width window", async () => {
    const page = await openPanelWith(3, { width: 360, height: 700 });
    const box = await inPanel(page, (r) => {
      const b = r.getElementById("panel")!.getBoundingClientRect();
      return { left: b.left, right: b.right, viewport: window.innerWidth };
    });
    expect(box.left).toBeGreaterThanOrEqual(0);
    expect(box.right).toBeLessThanOrEqual(box.viewport);
    await page.close();
  });

  it("shows the card preview beside the panel, never over the row being used", async () => {
    // Regression: the preview trailed the pointer and covered the row's own
    // quantity and delete buttons.
    const page = await openPanelWith(4);
    const target = await inPanel(page, (r) => {
      const b = r.querySelectorAll(".card-item .delete-btn")[1].getBoundingClientRect();
      return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
    });
    await page.mouse.move(target.x, target.y);
    await expect.poll(() => inPanel(page, (r) => r.getElementById("tooltip")!.classList.contains("loaded")), { timeout: 10_000 }).toBe(true);
    const geo = await inPanel(page, (r) => {
      const t = r.getElementById("tooltip")!.getBoundingClientRect();
      const p = r.getElementById("panel")!.getBoundingClientRect();
      return { right: t.right, panelLeft: p.left, top: t.top, bottom: t.bottom, viewport: window.innerHeight,
               src: (r.getElementById("tooltip-img") as HTMLImageElement).src };
    });
    expect(geo.right).toBeLessThanOrEqual(geo.panelLeft);
    expect(geo.top).toBeGreaterThanOrEqual(0);
    expect(geo.bottom).toBeLessThanOrEqual(geo.viewport);
    // Loaded straight from the CDN URL resolved at pricing time.
    expect(geo.src).toBe("https://cards.scryfall.io/normal/front/a/b/x.jpg");
    await page.close();
  });

  it("comes back when the page wipes <body>, as a framework re-render does", async () => {
    // Regression: on EDHREC the panel vanished for good the moment React
    // re-rendered the document.
    const page = await openPanelWith(2);
    await page.evaluate(() => document.body.replaceChildren());
    await expect.poll(() => page.locator(OVERLAY).count(), { timeout: 10_000 }).toBe(1);
    expect(await inPanel(page, (r) => r.querySelectorAll(".card-item").length)).toBe(2);
    await page.close();
  });

  it("opens TCGplayer Mass Entry through the affiliate redirect with the list in the link", async () => {
    const page = await openPanelWith(2);
    const opened = await ext.captureOpenedTabs();
    const popups: string[] = [];
    page.on("popup", (p) => popups.push(p.url()));
    await inPanel(page, (r) => (r.getElementById("btn-tcgplayer") as HTMLElement).click());

    await expect.poll(opened, { timeout: 10_000 }).toHaveLength(1);
    const url = new URL((await opened())[0]);
    expect(url.origin + url.pathname).toBe("https://partner.tcgplayer.com/c/6033214/1830156/21018");
    const destination = new URL(url.searchParams.get("u")!);
    expect(destination.origin + destination.pathname).toBe("https://www.tcgplayer.com/massentry");
    expect(destination.searchParams.get("c")).toBe("1 Test Card 0||1 Test Card 1");
    // The retired `partner=` parameter makes Mass Entry render blank.
    expect(url.href).not.toMatch(/[?&]partner=/);
    expect(destination.searchParams.has("partner")).toBe(false);

    // The background opened it, so the page must not open a second tab itself.
    await page.waitForTimeout(500);
    expect(popups).toEqual([]);
    expect(await opened()).toHaveLength(1);
    await page.close();
  });
});

describe("the Mana Pool buttons", () => {
  /** What Mana Pool's page does with the `deck` parameter. */
  function decodeDeck(url: string): string {
    const param = new URL(url).searchParams.get("deck")!;
    return Buffer.from(param.replace(/-/g, "+").replace(/_/g, "/"), "base64").toString("utf8");
  }

  async function seed(cards: object[]) {
    await ext.worker.evaluate(async (list) => {
      await chrome.storage.local.clear();
      await chrome.storage.local.set({
        manaPoolShoppingList: {
          cards: list.map((c: any, i: number) => ({
            id: `card-${i}`, quantity: 1, addedFrom: "seed", addedAt: 1000 - i,
            manaPoolPrice: 1, manaPoolAvailable: true, pricedAt: Date.now(), ...c,
          })),
          overlayExpanded: true,
        },
      });
    }, cards);
  }

  const LIST = [
    { name: "Sol Ring", set: "c21", collectorNumber: "263", quantity: 3 },
    { name: "Atraxa, Praetors' Voice" },
    { name: "Lightning Bolt", set: "m10", collectorNumber: "146", foil: true },
  ];
  const LIST_TEXT = "3 Sol Ring [C21] 263\n1 Atraxa, Praetors' Voice\n1 Lightning Bolt [M10] 146 *F*";

  async function openPanel() {
    const page = await ext.openSite(SOL_RING_URL, scryfallCardPage());
    await expect.poll(() => inPanel(page, (r) => r.querySelectorAll(".card-item").length), { timeout: 10_000 })
      .toBeGreaterThan(0);
    return page;
  }

  /** Centre of a panel button, for a real pointer click. */
  function centreOf(page: Page, id: string) {
    return page.evaluate((buttonId) => {
      const box = document.getElementById("mana-pool-shopping-overlay")!.shadowRoot!
        .getElementById(buttonId)!.getBoundingClientRect();
      return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    }, id);
  }

  it("copy puts the list on the clipboard in Mana Pool's syntax", async () => {
    await seed(LIST);
    await ext.context.grantPermissions(["clipboard-read", "clipboard-write"], { origin: "https://scryfall.com" });
    const page = await openPanel();
    await page.bringToFront();
    // A real click: the clipboard needs a user gesture.
    const at = await centreOf(page, "btn-copy");
    await page.mouse.click(at.x, at.y);

    await expect.poll(() => inPanel(page, (r) => r.getElementById("toast")!.textContent), { timeout: 10_000 })
      .toBe("Copied for Mana Pool");
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(LIST_TEXT);
    await page.close();
  });

  it("open sends the list to Mass Entry in the link, from the panel", async () => {
    await seed(LIST);
    const page = await openPanel();
    const opened = await ext.captureOpenedTabs();
    await inPanel(page, (r) => (r.getElementById("btn-open") as HTMLElement).click());

    await expect.poll(opened, { timeout: 10_000 }).toHaveLength(1);
    const url = (await opened())[0];
    expect(url.startsWith("https://manapool.com/add-deck?deck=")).toBe(true);
    expect(decodeDeck(url)).toBe(LIST_TEXT);
    await page.close();
  });

  it("open sends the list to Mass Entry in the link, from the popup", async () => {
    await seed(LIST);
    const popup = await ext.context.newPage();
    await popup.goto(`chrome-extension://${ext.extensionId}/popup/popup.html`);
    await expect.poll(() => popup.locator(".card-item").count(), { timeout: 10_000 }).toBe(3);
    expect(await popup.locator("#btn-copy").isEnabled()).toBe(true);
    expect(await popup.locator("#btn-open").isEnabled()).toBe(true);

    const opened = await ext.captureOpenedTabs(popup);
    await popup.locator("#btn-open").click();
    await expect.poll(opened, { timeout: 10_000 }).toHaveLength(1);
    expect(decodeDeck((await opened())[0])).toBe(LIST_TEXT);
    await popup.close();
  });

  it("a list too long for a link is handed over and typed into Mass Entry", async () => {
    const many = Array.from({ length: 700 }, (_, i) => ({
      name: `A Reasonably Long Card Name ${i}`, set: "cmm", collectorNumber: String(i),
    }));
    await seed(many);
    const page = await openPanel();
    const opened = await ext.captureOpenedTabs();
    await inPanel(page, (r) => (r.getElementById("btn-open") as HTMLElement).click());

    // The link carries nothing...
    await expect.poll(opened, { timeout: 10_000 }).toEqual(["https://manapool.com/add-deck"]);
    await page.close();

    // ...and the Mana Pool page it leads to receives the list from storage.
    const massEntry = await ext.openSite("https://manapool.com/add-deck", manapoolMassEntryPage());
    await massEntry.evaluate(() => {
      (window as any).__inputs = 0;
      document.querySelector("textarea")!.addEventListener("input", () => (window as any).__inputs++);
    });
    await expect.poll(
      () => massEntry.evaluate(() => document.querySelector("textarea")!.value.split("\n").length),
      { timeout: 10_000 },
    ).toBe(700);
    expect(await massEntry.evaluate(() => document.querySelector("textarea")!.value.split("\n")[0]))
      .toBe("1 A Reasonably Long Card Name 0 [CMM] 0");
    // The page's own bindings only notice the list through an input event.
    expect(await massEntry.evaluate(() => (window as any).__inputs)).toBe(1);

    // Used up: reloading Mass Entry must not type it in again.
    await massEntry.reload({ waitUntil: "domcontentloaded" });
    await massEntry.waitForSelector(OVERLAY, { state: "attached" });
    await massEntry.waitForTimeout(1200);
    expect(await massEntry.evaluate(() => document.querySelector("textarea")!.value)).toBe("");
    await massEntry.close();
  });
});

describe("cross-context synchronisation", () => {
  it("updates a second tab's overlay when a card is added in the first", async () => {
    await reset();
    const a = await ext.openSite(SOL_RING_URL, scryfallCardPage());
    const b = await ext.openSite("https://edhrec.com/commanders/x", edhrecPage());

    await a.locator(ADD_BTN).first().click();

    await expect.poll(() => inPanel(b, (r) => r.querySelectorAll(".card-item").length), { timeout: 10_000 }).toBe(1);
    // ...and the same card's button on the other site follows, matched by name.
    await expect.poll(() => b.locator(ADD_BTN).first().textContent(), { timeout: 10_000 }).toBe("✓");

    await a.close();
    await b.close();
  });

  it("keeps the popup in sync after a card is added elsewhere", async () => {
    // Regression: CARDS_UPDATED was broadcast only to tabs, so the popup's
    // list froze after any mutation.
    await reset();
    const site = await ext.openSite(SOL_RING_URL, scryfallCardPage());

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
  async function openPopupWithSolRing() {
    await reset();
    const site = await ext.openSite(SOL_RING_URL, scryfallCardPage());
    await site.locator(ADD_BTN).first().click();
    await expect.poll(cardCount).toBe(1);
    await site.close();

    const popup = await ext.context.newPage();
    await popup.goto(`chrome-extension://${ext.extensionId}/popup/popup.html`);
    await expect.poll(() => popup.locator(".card-item").count(), { timeout: 10_000 }).toBe(1);
    return popup;
  }

  it("adjusts quantity and clears the list", async () => {
    const popup = await openPopupWithSolRing();

    await popup.locator('[data-action="inc"]').first().click();
    await expect.poll(async () => (await ext.readStorage())?.cards?.[0]?.quantity, { timeout: 10_000 }).toBe(2);
    // The popup's own view must reflect its own click.
    await expect.poll(() => popup.locator(".qty-value").first().textContent(), { timeout: 10_000 }).toBe("2");

    await popup.locator("#btn-clear").click();
    await expect.poll(cardCount, { timeout: 10_000 }).toBe(0);
    await expect.poll(() => popup.locator(".card-item").count(), { timeout: 10_000 }).toBe(0);
    await popup.close();
  });

  it("toggles foil, like the in-page panel", async () => {
    const popup = await openPopupWithSolRing();
    await popup.locator(".foil-btn").first().click();
    await expect.poll(async () => (await ext.readStorage())?.cards?.[0]?.foil, { timeout: 10_000 }).toBe(true);
    await expect.poll(() => popup.locator(".foil-btn.active").count(), { timeout: 10_000 }).toBe(1);
    await popup.close();
  });

  it("opens TCGplayer with the list in the link", async () => {
    const popup = await openPopupWithSolRing();
    const opened = await ext.captureOpenedTabs(popup);
    await popup.locator("#btn-tcgplayer").click();

    await expect.poll(opened, { timeout: 10_000 }).toHaveLength(1);
    const url = new URL((await opened())[0]);
    expect(url.origin).toBe("https://partner.tcgplayer.com");
    const destination = new URL(url.searchParams.get("u")!);
    expect(destination.pathname).toBe("/massentry");
    expect(destination.searchParams.get("c")).toBe("1 Sol Ring");
    await popup.close();
  });

  it("opens the print page from the export menu", async () => {
    const popup = await openPopupWithSolRing();
    const opened = await ext.captureOpenedTabs(popup);
    await popup.locator("#btn-export").click();
    await popup.locator('.export-option[data-format="pdf"]').click();
    await expect.poll(opened, { timeout: 10_000 }).toEqual([`chrome-extension://${ext.extensionId}/print/print.html`]);
    await popup.close();
  });

  it("keeps the export menu inside the popup", async () => {
    const popup = await openPopupWithSolRing();
    await popup.setViewportSize({ width: 380, height: 420 });
    await popup.locator("#btn-export").click();
    const box = await popup.locator("#export-menu").boundingBox();
    expect(box!.y).toBeGreaterThanOrEqual(0);
    expect(box!.x).toBeGreaterThanOrEqual(0);
    expect(box!.x + box!.width).toBeLessThanOrEqual(380);
    expect(await popup.locator(".export-option").count()).toBe(7);

    await popup.keyboard.press("Escape");
    await expect.poll(() => popup.locator("#export-menu.show").count()).toBe(0);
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
