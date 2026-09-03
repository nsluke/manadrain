// @vitest-environment happy-dom
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { installFakeExtensionApi, type FakeEnv } from "../test-support/fake-extension-api";
import { resetDom } from "../test-support/dom";
import type { CardEntry } from "../shared/types";

const BTN = "[data-mana-pool-btn]";

let env: FakeEnv;
let listCards: CardEntry[] = [];

function entry(over: Partial<CardEntry> = {}): CardEntry {
  return {
    id: "sol ring__c21__263",
    name: "Sol Ring",
    set: "c21",
    collectorNumber: "263",
    quantity: 1,
    addedFrom: "scryfall.com",
    addedAt: 1,
    ...over,
  };
}

function setUrl(path: string) {
  (window as any).happyDOM.setURL(`https://scryfall.com${path}`);
}

/** Load the content script fresh against the current DOM and URL. */
async function loadScript() {
  env.setBackgroundHandler((msg, _s, respond) => {
    if (msg.type === "GET_CARDS") {
      respond({ cards: listCards, overlayExpanded: false });
      return true;
    }
    respond({ cards: listCards });
    return true;
  });
  await import("./scryfall");
  // Let the async GET_CARDS response land.
  await vi.waitFor(() => expect(env.sent.some((m) => m.type === "GET_CARDS")).toBe(true));
  await new Promise((r) => setTimeout(r, 0));
}

beforeEach(() => {
  resetDom();
  listCards = [];
  env = installFakeExtensionApi("chrome");
});

afterEach(() => {
  env.restore();
  vi.resetModules();
});

describe("scryfall card detail page", () => {
  beforeEach(() => {
    setUrl("/card/c21/263/sol-ring");
    document.body.innerHTML = `
      <h1>Sol Ring</h1>
      <div class="card-image-front"><img src="a.jpg" alt="Sol Ring"></div>
    `;
  });

  it("adds an add button to the card image", async () => {
    await loadScript();
    const btn = document.querySelector(`.card-image-front ${BTN}`);
    expect(btn).toBeTruthy();
    expect(btn!.textContent).toBe("+");
  });

  it("stamps card identity on the container so the button can be rebuilt", async () => {
    await loadScript();
    const container = document.querySelector(".card-image-front") as HTMLElement;
    expect(container.getAttribute("data-mp-name")).toBeTruthy();
    expect(container.getAttribute("data-mp-set")).toBe("c21");
    expect(container.getAttribute("data-mp-number")).toBe("263");
  });

  it("sends ADD_CARD when clicked and flips to the selected glyph", async () => {
    await loadScript();
    const btn = document.querySelector(BTN) as HTMLElement;
    btn.click();
    expect(env.sent.some((m) => m.type === "ADD_CARD")).toBe(true);
    expect(btn.textContent).toBe("✓");
  });

  it("KEEPS the add button when an unrelated card update arrives", async () => {
    // Regression: refreshButtonStates used to delete any unselected button
    // whose container was not hovered, and only hover-managed grid tiles could
    // rebuild one — so a detail page silently lost its "+" until reload.
    await loadScript();
    expect(document.querySelector(BTN)).toBeTruthy();

    env.emitToListeners({ type: "CARDS_UPDATED", cards: [entry({ id: "other", name: "Other" })] });
    await new Promise((r) => setTimeout(r, 0));

    expect(document.querySelector(BTN)).toBeTruthy();
  });

  it("shows the selected state on load when the card is already in the list", async () => {
    listCards = [entry()];
    await loadScript();
    await vi.waitFor(() => {
      expect((document.querySelector(BTN) as HTMLElement).textContent).toBe("✓");
    });
  });

  it("falls back to a button near the title when there is no card image", async () => {
    document.body.innerHTML = `<h1>Sol Ring</h1>`;
    await loadScript();
    expect(document.querySelector(`h1 ${BTN}`)).toBeTruthy();
  });
});

describe("scryfall search results", () => {
  beforeEach(() => {
    setUrl("/search?q=ring");
    document.body.innerHTML = `
      <div class="card-grid-item">
        <a href="/card/c21/263/sol-ring"><img src="a.jpg" alt="Sol Ring"></a>
      </div>
      <div class="card-grid-item">
        <a href="/card/lea/161/black-lotus"><img src="b.jpg" alt="Black Lotus"></a>
      </div>
    `;
  });

  it("marks grid tiles as hover-managed and adds no button until hover", async () => {
    await loadScript();
    const tiles = document.querySelectorAll(".card-grid-item");
    expect(tiles).toHaveLength(2);
    for (const t of tiles) expect(t.getAttribute("data-mp-hover")).toBe("true");
    expect(document.querySelectorAll(BTN)).toHaveLength(0);
  });

  it("adds a button on hover and removes it on leave", async () => {
    await loadScript();
    const tile = document.querySelector(".card-grid-item") as HTMLElement;
    tile.dispatchEvent(new Event("mouseenter"));
    expect(tile.querySelector(BTN)).toBeTruthy();
    tile.dispatchEvent(new Event("mouseleave"));
    expect(tile.querySelector(BTN)).toBeNull();
  });

  it("keeps a selected button after the pointer leaves", async () => {
    await loadScript();
    const tile = document.querySelector(".card-grid-item") as HTMLElement;
    tile.dispatchEvent(new Event("mouseenter"));
    (tile.querySelector(BTN) as HTMLElement).click();
    tile.dispatchEvent(new Event("mouseleave"));
    expect(tile.querySelector(BTN)).toBeTruthy();
  });

  it("shows a button immediately for a card already in the list", async () => {
    listCards = [entry()];
    await loadScript();
    await vi.waitFor(() => {
      const tile = document.querySelector(".card-grid-item")!;
      expect(tile.querySelector(BTN)).toBeTruthy();
    });
  });

  it("gives each tile its own identity", async () => {
    await loadScript();
    const names = [...document.querySelectorAll(".card-grid-item")].map((t) => t.getAttribute("data-mp-name"));
    expect(names).toEqual(["Sol Ring", "Black Lotus"]);
  });
});
