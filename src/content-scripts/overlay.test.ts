// @vitest-environment happy-dom
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { installFakeExtensionApi, BROWSER_SHAPES, type FakeEnv } from "../test-support/fake-extension-api";
import { resetDom } from "../test-support/dom";
import type { CardEntry } from "../shared/types";

const OVERLAY_ID = "mana-pool-shopping-overlay";

function card(over: Partial<CardEntry> = {}): CardEntry {
  return {
    id: "sol ring__c21__263",
    name: "Sol Ring",
    set: "c21",
    collectorNumber: "263",
    quantity: 1,
    addedFrom: "scryfall.com",
    addedAt: 1000,
    ...over,
  };
}

let env: FakeEnv;

function root(): ShadowRoot {
  const host = document.getElementById(OVERLAY_ID)!;
  return host.shadowRoot!;
}

/** Boot the overlay with a given set of cards already in storage. */
async function boot(cards: CardEntry[], expanded = true) {
  env.setBackgroundHandler((msg, _s, respond) => {
    if (msg.type === "GET_CARDS") {
      respond({ cards, overlayExpanded: expanded });
      return true;
    }
    respond({});
    return true;
  });
  const mod = await import("./overlay");
  mod.initOverlay();
  await vi.waitFor(() => {
    if (!document.getElementById(OVERLAY_ID)) throw new Error("no overlay host");
    if (cards.length && !root().querySelector(".card-item")) throw new Error("not rendered");
  });
  return mod;
}

beforeEach(() => {
  resetDom();
  env = installFakeExtensionApi("chrome");
});

afterEach(() => {
  env.restore();
  vi.resetModules();
});

describe("overlay rendering", () => {
  it("renders a card row with name, set/number, source and price", async () => {
    await boot([card({ manaPoolPrice: 2.5, manaPoolAvailable: true })]);
    const item = root().querySelector(".card-item")!;
    expect(item.querySelector(".card-name")!.textContent).toBe("Sol Ring");
    expect(item.querySelector(".card-meta")!.textContent).toBe("C21 #263 · scryfall.com");
    expect(item.querySelector(".card-price")!.textContent).toBe("$2.50");
  });

  it("multiplies the price by quantity and flags out of stock", async () => {
    await boot([card({ quantity: 3, manaPoolPrice: 2, manaPoolAvailable: false })]);
    expect(root().querySelector(".card-price")!.textContent).toBe("$6.00 · out of stock");
  });

  it("shows a loading state until a price arrives, and unavailable after a null", async () => {
    await boot([card({ id: "a", name: "A" }), card({ id: "b", name: "B", manaPoolPrice: null })]);
    const prices = [...root().querySelectorAll(".card-price")].map((e) => e.textContent);
    expect(prices).toContain("loading price…");
    expect(prices).toContain("price unavailable");
  });

  it("treats a stale price as loading, not unavailable", async () => {
    await boot([card({ manaPoolPrice: null, priceStale: true })]);
    expect(root().querySelector(".card-price")!.textContent).toBe("loading price…");
  });

  it("shows the empty state with no cards", async () => {
    await boot([], true);
    await vi.waitFor(() => expect(root().querySelector(".empty-state")).toBeTruthy());
    expect(root().querySelectorAll(".card-item")).toHaveLength(0);
  });

  it("totals quantity and price in the header", async () => {
    await boot([
      card({ id: "a", name: "A", quantity: 2, manaPoolPrice: 1.5 }),
      card({ id: "b", name: "B", quantity: 1, manaPoolPrice: 4 }),
    ]);
    expect(root().getElementById("total-info")!.textContent).toBe("3 cards | ~$7.00");
  });
});

describe("overlay is hardened against scraped card data", () => {
  // Card names, set codes and collector numbers come from untrusted page DOM.
  const payload = '"><img src=x onerror=alert(1)><span data-x="';

  it("does not create elements from a malicious card name", async () => {
    await boot([card({ name: payload, id: `${payload}__c21__263` })]);
    const list = root().getElementById("card-list")!;
    expect(list.querySelector("img")).toBeNull();
    expect(list.querySelector("span[data-x]")).toBeNull();
    // The name survives intact as text.
    expect(list.querySelector(".card-name")!.textContent).toBe(payload);
  });

  it("does not let a malicious set code inject an attribute or element", async () => {
    await boot([card({ set: payload })]);
    const list = root().getElementById("card-list")!;
    expect(list.querySelector("img")).toBeNull();
    const item = list.querySelector(".card-item") as HTMLElement;
    // The value lands in dataset as data, not as markup.
    expect(item.dataset.set).toBe(payload);
    expect(item.getAttribute("onerror")).toBeNull();
  });

  it("does not let a malicious collector number inject markup", async () => {
    await boot([card({ collectorNumber: payload })]);
    expect(root().getElementById("card-list")!.querySelector("img")).toBeNull();
  });

  it("does not let a malicious addedFrom inject markup", async () => {
    await boot([card({ addedFrom: payload })]);
    expect(root().getElementById("card-list")!.querySelector("img")).toBeNull();
  });

  it("keeps a quote-laden name addressable by its own delete button", async () => {
    const id = `${payload}__c21__263`;
    await boot([card({ name: payload, id })]);
    const del = root().querySelector('[data-action="delete"]') as HTMLElement;
    // The id round-trips through dataset rather than through an HTML attribute
    // string, so the button still targets the right card.
    expect(del.dataset.id).toBe(id);
  });

  it("builds the TCGPlayer link with the name percent-encoded", async () => {
    await boot([card({ name: payload })]);
    const link = root().querySelector(".card-name") as HTMLAnchorElement;
    expect(link.getAttribute("href")).not.toContain('"');
    expect(link.getAttribute("href")).not.toContain("<");
    expect(link.getAttribute("rel")).toBe("noopener noreferrer");
  });
});

describe("overlay interactions", () => {
  it("sends a relative delta for + and -, never an absolute quantity", async () => {
    await boot([card({ quantity: 5 })]);
    env.sent.length = 0;
    (root().querySelector('[data-action="inc"]') as HTMLElement).click();
    (root().querySelector('[data-action="dec"]') as HTMLElement).click();

    const qtyMsgs = env.sent.filter((m) => m.type === "ADJUST_QUANTITY");
    expect(qtyMsgs.map((m) => m.delta)).toEqual([1, -1]);
    // An absolute quantity would lose clicks that outpace the update broadcast.
    expect(env.sent.some((m) => m.type === "UPDATE_QUANTITY")).toBe(false);
  });

  it("sends REMOVE_CARD with the card id", async () => {
    await boot([card()]);
    env.sent.length = 0;
    (root().querySelector('[data-action="delete"]') as HTMLElement).click();
    expect(env.sent).toContainEqual({ type: "REMOVE_CARD", id: "sol ring__c21__263" });
  });

  it("toggles foil for a normal card", async () => {
    await boot([card()]);
    env.sent.length = 0;
    (root().querySelector('[data-action="foil"]') as HTMLElement).click();
    expect(env.sent).toContainEqual({ type: "TOGGLE_FOIL", id: "sol ring__c21__263" });
  });

  it("explains instead of toggling for a foil-only card", async () => {
    await boot([card({ foilOnly: true, foil: true })]);
    env.sent.length = 0;
    const btn = root().querySelector('[data-action="foil"]') as HTMLElement;
    btn.click();
    expect(env.sent.some((m) => m.type === "TOGGLE_FOIL")).toBe(false);
    expect(btn.querySelector(".foil-only-toast")).toBeTruthy();
  });

  it("re-renders when the service worker broadcasts an update", async () => {
    await boot([card()]);
    env.emitToListeners({ type: "CARDS_UPDATED", cards: [card({ id: "z", name: "Zombie" })] });
    await vi.waitFor(() => {
      expect(root().querySelector(".card-name")!.textContent).toBe("Zombie");
    });
  });

  it("sorts alphabetically on demand", async () => {
    await boot([
      card({ id: "b", name: "Bolt", addedAt: 2 }),
      card({ id: "a", name: "Ancestral", addedAt: 1 }),
    ]);
    // Default is most-recent-first.
    expect([...root().querySelectorAll(".card-name")].map((e) => e.textContent)).toEqual(["Bolt", "Ancestral"]);
    (root().querySelector('[data-sort="alpha"]') as HTMLElement).click();
    expect([...root().querySelectorAll(".card-name")].map((e) => e.textContent)).toEqual(["Ancestral", "Bolt"]);
  });
});

describe("overlay initialization", () => {
  it("is idempotent — a second call adds no second host or listener", async () => {
    const mod = await boot([card()]);
    mod.initOverlay();
    mod.initOverlay();
    expect(document.querySelectorAll(`#${OVERLAY_ID}`)).toHaveLength(1);

    // A single broadcast must produce a single re-render, not one per listener.
    const cb = vi.fn();
    mod.onCardsUpdated(cb);
    env.emitToListeners({ type: "CARDS_UPDATED", cards: [card()] });
    await vi.waitFor(() => expect(cb).toHaveBeenCalled());
    expect(cb).toHaveBeenCalledTimes(1);
  });

  it("notifies card-update listeners after the initial load", async () => {
    // Without this the host page's +/✓ buttons stay stale until some unrelated
    // mutation triggers a broadcast.
    env.setBackgroundHandler((msg, _s, respond) => {
      if (msg.type === "GET_CARDS") {
        respond({ cards: [card()], overlayExpanded: false });
        return true;
      }
      respond({});
      return true;
    });
    const mod = await import("./overlay");
    const cb = vi.fn();
    mod.onCardsUpdated(cb);
    mod.initOverlay();
    await vi.waitFor(() => expect(cb).toHaveBeenCalled());
  });
});
