import { describe, it, expect } from "vitest";
import type { CardEntry } from "./types";
import { formatMassEntry } from "./types";
import {
  encodeDeckParam, manapoolMassEntryLink, isManapoolMassEntryUrl,
  MANAPOOL_MASS_ENTRY_URL, MAX_MANAPOOL_URL_LENGTH,
} from "./manapool-entry";

function card(overrides: Partial<CardEntry>): CardEntry {
  return { id: "x", name: "Sol Ring", quantity: 1, addedFrom: "scryfall.com", addedAt: 0, ...overrides };
}

/** What Mana Pool's page does with the `deck` parameter. */
function decodeDeckParam(param: string): string {
  const base64 = param.replace(/-/g, "+").replace(/_/g, "/");
  return new TextDecoder().decode(Uint8Array.from(atob(base64), (c) => c.charCodeAt(0)));
}

describe("encodeDeckParam", () => {
  it("matches the value Mana Pool itself puts in the address bar", () => {
    // Captured from manapool.com/add-deck after typing this list into the box.
    expect(encodeDeckParam("1 Sol Ring\n2 Lightning Bolt [M10] 146 *F*")).toBe(
      "MSBTb2wgUmluZwoyIExpZ2h0bmluZyBCb2x0IFtNMTBdIDE0NiAqRio",
    );
  });

  it("round-trips names outside ASCII", () => {
    const text = "1 Lim-Dûl's Vault\n1 Ætherling\n1 Sol Ring [SLD] 1494★\n1 太陽の指輪";
    expect(decodeDeckParam(encodeDeckParam(text))).toBe(text);
  });

  it("uses only URL-safe characters and no padding", () => {
    // Bytes that encode to "+" and "/" in ordinary base64.
    const param = encodeDeckParam("??>>~~ÿÿ");
    expect(param).toMatch(/^[A-Za-z0-9_-]+$/);
  });

  it("copes with a list far longer than one argument list can hold", () => {
    const text = "1 Lightning Bolt [M10] 146\n".repeat(20_000);
    expect(decodeDeckParam(encodeDeckParam(text))).toBe(text);
  });
});

describe("manapoolMassEntryLink", () => {
  it("carries the list, in Mana Pool's syntax, in the link", () => {
    const cards = [
      card({ name: "Sol Ring", set: "c21", collectorNumber: "263", quantity: 3 }),
      card({ name: "Delver of Secrets // Insectile Aberration", set: "mid", collectorNumber: "47" }),
      card({ name: "Atraxa, Praetors' Voice" }),
      card({ name: "Lightning Bolt", set: "m10", collectorNumber: "146", foil: true, quantity: 2 }),
    ];
    const link = manapoolMassEntryLink(cards);
    expect(link.prefilled).toBe(true);

    const url = new URL(link.url);
    expect(url.origin + url.pathname).toBe("https://manapool.com/add-deck");
    expect(decodeDeckParam(url.searchParams.get("deck")!)).toBe(
      "3 Sol Ring [C21] 263\n1 Delver of Secrets // Insectile Aberration [MID] 47\n1 Atraxa, Praetors' Voice\n2 Lightning Bolt [M10] 146 *F*",
    );
    expect(decodeDeckParam(url.searchParams.get("deck")!)).toBe(formatMassEntry(cards));
  });

  it("stays prefilled for a full commander deck", () => {
    const deck = Array.from({ length: 100 }, (_, i) =>
      card({ name: `A Reasonably Long Card Name ${i}`, set: "cmm", collectorNumber: String(i) }),
    );
    expect(manapoolMassEntryLink(deck).prefilled).toBe(true);
  });

  it("gives the bare page when the list is too long for a link", () => {
    // Mana Pool refuses very long URLs outright (HTTP 414).
    const many = Array.from({ length: 800 }, (_, i) =>
      card({ name: `A Reasonably Long Card Name ${i}`, set: "cmm", collectorNumber: String(i) }),
    );
    const link = manapoolMassEntryLink(many);
    expect(link).toEqual({ url: MANAPOOL_MASS_ENTRY_URL, prefilled: false });
  });

  it("never builds a link longer than the limit", () => {
    for (const count of [300, 350, 400, 450, 500]) {
      const cards = Array.from({ length: count }, (_, i) => card({ name: `Card Name ${i}`, set: "abc", collectorNumber: String(i) }));
      expect(manapoolMassEntryLink(cards).url.length).toBeLessThanOrEqual(MAX_MANAPOOL_URL_LENGTH);
    }
  });

  it("gives the bare page for an empty list", () => {
    expect(manapoolMassEntryLink([])).toEqual({ url: MANAPOOL_MASS_ENTRY_URL, prefilled: false });
  });
});

describe("isManapoolMassEntryUrl", () => {
  it("accepts exactly the links built here", () => {
    expect(isManapoolMassEntryUrl(MANAPOOL_MASS_ENTRY_URL)).toBe(true);
    expect(isManapoolMassEntryUrl(manapoolMassEntryLink([card({})]).url)).toBe(true);
  });

  it("rejects anything else, including other Mana Pool pages", () => {
    // The background opens whatever passes this check on a content script's say-so.
    for (const url of [
      "https://manapool.com/",
      "https://manapool.com/add-deck/../account",
      "https://manapool.com/add-deck?deck=abc&next=https://evil.example",
      "https://manapool.com/add-deck?deck=",
      "https://manapool.com/add-deck?other=1",
      "https://manapool.com/add-deck#x",
      "https://manapool.com.evil.example/add-deck",
      "http://manapool.com/add-deck",
      "javascript:alert(1)",
      undefined,
      null,
      { url: MANAPOOL_MASS_ENTRY_URL },
    ]) {
      expect(isManapoolMassEntryUrl(url), String(url)).toBe(false);
    }
  });
});
