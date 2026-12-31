import { describe, it, expect, beforeEach, vi } from "vitest";

/**
 * A chrome.storage.local stand-in with a deliberately slow, asynchronous
 * get/set. The delay is what makes the lost-update race observable: without
 * serialization, two concurrent read-modify-writes both read the same snapshot.
 */
function makeFakeStorage() {
  let data: Record<string, unknown> = {};
  const delay = () => new Promise((r) => setTimeout(r, 5));
  return {
    store: () => data,
    local: {
      async get(keys: string | string[]) {
        await delay();
        const out: Record<string, unknown> = {};
        for (const key of Array.isArray(keys) ? keys : [keys]) {
          if (key in data) out[key] = structuredClone(data[key]);
        }
        return out;
      },
      async set(items: Record<string, unknown>) {
        await delay();
        data = { ...data, ...structuredClone(items) };
      },
      async remove(keys: string[]) {
        await delay();
        for (const k of keys) delete data[k];
      },
    },
  };
}

const fake = makeFakeStorage();
vi.stubGlobal("chrome", {
  runtime: { lastError: undefined },
  storage: { local: fake.local },
});

const {
  addCard, adjustQuantity, loadCards, clearCards, setOverlayExpanded, updateQuantity, updateCardPrices,
  saveMassEntryHandoff, takeMassEntryHandoff, MASS_ENTRY_HANDOFF_MS,
} = await import("./storage");

const base = { name: "Sol Ring", set: "c21", collectorNumber: "263", addedFrom: "scryfall.com" };

beforeEach(async () => {
  await clearCards();
  await setOverlayExpanded(false);
});

describe("concurrent mutations", () => {
  it("does not lose adds fired in the same tick", async () => {
    // Ten rapid clicks on the same card's "+" button.
    await Promise.all(Array.from({ length: 10 }, () => addCard(base)));
    const { cards } = await loadCards();
    expect(cards).toHaveLength(1);
    expect(cards[0].quantity).toBe(10);
  });

  it("does not lose adds of different cards fired in the same tick", async () => {
    await Promise.all(
      Array.from({ length: 8 }, (_, i) => addCard({ ...base, name: `Card ${i}` })),
    );
    const { cards } = await loadCards();
    expect(cards).toHaveLength(8);
  });

  it("applies every quantity delta when clicks outpace the update broadcast", async () => {
    await addCard(base);
    const { cards } = await loadCards();
    const id = cards[0].id;
    // Five "+" then two "-", all issued before any response arrives.
    await Promise.all([
      adjustQuantity(id, 1),
      adjustQuantity(id, 1),
      adjustQuantity(id, 1),
      adjustQuantity(id, 1),
      adjustQuantity(id, 1),
      adjustQuantity(id, -1),
      adjustQuantity(id, -1),
    ]);
    const after = await loadCards();
    expect(after.cards[0].quantity).toBe(1 + 5 - 2);
  });

  it("removes the card when a delta takes the quantity to zero", async () => {
    await addCard(base);
    const { cards } = await loadCards();
    await adjustQuantity(cards[0].id, -1);
    expect((await loadCards()).cards).toHaveLength(0);
  });

  it("ignores a non-finite delta rather than corrupting the quantity", async () => {
    await addCard(base);
    const { cards } = await loadCards();
    await adjustQuantity(cards[0].id, NaN);
    expect((await loadCards()).cards[0].quantity).toBe(1);
  });

  it("does not let a card mutation revert a concurrent panel-state change", async () => {
    await addCard(base);
    await Promise.all([setOverlayExpanded(true), addCard(base)]);
    const after = await loadCards();
    expect(after.overlayExpanded).toBe(true);
    expect(after.cards[0].quantity).toBe(2);
  });
});

describe("clearCards", () => {
  it("empties the list but keeps the panel-open preference", async () => {
    await addCard(base);
    await setOverlayExpanded(true);
    await clearCards();
    const after = await loadCards();
    expect(after.cards).toHaveLength(0);
    expect(after.overlayExpanded).toBe(true);
  });
});

describe("updateQuantity", () => {
  it("deletes the card at zero or below", async () => {
    await addCard(base);
    const { cards } = await loadCards();
    await updateQuantity(cards[0].id, 0);
    expect((await loadCards()).cards).toHaveLength(0);
  });
});

describe("loadCards normalization", () => {
  it("drops malformed entries and repairs missing fields", async () => {
    await fake.local.set({
      manaPoolShoppingList: {
        cards: [
          { name: "Good Card", quantity: 3, addedFrom: "x", addedAt: 1, id: "good" },
          { name: "", quantity: 1 },
          null,
          "nonsense",
          { name: "No Id", quantity: -4 },
        ],
        overlayExpanded: true,
      },
    });
    const { cards, overlayExpanded } = await loadCards();
    expect(overlayExpanded).toBe(true);
    expect(cards.map((c) => c.name)).toEqual(["Good Card", "No Id"]);
    // A nonsense quantity is clamped, not carried through as a negative.
    expect(cards[1].quantity).toBe(1);
    expect(cards[1].id).toBeTruthy();
  });

  it("returns defaults for a corrupt record instead of throwing", async () => {
    await fake.local.set({ manaPoolShoppingList: "not an object" });
    const { cards, overlayExpanded } = await loadCards();
    expect(cards).toEqual([]);
    expect(overlayExpanded).toBe(false);
  });

  it("keeps a card image URL only when it is on Scryfall's CDN", async () => {
    // The stored value is used as an <img src> on other people's pages.
    await fake.local.set({
      manaPoolShoppingList: {
        cards: [
          { name: "Good", id: "good", imageUrl: "https://cards.scryfall.io/normal/front/a/b/x.jpg" },
          { name: "Bad", id: "bad", imageUrl: "https://evil.example/x.jpg" },
          { name: "Worse", id: "worse", imageUrl: { toString: "javascript:alert(1)" } },
        ],
        overlayExpanded: false,
      },
    });
    const { cards } = await loadCards();
    expect(cards.map((c) => c.imageUrl)).toEqual(["https://cards.scryfall.io/normal/front/a/b/x.jpg", undefined, undefined]);
  });
});

describe("updateCardPrices", () => {
  it("stores the price, stock state and image, and clears the stale flag", async () => {
    const [card] = await addCard(base);
    const [updated] = await updateCardPrices([
      { id: card.id, price: 1.5, available: true, foilOnly: false, imageUrl: "https://cards.scryfall.io/normal/front/a/b/x.jpg" },
    ]);
    expect(updated.manaPoolPrice).toBe(1.5);
    expect(updated.manaPoolAvailable).toBe(true);
    expect(updated.imageUrl).toBe("https://cards.scryfall.io/normal/front/a/b/x.jpg");
    expect(updated.priceStale).toBeUndefined();
    expect(typeof updated.pricedAt).toBe("number");
  });

  it("keeps an image already on file when a later lookup returns none", async () => {
    const [card] = await addCard(base);
    await updateCardPrices([{ id: card.id, price: 1, available: true, imageUrl: "https://cards.scryfall.io/normal/front/a/b/x.jpg" }]);
    const [updated] = await updateCardPrices([{ id: card.id, price: null, available: false }]);
    expect(updated.imageUrl).toBe("https://cards.scryfall.io/normal/front/a/b/x.jpg");
  });

  it("switches a foil-only card to foil and asks for its price again", async () => {
    const [card] = await addCard(base);
    const [updated] = await updateCardPrices([{ id: card.id, price: 2, available: false, foilOnly: true }]);
    expect(updated.foil).toBe(true);
    // The price just stored was for the non-foil it is no longer.
    expect(updated.priceStale).toBe(true);
  });
});

describe("mass-entry hand-off", () => {
  it("hands the text over exactly once", async () => {
    await saveMassEntryHandoff("1 Sol Ring\n2 Lightning Bolt");
    expect(await takeMassEntryHandoff()).toBe("1 Sol Ring\n2 Lightning Bolt");
    // Taken means gone: a reload of Mass Entry must not paste it again.
    expect(await takeMassEntryHandoff()).toBeNull();
    expect(fake.store().massEntryText).toBeUndefined();
  });

  it("discards a hand-off that was never collected in time", async () => {
    // e.g. the tab failed to open; a visit to Mass Entry an hour later must
    // not have an old list typed into it.
    await fake.local.set({ massEntryText: "1 Stale Card", massEntryAt: Date.now() - MASS_ENTRY_HANDOFF_MS - 1000 });
    expect(await takeMassEntryHandoff()).toBeNull();
    expect(fake.store().massEntryText).toBeUndefined();
  });

  it("ignores malformed stored values", async () => {
    await fake.local.set({ massEntryText: { not: "text" }, massEntryAt: "yesterday" });
    expect(await takeMassEntryHandoff()).toBeNull();
    await fake.local.set({ massEntryText: "1 Sol Ring" });
    // No timestamp means no way to know it is fresh.
    expect(await takeMassEntryHandoff()).toBeNull();
  });

  it("leaves the shopping list alone", async () => {
    await addCard(base);
    await saveMassEntryHandoff("1 Sol Ring");
    await takeMassEntryHandoff();
    expect((await loadCards()).cards).toHaveLength(1);
  });
});
