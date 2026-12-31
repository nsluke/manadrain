// @vitest-environment happy-dom
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { installFakeExtensionApi, type FakeEnv } from "../test-support/fake-extension-api";
import { resetDom, settle } from "../test-support/dom";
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

const $ = <T extends HTMLElement = HTMLElement>(selector: string) => root().querySelector(selector) as T;

/** Boot the overlay with a given set of cards already in storage. */
async function boot(cards: CardEntry[], expanded = true, answer: (msg: any) => unknown = () => ({})) {
  env.setBackgroundHandler((msg, _s, respond) => {
    if (msg.type === "GET_CARDS") respond({ cards, overlayExpanded: expanded });
    else respond(answer(msg));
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
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.resetModules();
});

describe("overlay rendering", () => {
  it("renders a card row with name, set/number, source and price", async () => {
    await boot([card({ manaPoolPrice: 1.5, manaPoolAvailable: true })]);
    const item = $(".card-item");
    expect(item.querySelector(".card-name")!.textContent).toBe("Sol Ring");
    expect(item.querySelector(".card-meta")!.textContent).toBe("C21 #263 · scryfall.com");
    expect(item.querySelector(".card-price")!.textContent).toBe("$1.50");
  });

  it("shows just the source for a card added by name, with no stray separator", async () => {
    // Regression: these rows read "· edhrec.com".
    await boot([card({ id: "sol ring", set: undefined, collectorNumber: undefined, addedFrom: "edhrec.com" })]);
    expect($(".card-meta").textContent).toBe("edhrec.com");
  });

  it("multiplies the price by quantity and flags out of stock", async () => {
    await boot([card({ quantity: 3, manaPoolPrice: 2, manaPoolAvailable: false })]);
    expect($(".card-price").textContent).toBe("$6.00 · out of stock");
  });

  it("shows a loading state until a price arrives, and unavailable after a null", async () => {
    await boot([card({ id: "a", name: "A" }), card({ id: "b", name: "B", manaPoolPrice: null })]);
    const prices = [...root().querySelectorAll(".card-price")].map((e) => e.textContent);
    expect(prices).toContain("loading price…");
    expect(prices).toContain("price unavailable");
  });

  it("treats a stale price as loading, not unavailable", async () => {
    await boot([card({ manaPoolPrice: null, priceStale: true })]);
    expect($(".card-price").textContent).toBe("loading price…");
  });

  it("shows the empty state with no cards", async () => {
    await boot([]);
    await vi.waitFor(() => expect($(".empty-state")).toBeTruthy());
    expect($("#fab-badge").hidden).toBe(true);
  });

  it("totals quantity and price in the header and on the button", async () => {
    await boot([
      card({ id: "a", quantity: 2, manaPoolPrice: 1.25 }),
      card({ id: "b", quantity: 1, manaPoolPrice: 0.5 }),
    ]);
    expect($("#total-info").textContent).toBe("3 cards | ~$3.00");
    expect($("#fab-badge").textContent).toBe("3");
    expect($("#fab-badge").hidden).toBe(false);
    expect($("#fab").getAttribute("aria-label")).toBe("ManaDrain shopping list, 3 cards");
  });

  it("labels every row control for assistive technology", async () => {
    await boot([card()]);
    const labels = [...root().querySelectorAll(".card-item button")].map((b) => b.getAttribute("aria-label"));
    expect(labels).toEqual(["Foil Sol Ring", "One fewer Sol Ring", "One more Sol Ring", "Remove Sol Ring"]);
  });

  it("builds its markup without parsing HTML strings", async () => {
    // AMO review flags innerHTML in content scripts; none of the panel uses it.
    const spy = vi.spyOn(ShadowRoot.prototype, "innerHTML", "set");
    await boot([card()]);
    expect(spy).not.toHaveBeenCalled();
  });
});

describe("overlay is hardened against scraped card data", () => {
  // Card names, set codes and collector numbers come from untrusted page DOM.
  const payload = '"><img src=x onerror=alert(1)><span data-x="';

  it("does not create elements from a malicious card name", async () => {
    await boot([card({ name: payload, id: `${payload}__c21__263` })]);
    const list = $("#card-list");
    expect(list.querySelector("img")).toBeNull();
    expect(list.querySelector("span[data-x]")).toBeNull();
    // The name survives intact as text.
    expect(list.querySelector(".card-name")!.textContent).toBe(payload);
  });

  it("does not let a malicious set code inject an attribute or element", async () => {
    await boot([card({ set: payload })]);
    const list = $("#card-list");
    expect(list.querySelector("img")).toBeNull();
    // The value lands in the row as text, not as markup.
    expect(list.querySelector(".card-meta")!.textContent).toContain(payload.toUpperCase());
    expect(list.querySelector(".card-item")!.getAttribute("onerror")).toBeNull();
  });

  it("does not let a malicious collector number inject markup", async () => {
    await boot([card({ collectorNumber: payload })]);
    expect($("#card-list").querySelector("img")).toBeNull();
  });

  it("does not let a malicious addedFrom inject markup", async () => {
    await boot([card({ addedFrom: payload })]);
    expect($("#card-list").querySelector("img")).toBeNull();
  });

  it("keeps a quote-laden name addressable by its own delete button", async () => {
    const id = `${payload}__c21__263`;
    await boot([card({ name: payload, id })]);
    // The id round-trips through dataset rather than through an HTML attribute
    // string, so the button still targets the right card.
    expect($('[data-action="delete"]').dataset.id).toBe(id);
  });

  it("builds the TCGPlayer link with the name percent-encoded", async () => {
    await boot([card({ name: payload })]);
    const link = $<HTMLAnchorElement>(".card-name");
    expect(link.getAttribute("href")).not.toContain('"');
    expect(link.getAttribute("href")).not.toContain("<");
    expect(link.getAttribute("href")!.startsWith("https://partner.tcgplayer.com/")).toBe(true);
    expect(link.getAttribute("rel")).toBe("noopener noreferrer");
  });

  it("only previews from an image URL it resolved itself or builds itself", async () => {
    await boot([card({ set: "../../evil", collectorNumber: "?x=1#" })]);
    $(".card-name").dispatchEvent(new MouseEvent("mouseover", { bubbles: true }));
    const src = $<HTMLImageElement>("#tooltip-img").getAttribute("src") ?? "";
    // No panel geometry in a simulated DOM, so the preview may decline to
    // show; if it did load something, it must be on Scryfall's API host.
    if (src) expect(src.startsWith("https://api.scryfall.com/cards/..%2F..%2Fevil/")).toBe(true);
  });
});

describe("overlay interactions", () => {
  it("sends a relative delta for + and -, never an absolute quantity", async () => {
    await boot([card({ quantity: 5 })]);
    env.sent.length = 0;
    $('[data-action="inc"]').click();
    $('[data-action="dec"]').click();

    const qtyMsgs = env.sent.filter((m) => m.type === "ADJUST_QUANTITY");
    expect(qtyMsgs.map((m) => m.delta)).toEqual([1, -1]);
    // An absolute quantity would lose clicks that outpace the update broadcast.
    expect(env.sent.some((m) => m.type === "UPDATE_QUANTITY")).toBe(false);
  });

  it("sends REMOVE_CARD with the card id", async () => {
    await boot([card()]);
    env.sent.length = 0;
    $('[data-action="delete"]').click();
    expect(env.sent).toContainEqual({ type: "REMOVE_CARD", id: "sol ring__c21__263" });
  });

  it("toggles foil for a normal card", async () => {
    await boot([card()]);
    env.sent.length = 0;
    $('[data-action="foil"]').click();
    expect(env.sent).toContainEqual({ type: "TOGGLE_FOIL", id: "sol ring__c21__263" });
  });

  it("explains instead of toggling for a foil-only card", async () => {
    await boot([card({ foilOnly: true, foil: true })]);
    env.sent.length = 0;
    $('[data-action="foil"]').click();
    expect(env.sent.some((m) => m.type === "TOGGLE_FOIL")).toBe(false);
    expect($("#toast").textContent).toBe("Sol Ring is only available in foil");
    expect($("#toast").classList.contains("show")).toBe(true);
  });

  it("re-renders when the service worker broadcasts an update", async () => {
    await boot([card()]);
    env.emitToListeners({ type: "CARDS_UPDATED", cards: [card({ id: "z", name: "Zombie" })] });
    await vi.waitFor(() => expect($(".card-name").textContent).toBe("Zombie"));
  });

  it("applies the list the background answers with, without waiting for a broadcast", async () => {
    await boot([card({ quantity: 1 })], true, () => ({ cards: [card({ quantity: 2 })] }));
    $('[data-action="inc"]').click();
    await vi.waitFor(() => expect($(".qty-value").textContent).toBe("2"));
  });

  it("does not let a slow answer roll back a newer broadcast", async () => {
    await boot([card({ quantity: 1 })], true, () => ({ cards: [card({ quantity: 2 })] }));
    $('[data-action="inc"]').click();
    // A broadcast overtakes the answer to the click above.
    env.emitToListeners({ type: "CARDS_UPDATED", cards: [card({ quantity: 7 })] });
    await settle(20);
    expect($(".qty-value").textContent).toBe("7");
  });

  it("ignores a malformed broadcast", async () => {
    await boot([card()]);
    env.emitToListeners({ type: "CARDS_UPDATED", cards: "nope" });
    env.emitToListeners(null);
    await settle(10);
    expect($(".card-name").textContent).toBe("Sol Ring");
  });

  it("sorts alphabetically on demand", async () => {
    await boot([
      card({ id: "b", name: "Bolt", addedAt: 2 }),
      card({ id: "a", name: "Ancestral", addedAt: 1 }),
    ]);
    // Default is most-recent-first.
    expect([...root().querySelectorAll(".card-name")].map((e) => e.textContent)).toEqual(["Bolt", "Ancestral"]);
    $('[data-sort="alpha"]').click();
    expect([...root().querySelectorAll(".card-name")].map((e) => e.textContent)).toEqual(["Ancestral", "Bolt"]);
    expect($('[data-sort="alpha"]').getAttribute("aria-pressed")).toBe("true");
    expect($('[data-sort="recent"]').getAttribute("aria-pressed")).toBe("false");
  });

  it("opens and closes from the button, the close control and Escape", async () => {
    await boot([card()], false);
    const panel = $("#panel");
    expect(panel.classList.contains("open")).toBe(false);

    $("#fab").click();
    expect(panel.classList.contains("open")).toBe(true);
    expect($("#fab").getAttribute("aria-expanded")).toBe("true");
    expect(env.sent).toContainEqual({ type: "SET_OVERLAY_EXPANDED", expanded: true });

    $("#btn-close").click();
    expect(panel.classList.contains("open")).toBe(false);

    $("#fab").click();
    panel.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    expect(panel.classList.contains("open")).toBe(false);
    expect(env.sent.filter((m) => m.type === "SET_OVERLAY_EXPANDED").map((m) => m.expanded)).toEqual([true, false, true, false]);
  });
});

describe("buying on TCGPlayer from the panel", () => {
  it("asks the background to open a Mass Entry link that already carries the list", async () => {
    await boot([card({ quantity: 2 }), card({ id: "bolt", name: "Lightning Bolt" })], true, (msg) =>
      msg.type === "OPEN_TAB" ? { opened: true } : {},
    );
    const open = vi.spyOn(window, "open").mockReturnValue(null);
    $("#btn-tcgplayer").click();

    await vi.waitFor(() => expect(env.sent.some((m) => m.type === "OPEN_TAB")).toBe(true), { timeout: 2000 });
    const url: string = env.sent.find((m) => m.type === "OPEN_TAB").url;
    expect(url.startsWith("https://partner.tcgplayer.com/c/")).toBe(true);
    const destination = new URL(new URL(url).searchParams.get("u")!);
    expect(destination.origin + destination.pathname).toBe("https://www.tcgplayer.com/massentry");
    expect(destination.searchParams.get("c")).toBe("2 Sol Ring||1 Lightning Bolt");
    await settle(20);
    // The background opened it; a second tab from the page would be a duplicate.
    expect(open).not.toHaveBeenCalled();
  });

  it("opens the link itself when the background does not answer", async () => {
    await boot([card()]);
    const open = vi.spyOn(window, "open").mockReturnValue(null);
    $("#btn-tcgplayer").click();
    await vi.waitFor(() => expect(open).toHaveBeenCalled(), { timeout: 2000 });
    expect(String(open.mock.calls[0][0]).startsWith("https://partner.tcgplayer.com/c/")).toBe(true);
  });

  it("does nothing but say so when the list is empty", async () => {
    await boot([]);
    const open = vi.spyOn(window, "open").mockReturnValue(null);
    env.sent.length = 0;
    $("#btn-tcgplayer").click();
    await settle(20);
    expect(open).not.toHaveBeenCalled();
    expect(env.sent.some((m) => m.type === "OPEN_TAB")).toBe(false);
    expect($("#toast").textContent).toBe("Your list is empty");
  });
});

describe("the Mana Pool buttons", () => {
  /** What Mana Pool's page does with the `deck` parameter. */
  function decodeDeck(url: string): string {
    const param = new URL(url).searchParams.get("deck")!;
    return new TextDecoder().decode(
      Uint8Array.from(atob(param.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0)),
    );
  }

  /** Stand in for the clipboard; returns what was written to it. */
  function stubClipboard(works = true): string[] {
    const written: string[] = [];
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: {
        writeText: async (text: string) => {
          if (!works) throw new Error("denied");
          written.push(text);
        },
      },
    });
    return written;
  }

  const LIST = [
    card({ id: "a", quantity: 3 }),
    card({ id: "b", name: "Atraxa, Praetors' Voice", set: undefined, collectorNumber: undefined }),
    card({ id: "c", name: "Lightning Bolt", set: "m10", collectorNumber: "146", foil: true }),
  ];
  const LIST_TEXT = "3 Sol Ring [C21] 263\n1 Atraxa, Praetors' Voice\n1 Lightning Bolt [M10] 146 *F*";

  const opensTabs = (msg: any) => (msg.type === "OPEN_TAB" ? { opened: true } : {});

  it("are both enabled", async () => {
    await boot([card()]);
    expect($<HTMLButtonElement>("#btn-copy").disabled).toBe(false);
    expect($<HTMLButtonElement>("#btn-open").disabled).toBe(false);
    expect($("#btn-copy").textContent).toBe("Copy for Mana Pool");
    expect($("#btn-open").textContent).toBe("Open Mana Pool");
  });

  it("copy puts the list on the clipboard in Mana Pool's syntax", async () => {
    await boot(LIST);
    const written = stubClipboard();
    $("#btn-copy").click();
    await vi.waitFor(() => expect($("#toast").textContent).toBe("Copied for Mana Pool"));
    expect(written).toEqual([LIST_TEXT]);
  });

  it("copy says so when the clipboard refuses", async () => {
    await boot(LIST);
    stubClipboard(false);
    $("#btn-copy").click();
    await vi.waitFor(() => expect($("#toast").classList.contains("error")).toBe(true));
    expect($("#toast").textContent).toContain("Could not copy");
  });

  it("open asks the background for a Mass Entry link that carries the list", async () => {
    await boot(LIST, true, opensTabs);
    const written = stubClipboard();
    const open = vi.spyOn(window, "open").mockReturnValue(null);
    $("#btn-open").click();

    await vi.waitFor(() => expect(env.sent.some((m) => m.type === "OPEN_TAB")).toBe(true));
    const url: string = env.sent.find((m) => m.type === "OPEN_TAB").url;
    expect(url.startsWith("https://manapool.com/add-deck?deck=")).toBe(true);
    expect(decodeDeck(url)).toBe(LIST_TEXT);

    await settle(20);
    // The list is in the link: nothing to hand over, and no reason to
    // overwrite whatever the user has on their clipboard.
    expect(env.store.massEntryText).toBeUndefined();
    expect(written).toEqual([]);
    expect(open).not.toHaveBeenCalled();
    expect($("#toast").textContent).toBe("Opening Mana Pool with your list…");
  });

  it("open hands a list too long for a link over to the Mana Pool page instead", async () => {
    const many = Array.from({ length: 700 }, (_, i) =>
      card({ id: `c${i}`, name: `A Reasonably Long Card Name ${i}`, set: "cmm", collectorNumber: String(i), addedAt: i }),
    );
    await boot(many, true, opensTabs);
    const written = stubClipboard();
    $("#btn-open").click();

    await vi.waitFor(() => expect(env.sent.some((m) => m.type === "OPEN_TAB")).toBe(true), { timeout: 2000 });
    expect(env.sent.find((m) => m.type === "OPEN_TAB").url).toBe("https://manapool.com/add-deck");

    const handedOver = env.store.massEntryText as string;
    expect(handedOver.split("\n")).toHaveLength(700);
    expect(handedOver.startsWith("1 A Reasonably Long Card Name 0 [CMM] 0\n")).toBe(true);
    expect(typeof env.store.massEntryAt).toBe("number");
    // And on the clipboard, in case the page does not pick it up.
    expect(written).toEqual([handedOver]);
  });

  it("open falls back to opening the link itself when the background is silent", async () => {
    await boot(LIST);
    stubClipboard();
    const open = vi.spyOn(window, "open").mockReturnValue(null);
    $("#btn-open").click();
    await vi.waitFor(() => expect(open).toHaveBeenCalled());
    expect(decodeDeck(String(open.mock.calls[0][0]))).toBe(LIST_TEXT);
  });

  it("do nothing but say so when the list is empty", async () => {
    await boot([]);
    const written = stubClipboard();
    const open = vi.spyOn(window, "open").mockReturnValue(null);
    env.sent.length = 0;

    $("#btn-copy").click();
    $("#btn-open").click();
    await settle(20);

    expect(written).toEqual([]);
    expect(open).not.toHaveBeenCalled();
    expect(env.sent.some((m) => m.type === "OPEN_TAB")).toBe(false);
    expect($("#toast").textContent).toBe("Your list is empty");
  });
});

describe("overlay resilience", () => {
  it("puts itself back when the page clears <body>", async () => {
    // What a document-level React re-render does. The panel used to be gone
    // for the rest of the visit.
    await boot([card()]);
    const host = document.getElementById(OVERLAY_ID)!;
    document.body.replaceChildren();
    await vi.waitFor(() => expect(host.isConnected).toBe(true));
    // Same element, so its state and listeners came back with it.
    expect(document.getElementById(OVERLAY_ID)).toBe(host);
    expect($(".card-name").textContent).toBe("Sol Ring");
  });

  it("says to reload when the extension has been updated underneath it", async () => {
    const mod = await boot([card()]);
    // What a content script sees after the extension is updated or reloaded.
    (globalThis as any).chrome.runtime.id = undefined;
    env.sent.length = 0;

    mod.addCardFromSite("Mana Crypt", "ema", "225", "scryfall.com");
    await settle(10);

    expect(env.sent).toHaveLength(0);
    expect($("#toast").textContent).toContain("Reload this page");
    expect($("#toast").classList.contains("error")).toBe(true);
  });

  it("does not claim a card was added when the background never answered", async () => {
    env.setBackgroundHandler((msg, _s, respond) => {
      if (msg.type === "GET_CARDS") {
        respond({ cards: [], overlayExpanded: false });
        return true;
      }
      return undefined;
    });
    const mod = await import("./overlay");
    mod.initOverlay();
    await settle(10);
    const resync = vi.fn();
    mod.onCardsUpdated(resync);

    mod.addCardFromSite("Mana Crypt", "ema", "225", "scryfall.com");
    await settle(10);

    expect($("#toast").textContent).not.toContain("Added");
    // The page's optimistic ✓ has to be walked back.
    expect(resync).toHaveBeenCalled();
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

  it("restores the open panel from the saved preference", async () => {
    await boot([card()], true);
    await vi.waitFor(() => expect($("#panel").classList.contains("open")).toBe(true));
  });
});
