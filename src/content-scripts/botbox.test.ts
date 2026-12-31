// @vitest-environment happy-dom
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { installFakeExtensionApi, type FakeEnv } from "../test-support/fake-extension-api";
import { resetDom, settle, drainScans } from "../test-support/dom";
import { BTN, buttons, entry, identities, loadContentScript, setUrl } from "../test-support/content-script";
import { bodyOf, botboxPage, botboxSlot, BB_THREE_TREE_CITY, BB_SWAMP } from "../test-support/site-fixtures";
import type { CardEntry } from "../shared/types";

let env: FakeEnv;

const load = (cards: CardEntry[] = []) => loadContentScript(env, () => import("./botbox"), cards);

beforeEach(() => {
  resetDom();
  setUrl("https://botbox.dev/");
  env = installFakeExtensionApi("chrome");
});

afterEach(async () => {
  await drainScans();
  env.restore();
  vi.resetModules();
});

describe("botbox pack slots", () => {
  beforeEach(() => {
    document.body.innerHTML = bodyOf(botboxPage([BB_THREE_TREE_CITY, BB_SWAMP]));
  });

  it("gives every slot a button for the card the slot itself describes", async () => {
    await load();
    expect(identities()).toEqual(["Three Tree City|blb|340", "Swamp|blb|270"]);
  });

  it("keeps clear of BotBox's own info link in the top-right corner", async () => {
    await load();
    expect(buttons().every((b) => b.getAttribute("data-mp-corner") === "top-left")).toBe(true);
  });

  it("adds the slot's card with its printing", async () => {
    await load();
    env.sent.length = 0;
    buttons()[0].click();
    expect(env.sent).toContainEqual({
      type: "ADD_CARD",
      card: { name: "Three Tree City", set: "blb", collectorNumber: "340", addedFrom: "botbox.dev" },
    });
    expect(buttons()[0].textContent).toBe("✓");
  });

  it("shows which pulls are already in the list, and removes on a second click", async () => {
    await load([entry({ id: "swamp__blb__270", name: "Swamp", set: "blb", collectorNumber: "270" })]);
    expect(buttons().map((b) => b.textContent)).toEqual(["+", "✓"]);
    env.sent.length = 0;
    buttons()[1].click();
    expect(env.sent).toContainEqual({ type: "REMOVE_CARD", id: "swamp__blb__270" });
  });

  it("does not carry a checkmark over to the next pack's card in the same slot", async () => {
    await load([entry({ id: "three tree city__blb__340", name: "Three Tree City", set: "blb", collectorNumber: "340" })]);
    expect(buttons()[0].textContent).toBe("✓");

    // Opening a new pack replaces the contents of the pack area.
    document.getElementById("pack")!.innerHTML = botboxSlot({ name: "Plains", set: "blb", number: "263" });
    await settle();

    expect(identities()).toEqual(["Plains|blb|263"]);
    expect(buttons()[0].textContent).toBe("+");
  });

  it("marks every copy of a duplicated pull", async () => {
    document.getElementById("pack")!.innerHTML = botboxSlot(BB_SWAMP) + botboxSlot(BB_SWAMP);
    await load([entry({ id: "swamp__blb__270", name: "Swamp", set: "blb", collectorNumber: "270" })]);
    expect(buttons().map((b) => b.textContent)).toEqual(["✓", "✓"]);
  });
});

describe("botbox slots that do not describe themselves", () => {
  it("falls back to what the page-context bridge stamped on the slot", async () => {
    document.body.innerHTML = `<div id="pack"><div class="card" data-mp-name="Sol Ring" data-mp-set="C21" data-mp-number="263"><img src=""></div></div>`;
    await load();
    expect(identities()).toEqual(["Sol Ring|c21|263"]);
  });

  it("adds no button to a slot it cannot identify, then picks it up once it can", async () => {
    // A button that adds nothing, or the wrong card, is worse than no button.
    document.body.innerHTML = `<div id="pack"><div class="card"><img src=""></div></div>`;
    await load();
    expect(buttons()).toHaveLength(0);

    // The bridge only writes attributes onto the existing slot.
    document.querySelector(".card")!.setAttribute("data-mp-name", "Sol Ring");
    await settle();
    expect(identities()).toEqual(["Sol Ring"]);
  });
});
