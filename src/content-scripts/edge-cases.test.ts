// @vitest-environment happy-dom
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { installFakeExtensionApi, type FakeEnv } from "../test-support/fake-extension-api";
import { resetDom, drainScans } from "../test-support/dom";
import { buttons, loadContentScript, setUrl } from "../test-support/content-script";
import { bodyOf, scryfallCardPage } from "../test-support/site-fixtures";
import { makeCardId } from "../shared/types";

let env: FakeEnv;

const loadScryfall = () => loadContentScript(env, () => import("./scryfall"));

beforeEach(() => {
  resetDom();
  env = installFakeExtensionApi("chrome");
});
afterEach(async () => {
  await drainScans();
  env.restore();
  vi.resetModules();
});

describe("card identity", () => {
  it("treats the same card in different sets as distinct entries", () => {
    expect(makeCardId("Sol Ring", "c21", "263")).not.toBe(makeCardId("Sol Ring", "cmr", "472"));
  });

  it("is case-insensitive on name and set", () => {
    expect(makeCardId("SOL RING", "C21", "263")).toBe(makeCardId("sol ring", "c21", "263"));
  });

  it("distinguishes a card with no set from one with a set", () => {
    expect(makeCardId("Sol Ring")).not.toBe(makeCardId("Sol Ring", "c21", "263"));
  });

  it("is stable across leading and trailing whitespace", () => {
    expect(makeCardId("  Sol Ring  ", "c21", "263")).toBe(makeCardId("Sol Ring", "c21", "263"));
  });
});

describe("unusual card names", () => {
  const names = [
    "Ætherling",
    "Márton Stromgald",
    "Borrowing 100,000 Arrows",
    "Question Elemental?",
    "Look at Me, I'm the DCI",
    "Sword of Dungeons & Dragons",
    "_____ Goblin",
    "Ratonhnhaké:ton",
  ];

  it.each(names)("round-trips %s through id generation", (name) => {
    const id = makeCardId(name, "xyz", "1");
    expect(id).toContain(name.toLowerCase());
  });

  it.each([
    ["Fire // Ice", "apc", "128"],
    ["Erase (Not the Urza's Legacy One)", "unh", "10"],
    ["Who // What // When // Where // Why", "unh", "120"],
  ])("adds %s from its card page without truncating it", async (name, set, number) => {
    setUrl(`https://scryfall.com/card/${set}/${number}/x`);
    document.body.innerHTML = bodyOf(scryfallCardPage({ name, setName: "Some Set", set, number }));
    await loadScryfall();
    env.sent.length = 0;
    buttons()[0].click();
    expect(env.sent.find((m) => m.type === "ADD_CARD")?.card.name).toBe(name);
  });
});

describe("collector number variants", () => {
  it("preserves a star suffix in the stored collector number", async () => {
    setUrl("https://scryfall.com/card/sld/260%E2%98%85/sol-ring");
    document.body.innerHTML = bodyOf(scryfallCardPage({ name: "Sol Ring", setName: "Secret Lair Drop", set: "sld", number: "260★" }));
    await loadScryfall();
    env.sent.length = 0;
    buttons()[0].click();
    // The star marks a different printing, so it must survive into storage.
    expect(env.sent.find((m) => m.type === "ADD_CARD")?.card.collectorNumber).toBe("260★");
  });

  it("survives a malformed percent-escape in the URL", async () => {
    setUrl("https://scryfall.com/card/sld/100%25/sol-ring");
    document.body.innerHTML = bodyOf(scryfallCardPage({ name: "Sol Ring", setName: "Secret Lair Drop", set: "sld", number: "100%" }));
    await loadScryfall();
    expect(buttons()).toHaveLength(1);
  });
});
