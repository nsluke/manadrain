// @vitest-environment happy-dom
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { installFakeExtensionApi, type FakeEnv } from "../test-support/fake-extension-api";
import { resetDom } from "../test-support/dom";
import { makeCardId } from "../shared/types";

const BTN = "[data-mana-pool-btn]";
let env: FakeEnv;

async function loadScryfall(cards: any[] = []) {
  env.setBackgroundHandler((msg, _s, respond) => {
    if (msg.type === "GET_CARDS") {
      respond({ cards, overlayExpanded: false });
      return true;
    }
    respond({ cards });
    return true;
  });
  await import("./scryfall");
  await new Promise((r) => setTimeout(r, 0));
}

beforeEach(() => {
  resetDom();
  env = installFakeExtensionApi("chrome");
});
afterEach(() => {
  env.restore();
  vi.resetModules();
});

describe("double-faced cards on scryfall", () => {
  beforeEach(() => {
    (window as any).happyDOM.setURL("https://scryfall.com/card/vow/17/edgar-charmed-groom");
    document.body.innerHTML = `
      <span class="card-text-card-name">Edgar, Charmed Groom</span>
      <span class="card-text-card-name">Edgar Markov's Coffin</span>
      <div class="card-image-front"><img src="a.jpg"></div>
      <div class="card-image-back"><img src="b.jpg"></div>`;
  });

  it("joins both faces into one card name", async () => {
    await loadScryfall();
    env.sent.length = 0;
    (document.querySelector(BTN) as HTMLElement).click();
    const add = env.sent.find((m) => m.type === "ADD_CARD");
    expect(add?.card.name).toBe("Edgar, Charmed Groom // Edgar Markov's Coffin");
  });

  it("puts a button on each face", async () => {
    await loadScryfall();
    expect(document.querySelectorAll(BTN)).toHaveLength(2);
  });

  it("keeps both faces' buttons in sync after the card is added", async () => {
    await loadScryfall();
    const name = "Edgar, Charmed Groom // Edgar Markov's Coffin";
    const id = makeCardId(name, "vow", "17");

    // Click the front face only.
    (document.querySelectorAll(BTN)[0] as HTMLElement).click();
    env.emitToListeners({
      type: "CARDS_UPDATED",
      cards: [{ id, name, set: "vow", collectorNumber: "17", quantity: 1, addedFrom: "t", addedAt: 1 }],
    });
    await new Promise((r) => setTimeout(r, 0));

    // Both faces represent the same card, so both must show selected.
    const glyphs = [...document.querySelectorAll(BTN)].map((b) => b.textContent);
    expect(glyphs).toEqual(["✓", "✓"]);
  });
});

describe("card identity", () => {
  it("treats the same card in different sets as distinct entries", () => {
    expect(makeCardId("Sol Ring", "c21", "263")).not.toBe(makeCardId("Sol Ring", "lea", "1"));
  });

  it("is case-insensitive on name and set", () => {
    expect(makeCardId("SOL RING", "C21", "263")).toBe(makeCardId("sol ring", "c21", "263"));
  });

  it("distinguishes a card with no set from one with a set", () => {
    expect(makeCardId("Sol Ring")).not.toBe(makeCardId("Sol Ring", "c21"));
  });

  it("is stable across leading and trailing whitespace", () => {
    expect(makeCardId("  Sol Ring  ")).toBe(makeCardId("Sol Ring"));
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

  it("adds a name containing a slash without truncating it", async () => {
    (window as any).happyDOM.setURL("https://scryfall.com/card/apc/128/fire-ice");
    document.body.innerHTML = `
      <span class="card-text-card-name">Fire // Ice</span>
      <div class="card-image-front"><img src="a.jpg"></div>`;
    await loadScryfall();
    env.sent.length = 0;
    (document.querySelector(BTN) as HTMLElement).click();
    expect(env.sent.find((m) => m.type === "ADD_CARD")?.card.name).toBe("Fire // Ice");
  });
});

describe("collector number variants", () => {
  it("preserves a star suffix in the stored collector number", async () => {
    (window as any).happyDOM.setURL("https://scryfall.com/card/sld/260%E2%98%85/sol-ring");
    document.body.innerHTML = `
      <span class="card-text-card-name">Sol Ring</span>
      <div class="card-image-front"><img src="a.jpg"></div>`;
    await loadScryfall();
    env.sent.length = 0;
    (document.querySelector(BTN) as HTMLElement).click();
    // The star marks a different printing, so it must survive into storage.
    expect(env.sent.find((m) => m.type === "ADD_CARD")?.card.collectorNumber).toBe("260★");
  });
});
