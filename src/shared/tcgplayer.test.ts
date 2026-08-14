import { describe, it, expect } from "vitest";
import type { CardEntry } from "./types";
import { formatTcgPlayerEntry, formatMassEntry } from "./types";
import { tcgplayerSearchUrl } from "./tcgplayer";

function card(overrides: Partial<CardEntry>): CardEntry {
  return {
    id: "x",
    name: "Sol Ring",
    quantity: 1,
    addedFrom: "scryfall.com",
    addedAt: 0,
    ...overrides,
  };
}

describe("formatTcgPlayerEntry", () => {
  it("emits only quantity and name, which is what Mass Entry matches on", () => {
    const cards = [
      card({ name: "Sol Ring", set: "c21", collectorNumber: "263", foil: true, quantity: 2 }),
      card({ name: "Lightning Bolt" }),
    ];
    expect(formatTcgPlayerEntry(cards)).toBe("2 Sol Ring\n1 Lightning Bolt");
  });

  it("does not leak Mana Pool syntax that Mass Entry cannot parse", () => {
    const out = formatTcgPlayerEntry([card({ set: "c21", collectorNumber: "263", foil: true })]);
    expect(out).not.toMatch(/[[\]]/);
    expect(out).not.toContain("*F*");
  });
});

describe("formatMassEntry", () => {
  it("still emits Mana Pool syntax for the Mana Pool path", () => {
    expect(formatMassEntry([card({ set: "c21", collectorNumber: "263", foil: true })])).toBe(
      "1 Sol Ring [C21] 263 *F*",
    );
  });
});

describe("tcgplayerSearchUrl", () => {
  it("percent-encodes the card name so it cannot break out of the URL", () => {
    const url = tcgplayerSearchUrl('Bolt" onmouseover="alert(1)');
    expect(url).not.toContain('"');
    expect(url.startsWith("https://www.tcgplayer.com/search/magic-the-gathering/product?")).toBe(true);
  });
});
