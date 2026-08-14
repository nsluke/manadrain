import { describe, it, expect } from "vitest";
import type { CardEntry } from "./types";
import { formatCsv, formatArena, formatXmage, formatCardNames } from "./exportFormats";

function card(overrides: Partial<CardEntry>): CardEntry {
  return {
    id: "x",
    name: "Lightning Bolt",
    quantity: 1,
    addedFrom: "scryfall.com",
    addedAt: 0,
    ...overrides,
  };
}

describe("formatCsv", () => {
  it("quotes the set column so a comma cannot shift later columns", () => {
    const csv = formatCsv([card({ name: "Sol Ring", set: "a,b", collectorNumber: "1" })]);
    const row = csv.split("\n")[1];
    // 5 fields, all quoted — the comma stays inside the Set field.
    expect(row).toBe('"1","Sol Ring","A,B","1","FALSE"');
  });

  it("escapes embedded double quotes", () => {
    const csv = formatCsv([card({ name: 'The "Real" Bolt' })]);
    expect(csv.split("\n")[1]).toContain('"The ""Real"" Bolt"');
  });

  it("neutralises leading formula characters", () => {
    const csv = formatCsv([card({ name: "=cmd|calc" })]);
    expect(csv.split("\n")[1]).toContain(`"'=cmd|calc"`);
  });

  it("starts with a UTF-8 BOM so Excel reads accented names correctly", () => {
    expect(formatCsv([card({ name: "Æther Vial" })]).charCodeAt(0)).toBe(0xfeff);
  });
});

describe("formatArena", () => {
  it("keeps numeric collector numbers", () => {
    expect(formatArena([card({ set: "c21", collectorNumber: "263" })])).toBe(
      "Deck\n1 Lightning Bolt (C21) 263",
    );
  });

  it("omits a collector number Arena would reject rather than mangling it", () => {
    // "260★" is a different printing from "260"; emitting 260 would be wrong.
    expect(formatArena([card({ set: "sld", collectorNumber: "260★" })])).toBe(
      "Deck\n1 Lightning Bolt",
    );
    expect(formatArena([card({ set: "apc", collectorNumber: "12a" })])).toBe(
      "Deck\n1 Lightning Bolt",
    );
  });
});

describe("formatXmage", () => {
  it("always emits a set token so the .dck parser accepts the line", () => {
    expect(formatXmage([card({})])).toBe("1 [:] Lightning Bolt");
    expect(formatXmage([card({ set: "lea", collectorNumber: "161" })])).toBe(
      "1 [LEA:161] Lightning Bolt",
    );
  });
});

describe("formatCardNames", () => {
  it("repeats a card once per copy", () => {
    expect(formatCardNames([card({ quantity: 3 })])).toBe(
      "Lightning Bolt\nLightning Bolt\nLightning Bolt",
    );
  });
});
