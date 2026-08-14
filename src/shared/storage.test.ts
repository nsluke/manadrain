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
      async get(key: string) {
        await delay();
        return key in data ? { [key]: structuredClone(data[key]) } : {};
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

const { addCard, adjustQuantity, loadCards, clearCards, setOverlayExpanded, updateQuantity } =
  await import("./storage");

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
});
