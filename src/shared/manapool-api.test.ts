import { describe, it, expect, vi, beforeEach } from "vitest";
import { fetchCardPrices } from "./manapool-api";

/**
 * Routes Scryfall and Mana Pool requests to canned responses. Each test builds
 * the exact API shape it wants to exercise; unmatched URLs fail the request so
 * a typo shows up as a test failure rather than a silent fallback.
 */
function mockApis(opts: {
  scryfall?: Record<string, unknown | null>;
  manapool?: unknown[];
}) {
  const calls: string[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => {
      calls.push(url);
      if (url.includes("api.scryfall.com")) {
        const key = Object.keys(opts.scryfall ?? {}).find((k) => url.includes(k));
        const body = key ? opts.scryfall![key] : null;
        if (!body) return { ok: false, status: 404, json: async () => ({}) };
        return { ok: true, status: 200, json: async () => body };
      }
      if (url.includes("manapool.com")) {
        return { ok: true, status: 200, json: async () => ({ meta: { as_of: "" }, data: opts.manapool ?? [] }) };
      }
      return { ok: false, status: 404, json: async () => ({}) };
    }),
  );
  return { calls };
}

const SCRY_ID = "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee";

function scryfallCard(prices: Record<string, string | null> = {}) {
  return {
    id: SCRY_ID,
    name: "Sol Ring",
    set: "c21",
    collector_number: "263",
    prices: { usd: null, usd_foil: null, usd_etched: null, ...prices },
  };
}

function product(overrides: Record<string, unknown>) {
  return {
    name: "Sol Ring",
    set_code: "c21",
    number: "263",
    scryfall_id: SCRY_ID,
    available_quantity: 0,
    price_cents: null,
    price_cents_foil: null,
    price_cents_etched: null,
    price_market: null,
    price_market_foil: null,
    url: "",
    ...overrides,
  };
}

// Each test uses a distinct card name/set so the module-level caches, which
// persist across tests, cannot leak results between them.
let n = 0;
function uniqueCard(extra: Record<string, unknown> = {}) {
  n += 1;
  return { id: `id-${n}`, name: `Card ${n}`, ...extra };
}

beforeEach(() => {
  vi.unstubAllGlobals();
});

describe("per-finish availability", () => {
  it("reports foil in stock when only the foil variant has quantity", async () => {
    const card = uniqueCard({ foil: true });
    mockApis({
      scryfall: { "cards/named": scryfallCard() },
      manapool: [
        product({
          available_quantity: 4,
          variants: [
            { finish_id: "NF", condition_id: "NM", available_quantity: 0, low_price: 150 },
            { finish_id: "FO", condition_id: "NM", available_quantity: 4, low_price: 900 },
          ],
        }),
      ],
    });

    const result = (await fetchCardPrices([card])).get(card.id)!;
    expect(result.price).toBe(9);
    expect(result.available).toBe(true);
    // A non-foil stock gap must not be mistaken for a foil-only printing.
    expect(result.foilOnly).toBe(false);
  });

  it("reports non-foil out of stock when only foil has quantity", async () => {
    const card = uniqueCard({ foil: false });
    mockApis({
      scryfall: { "cards/named": scryfallCard() },
      manapool: [
        product({
          available_quantity: 4,
          variants: [
            { finish_id: "NF", condition_id: "NM", available_quantity: 0, low_price: 150 },
            { finish_id: "FO", condition_id: "NM", available_quantity: 4, low_price: 900 },
          ],
        }),
      ],
    });

    const result = (await fetchCardPrices([card])).get(card.id)!;
    expect(result.available).toBe(false);
  });

  it("keeps each finish's own price when both are listed", async () => {
    const nonFoil = uniqueCard({ foil: false });
    const variants = [
      { finish_id: "NF", condition_id: "NM", available_quantity: 5, low_price: 150 },
      { finish_id: "FO", condition_id: "NM", available_quantity: 4, low_price: 900 },
    ];
    mockApis({
      scryfall: { "cards/named": scryfallCard() },
      manapool: [product({ available_quantity: 9, variants })],
    });

    const result = (await fetchCardPrices([nonFoil])).get(nonFoil.id)!;
    expect(result.price).toBe(1.5);
    expect(result.available).toBe(true);
  });
});

describe("foil-only detection", () => {
  it("flags a printing listed only in foil", async () => {
    const card = uniqueCard({});
    mockApis({
      scryfall: { "cards/named": scryfallCard() },
      manapool: [
        product({
          available_quantity: 2,
          variants: [{ finish_id: "FO", condition_id: "NM", available_quantity: 2, low_price: 3500 }],
        }),
      ],
    });

    expect((await fetchCardPrices([card])).get(card.id)!.foilOnly).toBe(true);
  });

  it("does not flag foil-only without variant evidence", async () => {
    const card = uniqueCard({});
    mockApis({
      scryfall: { "cards/named": scryfallCard() },
      manapool: [product({ available_quantity: 3, price_cents_foil: 1200 })],
    });

    expect((await fetchCardPrices([card])).get(card.id)!.foilOnly).toBe(false);
  });
});

describe("Scryfall lookup", () => {
  it("falls back to a name search when the set/number lookup 404s", async () => {
    const card = uniqueCard({ set: "zzz", collectorNumber: "999" });
    const { calls } = mockApis({
      // Only the named endpoint resolves; /cards/zzz/999 returns 404.
      scryfall: { "cards/named": scryfallCard({ usd: "2.50" }) },
      manapool: [],
    });

    const result = (await fetchCardPrices([card])).get(card.id)!;
    expect(calls.some((u) => u.includes("/cards/zzz/999"))).toBe(true);
    expect(calls.some((u) => u.includes("cards/named"))).toBe(true);
    // Scryfall's price is used when Mana Pool returns nothing.
    expect(result.price).toBe(2.5);
  });

  it("returns a result for every requested card even when everything fails", async () => {
    const a = uniqueCard({});
    const b = uniqueCard({});
    mockApis({ scryfall: {}, manapool: [] });

    const results = await fetchCardPrices([a, b]);
    // A card with no result would be pinned at "loading price…" forever.
    expect(results.has(a.id)).toBe(true);
    expect(results.has(b.id)).toBe(true);
    expect(results.get(a.id)!.price).toBeNull();
  });
});

describe("card images", () => {
  it("returns the direct CDN URL of the card's front face", async () => {
    const card = uniqueCard({});
    mockApis({
      scryfall: { "cards/named": { ...scryfallCard({ usd: "1.00" }), image_uris: { normal: "https://cards.scryfall.io/normal/front/a/b/x.jpg?1" } } },
      manapool: [],
    });
    expect((await fetchCardPrices([card])).get(card.id)!.imageUrl).toBe("https://cards.scryfall.io/normal/front/a/b/x.jpg?1");
  });

  it("uses the first face of a double-faced card", async () => {
    const card = uniqueCard({});
    mockApis({
      scryfall: {
        "cards/named": {
          ...scryfallCard({ usd: "1.00" }),
          card_faces: [
            { image_uris: { normal: "https://cards.scryfall.io/normal/front/a/b/front.jpg" } },
            { image_uris: { normal: "https://cards.scryfall.io/normal/back/a/b/back.jpg" } },
          ],
        },
      },
      manapool: [],
    });
    expect((await fetchCardPrices([card])).get(card.id)!.imageUrl).toBe("https://cards.scryfall.io/normal/front/a/b/front.jpg");
  });

  it("refuses an image URL that is not on Scryfall's CDN", async () => {
    // The value ends up in an <img src> on other people's pages.
    const card = uniqueCard({});
    mockApis({
      scryfall: { "cards/named": { ...scryfallCard({ usd: "1.00" }), image_uris: { normal: "https://evil.example/x.jpg" } } },
      manapool: [],
    });
    expect((await fetchCardPrices([card])).get(card.id)!.imageUrl).toBeUndefined();
  });
});
