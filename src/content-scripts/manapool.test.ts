// @vitest-environment happy-dom
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { installFakeExtensionApi, type FakeEnv } from "../test-support/fake-extension-api";
import { resetDom, settle, drainScans } from "../test-support/dom";
import { BTN, buttons, entry, identities, loadContentScript, setUrl } from "../test-support/content-script";
import {
  bodyOf, manapoolBrowsePage, manapoolCardPage, manapoolTile, MP_SOL_RING, MP_SOL_RING_SLD,
} from "../test-support/site-fixtures";
import type { CardEntry } from "../shared/types";

let env: FakeEnv;

/** The script waits for `load` plus a beat, so SvelteKit can hydrate first. */
const load = (cards: CardEntry[] = []) => loadContentScript(env, () => import("./manapool"), cards, 500);

beforeEach(() => {
  resetDom();
  env = installFakeExtensionApi("chrome");
});

afterEach(async () => {
  await drainScans();
  env.restore();
  vi.resetModules();
});

describe("mana pool browse grid", () => {
  beforeEach(() => {
    setUrl("https://manapool.com/cards?q=sol+ring");
    document.body.innerHTML = bodyOf(manapoolBrowsePage([MP_SOL_RING, MP_SOL_RING_SLD]));
  });

  it("gives every tile a button for its own printing", async () => {
    // Regression: the tile's link no longer wraps its image (it is an empty
    // overlay), so looking for `a > img` found nothing and browse pages had
    // no buttons at all.
    await load();
    expect(identities()).toEqual(["Sol Ring|c21|263", "Sol Ring|sld|1494★"]);
  });

  it("puts the button inside the image frame, above the site's click-through link", async () => {
    await load();
    for (const tile of document.querySelectorAll("li")) {
      const btn = tile.querySelector(`[role="document"] > ${BTN}`) as HTMLElement;
      expect(btn).toBeTruthy();
      // The frame holds a z-30 link and a z-50 sheen; the button must clear both.
      expect(Number(btn.style.getPropertyValue("z-index"))).toBeGreaterThan(50);
    }
  });

  it("reveals the button on hover of the whole tile", async () => {
    // The pointer is never over the image itself: Mana Pool's link covers it.
    await load();
    const tiles = document.querySelectorAll("article");
    expect(tiles).toHaveLength(2);
    for (const tile of tiles) {
      expect(tile.getAttribute("data-mana-pool-scope")).toBe("true");
    }
  });

  it("adds the tile's printing without following its link", async () => {
    await load();
    env.sent.length = 0;
    const click = new MouseEvent("click", { bubbles: true, cancelable: true });
    buttons()[1].dispatchEvent(click);
    expect(click.defaultPrevented).toBe(true);
    expect(env.sent).toContainEqual({
      type: "ADD_CARD",
      card: { name: "Sol Ring", set: "sld", collectorNumber: "1494★", addedFrom: "manapool.com" },
    });
  });

  it("marks only the printing that is in the list", async () => {
    await load([entry()]);
    expect(buttons().map((b) => b.textContent)).toEqual(["✓", "+"]);
  });

  it("adds the real card, not the name a special printing is sold under", async () => {
    // "Vivi's Thunder Magic" is a Lightning Bolt; no store search finds the former.
    document.body.innerHTML = bodyOf(
      manapoolBrowsePage([{ name: "Lightning Bolt", setName: "Secret Lair Drop", set: "sld", number: "1871" }]),
    );
    document.querySelector("h3")!.textContent = "Vivi's Thunder Magic (Lightning Bolt)";
    await load();
    expect(identities()).toEqual(["Lightning Bolt|sld|1871"]);
  });

  it("falls back to the image alt text when a tile has no heading", async () => {
    document.querySelectorAll("h3").forEach((h) => h.remove());
    await load();
    expect(identities()[1]).toBe("Sol Ring|sld|1494★");
  });
});

describe("mana pool card page", () => {
  beforeEach(() => {
    setUrl("https://manapool.com/card/c21/263/sol-ring");
    document.body.innerHTML = bodyOf(manapoolCardPage(MP_SOL_RING, [MP_SOL_RING_SLD]));
    document.title = "Sol Ring (C21 #263) from $1.37 – MTG Card Prices | Mana Pool";
  });

  it("names the card from the page heading, not the whole page title", async () => {
    // Regression: the title format changed and the entire title — "Sol Ring
    // (C21 #263) from $1.37 – MTG Card Prices | Mana Pool" — was being added
    // to the list as the card's name.
    await load();
    const main = document.querySelector(`#main-image ${BTN}`) as HTMLElement;
    expect(main.getAttribute("data-mp-name")).toBe("Sol Ring");
    expect(main.getAttribute("data-mp-set")).toBe("c21");
    expect(main.getAttribute("data-mp-number")).toBe("263");
    expect(main.getAttribute("data-mp-always")).toBe("true");
  });

  it("derives the name from the title when the page has no heading", async () => {
    document.querySelector("h1")!.remove();
    await load();
    expect(document.querySelector(`#main-image ${BTN}`)!.getAttribute("data-mp-name")).toBe("Sol Ring");
  });

  it("gives other printings on the page their own identity", async () => {
    // Regression: every image on the page was treated as this page's card, so
    // all fifty "more printings" tiles added C21 #263.
    await load();
    const other = document.querySelector(`#printings ${BTN}`) as HTMLElement;
    expect(other.getAttribute("data-mp-set")).toBe("sld");
    expect(other.getAttribute("data-mp-number")).toBe("1494★");
    expect(other.hasAttribute("data-mp-always")).toBe(false);
  });

  it("skips the small thumbnail", async () => {
    await load();
    expect(document.querySelector(`#thumb ${BTN}`)).toBeNull();
    expect(buttons()).toHaveLength(2);
  });

  it("keeps the button when an unrelated card update arrives", async () => {
    await load();
    env.emitToListeners({ type: "CARDS_UPDATED", cards: [entry({ id: "other", name: "Other" })] });
    await settle();
    expect(document.querySelector(`#main-image ${BTN}`)!.textContent).toBe("+");
  });
});

describe("mana pool in-app navigation", () => {
  it("re-points a reused tile at its new card instead of stacking buttons", async () => {
    // SvelteKit keeps DOM nodes across navigations and swaps their contents.
    setUrl("https://manapool.com/cards?q=sol+ring");
    document.body.innerHTML = bodyOf(manapoolBrowsePage([MP_SOL_RING]));
    await load();
    expect(identities()).toEqual(["Sol Ring|c21|263"]);

    const tile = document.querySelector("li")!;
    for (const link of tile.querySelectorAll("a")) link.setAttribute("href", "/card/lea/232/black-lotus");
    // Svelte updates text in place, which adds and removes no nodes.
    tile.querySelector("h3")!.firstChild!.nodeValue = "Black Lotus";
    await settle();

    expect(identities()).toEqual(["Black Lotus|lea|232"]);
    env.sent.length = 0;
    buttons()[0].click();
    expect(env.sent.find((m) => m.type === "ADD_CARD")?.card.name).toBe("Black Lotus");
  });

  it("picks up tiles that arrive after the first scan", async () => {
    setUrl("https://manapool.com/cards");
    document.body.innerHTML = "<ul></ul>";
    await load();
    document.querySelector("ul")!.insertAdjacentHTML("beforeend", manapoolTile(MP_SOL_RING));
    await settle();
    expect(identities()).toEqual(["Sol Ring|c21|263"]);
  });
});

describe("mana pool mass-entry auto-paste", () => {
  it("pastes stored text into the textarea and clears it", async () => {
    setUrl("https://manapool.com/add-deck");
    document.body.innerHTML = `<textarea></textarea>`;
    env.store.massEntryText = "1 Sol Ring";
    env.store.massEntryAt = Date.now();

    await load();
    await vi.waitFor(() => {
      expect((document.querySelector("textarea") as HTMLTextAreaElement).value).toBe("1 Sol Ring");
    });
    await vi.waitFor(() => expect(env.store.massEntryText).toBeUndefined());
  });

  it("ignores text older than the freshness window", async () => {
    setUrl("https://manapool.com/add-deck");
    document.body.innerHTML = `<textarea></textarea>`;
    env.store.massEntryText = "1 Stale Card";
    env.store.massEntryAt = Date.now() - 60_000;

    await load();
    expect((document.querySelector("textarea") as HTMLTextAreaElement).value).toBe("");
  });
});
