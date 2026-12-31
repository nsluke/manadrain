// @vitest-environment happy-dom
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { installFakeExtensionApi, type FakeEnv } from "../test-support/fake-extension-api";
import { resetDom, settle, drainScans } from "../test-support/dom";
import { BTN, buttons, entry, identities, loadContentScript, setUrl } from "../test-support/content-script";
import {
  bodyOf, scryfallCardPage, scryfallSearchPage, scryfallGridTile, scryfallProfile,
  SOL_RING, BLACK_LOTUS, type ScryfallCard,
} from "../test-support/site-fixtures";
import type { CardEntry } from "../shared/types";

let env: FakeEnv;

const load = (cards: CardEntry[] = []) => loadContentScript(env, () => import("./scryfall"), cards);

beforeEach(() => {
  resetDom();
  env = installFakeExtensionApi("chrome");
});

afterEach(async () => {
  await drainScans();
  env.restore();
  vi.resetModules();
});

const DELVER: ScryfallCard = {
  name: "Delver of Secrets // Insectile Aberration",
  setName: "Innistrad: Midnight Hunt",
  set: "mid",
  number: "47",
  doubleFaced: true,
};

describe("scryfall card detail page", () => {
  beforeEach(() => {
    setUrl("https://scryfall.com/card/c21/263/sol-ring");
    document.body.innerHTML = bodyOf(scryfallCardPage(SOL_RING));
  });

  it("puts an always-visible add button on the card image", async () => {
    await load();
    const btn = document.querySelector(`.card-image-front > ${BTN}`) as HTMLElement;
    expect(btn).toBeTruthy();
    expect(btn.textContent).toBe("+");
    // On the card's own page the button is the point, not a hover affordance.
    expect(btn.getAttribute("data-mp-always")).toBe("true");
    expect(identities()).toEqual(["Sol Ring|c21|263"]);
  });

  it("does not put buttons on the list of other printings", async () => {
    await load();
    expect(document.querySelector(`.prints ${BTN}`)).toBeNull();
    expect(buttons()).toHaveLength(1);
  });

  it("sends ADD_CARD with the printing when clicked and flips to the selected glyph", async () => {
    await load();
    env.sent.length = 0;
    const btn = buttons()[0];
    btn.click();
    expect(env.sent).toContainEqual({
      type: "ADD_CARD",
      card: { name: "Sol Ring", set: "c21", collectorNumber: "263", addedFrom: "scryfall.com" },
    });
    expect(btn.textContent).toBe("✓");
    expect(btn.getAttribute("aria-pressed")).toBe("true");
  });

  it("keeps the add button when an unrelated card update arrives", async () => {
    // Regression: a list change used to delete any unselected button whose
    // container was not hovered, and a detail page could not rebuild one — so
    // it silently lost its "+" until reload.
    await load();
    env.emitToListeners({ type: "CARDS_UPDATED", cards: [entry({ id: "other", name: "Other" })] });
    await settle();
    expect(buttons()).toHaveLength(1);
    expect(buttons()[0].textContent).toBe("+");
  });

  it("shows the selected state on load when the card is already in the list", async () => {
    await load([entry()]);
    expect(buttons()[0].textContent).toBe("✓");
    expect(buttons()[0].getAttribute("data-selected")).toBe("true");
  });

  it("removes the card when a selected button is clicked", async () => {
    await load([entry()]);
    env.sent.length = 0;
    buttons()[0].click();
    expect(env.sent).toContainEqual({ type: "REMOVE_CARD", id: "sol ring__c21__263" });
    expect(env.sent.some((m) => m.type === "ADD_CARD")).toBe(false);
  });

  it("uses the English name on a foreign-language printing", async () => {
    // The text column of a Japanese printing reads 太陽の指輪; only the image
    // label still carries the name a price lookup or store search will match.
    setUrl("https://scryfall.com/card/c21/263/ja/%E5%A4%AA%E9%99%BD%E3%81%AE%E6%8C%87%E8%BC%AA-(sol-ring)");
    document.body.innerHTML = bodyOf(scryfallCardPage({ ...SOL_RING, printedNames: ["太陽の指輪"] }));
    await load();
    expect(identities()).toEqual(["Sol Ring|c21|263"]);
  });

  it("falls back to a button beside the title when there is no card image", async () => {
    document.body.innerHTML = `<h1>Sol Ring</h1>`;
    document.title = "Sol Ring · Commander 2021 (C21) #263 · Scryfall";
    await load();
    const btn = document.querySelector(`h1 + ${BTN}`) as HTMLElement;
    expect(btn).toBeTruthy();
    expect(btn.getAttribute("data-mp-name")).toBe("Sol Ring");
  });
});

describe("scryfall double-faced cards", () => {
  beforeEach(() => {
    setUrl("https://scryfall.com/card/mid/47/delver-of-secrets-insectile-aberration");
    document.body.innerHTML = bodyOf(scryfallCardPage(DELVER));
  });

  it("puts a button on each face, both for the whole card", async () => {
    await load();
    expect(identities()).toEqual([
      "Delver of Secrets // Insectile Aberration|mid|47",
      "Delver of Secrets // Insectile Aberration|mid|47",
    ]);
    expect(document.querySelector(`.card-image-back > ${BTN}`)).toBeTruthy();
  });

  it("keeps both faces in step after the card is added from one of them", async () => {
    await load();
    buttons()[0].click();
    env.emitToListeners({
      type: "CARDS_UPDATED",
      cards: [entry({ id: "delver of secrets // insectile aberration__mid__47", name: DELVER.name, set: "mid", collectorNumber: "47" })],
    });
    await settle();
    expect(buttons().map((b) => b.textContent)).toEqual(["✓", "✓"]);
  });

  it("joins the face names when the image carries no label", async () => {
    for (const img of document.querySelectorAll("img")) {
      img.removeAttribute("alt");
      img.removeAttribute("title");
    }
    await load();
    expect(identities()[0]).toBe("Delver of Secrets // Insectile Aberration|mid|47");
  });
});

describe("scryfall search results", () => {
  beforeEach(() => {
    setUrl("https://scryfall.com/search?q=ring");
    document.body.innerHTML = bodyOf(scryfallSearchPage([SOL_RING, BLACK_LOTUS]));
  });

  it("gives every tile its own button without waiting for a hover", async () => {
    // Visibility is CSS; the button itself is always there, so there are no
    // per-tile hover listeners to leak or double-bind.
    await load();
    expect(identities()).toEqual(["Sol Ring|c21|263", "Black Lotus|lea|232"]);
    for (const tile of document.querySelectorAll(".card-grid-item-card")) {
      expect(tile.querySelectorAll(`:scope > ${BTN}`)).toHaveLength(1);
    }
  });

  it("marks only the tile that is in the list as selected", async () => {
    await load([entry()]);
    expect(buttons().map((b) => b.textContent)).toEqual(["✓", "+"]);
  });

  it("does not navigate to the card when the button is clicked", async () => {
    await load();
    const click = new MouseEvent("click", { bubbles: true, cancelable: true });
    const reachedLink = vi.fn();
    document.querySelector(".card-grid-item-card")!.addEventListener("click", reachedLink);
    buttons()[0].dispatchEvent(click);
    expect(click.defaultPrevented).toBe(true);
    expect(reachedLink).not.toHaveBeenCalled();
  });

  it("picks up tiles added later and never doubles up on existing ones", async () => {
    await load();
    const grid = document.querySelector(".card-grid-inner")!;
    grid.insertAdjacentHTML("beforeend", scryfallGridTile({ name: "Mana Crypt", setName: "Eternal Masters", set: "ema", number: "225" }));
    await settle();
    grid.insertAdjacentHTML("beforeend", "<div>unrelated</div>");
    await settle();
    expect(identities()).toEqual(["Sol Ring|c21|263", "Black Lotus|lea|232", "Mana Crypt|ema|225"]);
  });

  it("replaces a lifeless clone of its button with a working one", async () => {
    // A framework that mounts by recompiling the live DOM copies our button
    // into its own output without the click handler.
    await load();
    const tile = document.querySelector(".card-grid-item-card")!;
    const clone = buttons()[0].cloneNode(true) as HTMLElement;
    buttons()[0].replaceWith(clone);
    tile.insertAdjacentHTML("beforeend", "<i></i>");
    await settle();

    const live = tile.querySelectorAll<HTMLElement>(`:scope > ${BTN}`);
    expect(live).toHaveLength(1);
    expect(live[0]).not.toBe(clone);
    env.sent.length = 0;
    live[0].click();
    expect(env.sent.some((m) => m.type === "ADD_CARD" && m.card.name === "Sol Ring")).toBe(true);
  });

  it("preserves a star suffix in the collector number", async () => {
    document.body.innerHTML = bodyOf(scryfallSearchPage([{ ...SOL_RING, set: "sld", number: "1494★" }]));
    await load();
    // The star marks a different printing, so it must survive into the list.
    expect(identities()).toEqual(["Sol Ring|sld|1494★"]);
  });
});

describe("scryfall full-card search results", () => {
  it("gives each result the printing it marks as current", async () => {
    setUrl("https://scryfall.com/search?q=ring&as=full");
    document.body.innerHTML = scryfallProfile(SOL_RING) + scryfallProfile(BLACK_LOTUS);
    await load();
    expect(identities()).toEqual(["Sol Ring|c21|263", "Black Lotus|lea|232"]);
    // In a list of results these are hover buttons, not permanent ones.
    expect(buttons().every((b) => !b.hasAttribute("data-mp-always"))).toBe(true);
  });
});
