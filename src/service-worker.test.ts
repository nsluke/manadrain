// @vitest-environment happy-dom
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { installFakeExtensionApi, BROWSER_SHAPES, type FakeEnv } from "./test-support/fake-extension-api";

let env: FakeEnv;

/**
 * Boots the real service worker against the fake bus and returns a `send`
 * that goes through the shim, exactly as a content script or the popup would.
 */
async function bootWorker() {
  // Never let a test reach the network.
  vi.stubGlobal("fetch", vi.fn(async () => ({ ok: false, status: 503, json: async () => ({}) })));
  await import("./service-worker");
  env.useListenerAsBackground(0);
  const { sendMessage } = await import("./shared/browser-api");
  return sendMessage;
}

const CARD = { name: "Sol Ring", set: "c21", collectorNumber: "263", addedFrom: "scryfall.com" };

afterEach(() => {
  env.restore();
  vi.unstubAllGlobals();
  vi.resetModules();
});

describe.each(BROWSER_SHAPES)("service worker message routing on %s", (shape) => {
  beforeEach(() => {
    env = installFakeExtensionApi(shape);
  });

  it("ADD_CARD persists the card and answers with the list", async () => {
    const send = await bootWorker();
    const res: any = await send({ type: "ADD_CARD", card: CARD });
    expect(res.cards).toHaveLength(1);
    expect(res.cards[0].name).toBe("Sol Ring");

    const stored: any = env.store.manaPoolShoppingList;
    expect(stored.cards).toHaveLength(1);
  });

  it("GET_CARDS returns what was stored", async () => {
    const send = await bootWorker();
    await send({ type: "ADD_CARD", card: CARD });
    const res: any = await send({ type: "GET_CARDS" });
    expect(res.cards[0].name).toBe("Sol Ring");
    expect(res.overlayExpanded).toBe(false);
  });

  it("adding the same card twice increments quantity rather than duplicating", async () => {
    const send = await bootWorker();
    await send({ type: "ADD_CARD", card: CARD });
    const res: any = await send({ type: "ADD_CARD", card: CARD });
    expect(res.cards).toHaveLength(1);
    expect(res.cards[0].quantity).toBe(2);
  });

  it("ADJUST_QUANTITY applies a delta and deletes at zero", async () => {
    const send = await bootWorker();
    const added: any = await send({ type: "ADD_CARD", card: CARD });
    const id = added.cards[0].id;

    const up: any = await send({ type: "ADJUST_QUANTITY", id, delta: 2 });
    expect(up.cards[0].quantity).toBe(3);

    const gone: any = await send({ type: "ADJUST_QUANTITY", id, delta: -3 });
    expect(gone.cards).toHaveLength(0);
  });

  it("REMOVE_CARD removes only the named card", async () => {
    const send = await bootWorker();
    await send({ type: "ADD_CARD", card: CARD });
    const two: any = await send({ type: "ADD_CARD", card: { ...CARD, name: "Mana Crypt" } });
    const id = two.cards.find((c: any) => c.name === "Sol Ring").id;

    const res: any = await send({ type: "REMOVE_CARD", id });
    expect(res.cards.map((c: any) => c.name)).toEqual(["Mana Crypt"]);
  });

  it("CLEAR_CARDS empties the list but keeps the panel preference", async () => {
    const send = await bootWorker();
    await send({ type: "ADD_CARD", card: CARD });
    await send({ type: "SET_OVERLAY_EXPANDED", expanded: true });

    const res: any = await send({ type: "CLEAR_CARDS" });
    expect(res.cards).toHaveLength(0);

    const after: any = await send({ type: "GET_CARDS" });
    expect(after.overlayExpanded).toBe(true);
  });

  it("TOGGLE_FOIL flips foil and marks the price stale", async () => {
    const send = await bootWorker();
    const added: any = await send({ type: "ADD_CARD", card: CARD });
    const res: any = await send({ type: "TOGGLE_FOIL", id: added.cards[0].id });
    expect(res.cards[0].foil).toBe(true);
    expect(res.cards[0].priceStale).toBe(true);
  });

  it("broadcasts CARDS_UPDATED so other contexts re-render", async () => {
    const send = await bootWorker();
    const seen: any[] = [];
    env.listeners.push((msg) => {
      if (msg?.type === "CARDS_UPDATED") seen.push(msg);
    });

    await send({ type: "ADD_CARD", card: CARD });
    await vi.waitFor(() => expect(seen.length).toBeGreaterThan(0));
    expect(seen[0].cards[0].name).toBe("Sol Ring");
  });

  it("ignores an unknown message type without throwing", async () => {
    const send = await bootWorker();
    await expect(send({ type: "NOT_A_REAL_MESSAGE" })).resolves.toBeUndefined();
  });

  it("survives a malformed message with no type", async () => {
    const send = await bootWorker();
    await expect(send({})).resolves.toBeUndefined();
    await expect(send(null)).resolves.toBeUndefined();
  });

  it("does not lose concurrent adds issued in the same tick", async () => {
    const send = await bootWorker();
    await Promise.all(Array.from({ length: 8 }, () => send({ type: "ADD_CARD", card: CARD })));
    const res: any = await send({ type: "GET_CARDS" });
    expect(res.cards).toHaveLength(1);
    expect(res.cards[0].quantity).toBe(8);
  });

  it("OPEN_TAB opens TCGplayer links and nothing else", async () => {
    const send = await bootWorker();
    const ok: any = await send({ type: "OPEN_TAB", url: "https://partner.tcgplayer.com/c/1/2/3?u=x" });
    expect(ok.opened).toBe(true);
    expect(env.openedTabs).toEqual(["https://partner.tcgplayer.com/c/1/2/3?u=x"]);

    // A content script runs inside pages it does not control; the background
    // must not become a way to open arbitrary URLs.
    for (const url of ["https://evil.example/", "javascript:alert(1)", "chrome://settings", undefined, 42]) {
      const res: any = await send({ type: "OPEN_TAB", url });
      expect(res.opened).toBe(false);
    }
    expect(env.openedTabs).toHaveLength(1);
  });

  it("OPEN_TAB also opens Mana Pool mass entry, and no other Mana Pool page", async () => {
    const send = await bootWorker();
    const link = "https://manapool.com/add-deck?deck=MSBTb2wgUmluZw";
    expect(((await send({ type: "OPEN_TAB", url: link })) as any).opened).toBe(true);
    expect(((await send({ type: "OPEN_TAB", url: "https://manapool.com/add-deck" })) as any).opened).toBe(true);
    expect(((await send({ type: "OPEN_TAB", url: "https://manapool.com/account" })) as any).opened).toBe(false);
    expect(((await send({ type: "OPEN_TAB", url: `${link}&redirect=https://evil.example` })) as any).opened).toBe(false);
    expect(env.openedTabs).toEqual([link, "https://manapool.com/add-deck"]);
  });

  it("sets the toolbar badge to the total quantity, in the panel's colours", async () => {
    const send = await bootWorker();
    await send({ type: "ADD_CARD", card: CARD });
    await send({ type: "ADD_CARD", card: CARD });
    expect(env.badge.text).toEqual({ text: "2" });
    expect(env.badge.backgroundColor).toEqual({ color: "#c0392b" });
    expect(env.badge.textColor).toEqual({ color: "#ffffff" });

    await send({ type: "CLEAR_CARDS" });
    expect(env.badge.text).toEqual({ text: "" });
  });
});

describe.each(BROWSER_SHAPES)("service worker pricing on %s", (shape) => {
  const SCRY = {
    id: "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee",
    prices: { usd: "1.50", usd_foil: "4.00", usd_etched: null },
    image_uris: { normal: "https://cards.scryfall.io/normal/front/a/a/aaaaaaaa.jpg?1" },
  };

  /** Scryfall resolves every card; Mana Pool is down. Counts lookups. */
  function stubPricing() {
    const calls: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        calls.push(url);
        if (url.includes("api.scryfall.com")) return { ok: true, status: 200, json: async () => SCRY };
        return { ok: false, status: 503, json: async () => ({}) };
      }),
    );
    return calls;
  }

  async function boot() {
    await import("./service-worker");
    env.useListenerAsBackground(0);
    const { sendMessage } = await import("./shared/browser-api");
    return sendMessage;
  }

  const stored = () => (env.store.manaPoolShoppingList as any).cards as any[];

  beforeEach(() => {
    env = installFakeExtensionApi(shape);
  });

  it("prices a new card and records a direct image URL for it", async () => {
    stubPricing();
    const send = await boot();
    await send({ type: "ADD_CARD", card: CARD });
    await vi.waitFor(() => expect(stored()[0].manaPoolPrice).toBe(1.5), { timeout: 3000 });
    expect(stored()[0].imageUrl).toBe("https://cards.scryfall.io/normal/front/a/a/aaaaaaaa.jpg?1");
    expect(typeof stored()[0].pricedAt).toBe("number");
  });

  it("retries a card left unpriced the next time the list is requested", async () => {
    // A lookup the worker never finished used to sit on "loading price…" until
    // some unrelated add happened to trigger a refresh.
    env.store.manaPoolShoppingList = {
      cards: [{ id: "sol ring__c21__263", name: "Sol Ring", set: "c21", collectorNumber: "263", quantity: 1, addedFrom: "t", addedAt: 1 }],
      overlayExpanded: false,
    };
    stubPricing();
    const send = await boot();
    await send({ type: "GET_CARDS" });
    await vi.waitFor(() => expect(stored()[0].manaPoolPrice).toBe(1.5), { timeout: 3000 });
  });

  it("does not look up cards that already have a fresh price", async () => {
    env.store.manaPoolShoppingList = {
      cards: [{ id: "a", name: "A", quantity: 1, addedFrom: "t", addedAt: 1, manaPoolPrice: 2, manaPoolAvailable: true, pricedAt: Date.now() }],
      overlayExpanded: false,
    };
    const calls = stubPricing();
    const send = await boot();
    await send({ type: "GET_CARDS" });
    await new Promise((r) => setTimeout(r, 700));
    expect(calls).toHaveLength(0);
  });

  it("refreshes a price that has gone a day without being checked", async () => {
    env.store.manaPoolShoppingList = {
      cards: [{ id: "a", name: "A", quantity: 1, addedFrom: "t", addedAt: 1, manaPoolPrice: 99, manaPoolAvailable: true, pricedAt: Date.now() - 25 * 60 * 60 * 1000 }],
      overlayExpanded: false,
    };
    stubPricing();
    const send = await boot();
    await send({ type: "GET_CARDS" });
    await vi.waitFor(() => expect(stored()[0].manaPoolPrice).toBe(1.5), { timeout: 3000 });
  });

  it("prices a long list in batches, saving each as it lands", async () => {
    const cards = Array.from({ length: 23 }, (_, i) => ({
      id: `card ${i}`, name: `Card ${i}`, quantity: 1, addedFrom: "t", addedAt: i,
    }));
    env.store.manaPoolShoppingList = { cards, overlayExpanded: false };
    stubPricing();
    const broadcasts: number[] = [];
    const send = await boot();
    env.listeners.push((msg) => {
      if (msg?.type === "CARDS_UPDATED") broadcasts.push(msg.cards.filter((c: any) => c.manaPoolPrice != null).length);
    });
    await send({ type: "GET_CARDS" });
    await vi.waitFor(() => expect(stored().every((c) => c.manaPoolPrice === 1.5)).toBe(true), { timeout: 8000 });
    // The first twenty were written and announced before the last three were fetched.
    expect(broadcasts).toContain(20);
    expect(broadcasts[broadcasts.length - 1]).toBe(23);
  }, 12_000);
});
