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
});
